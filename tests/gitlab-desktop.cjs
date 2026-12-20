// macOS, Node 22+. Run against a private GitLab CE test instance on loopback.
// The original .app is only read. The installer and both launches use one
// disposable copy, a private profile and a fresh synthetic SQLite workspace.
"use strict";
const {createHash, generateKeyPairSync, randomBytes} = require("node:crypto");
const {spawn, spawnSync} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const {tmpdir} = require("node:os");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");
const {parseArgs} = require("node:util");

const usage = "node tests/gitlab-desktop.cjs --app <old.app> --url http://127.0.0.1:<port> " +
  "--project <id> --public-key <hex> --version <x.y.z> [--token-file] [--scenario upgrade|busy|offline|denied|signature|tamper]";
const settings = {PATH:"/usr/bin:/bin:/usr/sbin:/sbin", LANG:"en_US.UTF-8"};
const ticket = {id:"OPS-421", title:"結帳請求逾時", opened:Math.floor(Date.now()/1000)-3600,
  updated:Math.floor(Date.now()/1000)-900, service:"checkout", severity:3, assignee:"demo", team:"平台"};
class TestFailure extends Error {}
function check(ok, reason) {
  if (!ok) throw new TestFailure(reason);
}
function options() {
  let values;
  try {
    values = parseArgs({options: {"token-file":{type:"boolean"}, ...Object.fromEntries(
      ["app","url","project","public-key","version","scenario"].map(name => [name,{type:"string"}]))}}).values;
  } catch {throw new TestFailure(usage);}
  const {app, url, project, version, scenario = "upgrade", "public-key":key} = values;
  check(process.platform === "darwin", "A macOS desktop is required");
  check(app && app.endsWith(".app") && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(url) &&
    Number(url.split(":").at(-1).replace("/","")) <= 65535 &&
    /^[1-9]\d*$/.test(project) && Number.isSafeInteger(Number(project)) &&
    /^[0-9a-f]{64}$/i.test(key) && /^\d+\.\d+\.\d+$/.test(version) &&
    ["upgrade","busy","offline","denied","signature","tamper"].includes(scenario), usage);
  return {source:fs.realpathSync(app), url:new URL(url).origin, project:Number(project), version, key, scenario, tokenFile:values["token-file"]};
}

async function closedEndpoint() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const {port} = server.address();
  await new Promise(resolve => server.close(resolve));
  return "http://127.0.0.1:" + port;
}

function inspect(app) {
  const exe = path.join(app, "Contents/MacOS/oncall-ade");
  const plist = path.join(app, "Contents/Info.plist");
  check(fs.realpathSync(exe) === exe && fs.realpathSync(plist) === plist, "Unexpected application link");
  const tool = (name, args) => {
    const result = spawnSync("/usr/bin/" + name, args, {env:settings, encoding:"utf8",timeout:30000});
    check(result.status === 0, "Application validation failed in " + name);
    return result.stdout.trim();
  };
  tool("codesign",["--verify","--deep","--strict",app]);
  const property = k => tool("plutil",["-extract", k,"raw",plist]);
  check(property("CFBundleIdentifier") === "local.oncall.ade.desktop" &&
    property("CFBundleExecutable") === "oncall-ade", "Unexpected application identity");
  const version = property("CFBundleShortVersionString");
  check(/^\d+\.\d+\.\d+$/.test(version), "Invalid desktop version");
  return {exe, version, digest:createHash("sha256").update(fs.readFileSync(exe)).digest("hex")};
}

function seed(file) {
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    db.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true,logs:true,auto:false,scenario:"updates",jira:"preview",skill:"oncall",
        onboarded:true,team:"平台",feedback:false,native:false,notify_completed:false},
      cases:{[ticket.id]: ticket},
    }));
  } finally {
    db.close();
  }
}

function snapshot(file, token, upgraded) {
  check(!fs.readFileSync(file).includes(Buffer.from(token)), "Update credential found in SQLite");
  const db = new DatabaseSync(file, {readOnly:true});
  try {
    const board = JSON.parse(db.prepare("SELECT data FROM workspace WHERE id=1").get().data);
    const row = db.prepare("SELECT body FROM cases WHERE id=?").get(ticket.id);
    check(row, "Original case missing");
    const item = JSON.parse(row.body);
    check(Object.keys(ticket).every(k => item[k] === ticket[k]), "Original case changed");
    check(!board.config.native && !board.config.auto && board.config.notify_completed === upgraded,
      "Notification preference was not preserved");
    check(!board.model.generation && !board.model.subscription && !board.model.cloud_chat &&
      !db.prepare("SELECT COUNT(*) AS n FROM outbox").get().n, "Unexpected investigation or pending write");
    if (!upgraded) return;
    const receipt = board.agent.messages.find(m => m.question === "值班有什麼" && m.topics.includes(ticket.id));
    check(receipt && receipt.page?.[0] === "open", "Missing local overview conversation");
    return JSON.stringify([receipt.number,receipt.time,receipt.question,receipt.text,receipt.topics]);
  } finally {
    db.close();
  }
}

async function launch(exe, env, scenario, token) {
  const busy = scenario === "busy";
  const child = spawn(exe, [], {env:{...env,ADE_UPDATE_SCENARIO:scenario,
    ...(busy && {ADE_TEST_HOLD_CHAT:"1", ADE_TEST_HOLD_LOCAL_CHAT:"1"})},
    cwd:env.ADE_TEST_HOME, stdio:["ignore","pipe","pipe"]});
  let log = "";
  let released = false;
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", data => {
      log = (log + data.toString()).slice(-32000);
      if (busy && !released && log.includes("ADE rendered 86")) {
        try {
          fs.writeFileSync(path.join(env.ADE_TEST_HOME,"release-chat"),"",{flag:"wx"});
          released = true;
        } catch { child.kill("SIGKILL"); }
      }
    });
  const stop = () => child.kill("SIGKILL");
  const deadline = setTimeout(stop, 240000);
  for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, stop);
  try {
    const [code] = await once(child,"close");
    // Never mirror the native process's stderr, argv or request data.
    const hint = ["Smoke timeout","platform timeout","Missing visible","Expected available","Expected latest",
      "Expected error","Unsafe or unexpected","No verified upgrade","Installation did not finish","Busy test",
      "Settings, local command","無法讀取更新來源","更新來源拒絕存取","套件與發布記錄不符",
      "發布簽章無效","無法解開更新套件"].filter(s => log.includes(s)).join(", ");
    check(code === 0 && log.includes("ADE smoke passed (hidden)") && !log.includes("ADE smoke failed"),
      "Desktop failed in " + scenario + " (" + (hint || code || "interrupted") + ")");
    check(!log.includes(token), "Credential printed by desktop");
    check(!busy || released, "Busy test did not release the local worker");
  } finally {
    clearTimeout(deadline);
    for (const signal of ["SIGINT","SIGTERM"]) process.removeListener(signal, stop);
  }
}

async function run() {
  const {source,url,project,key,version,scenario,tokenFile} = options();
  const original = inspect(source);
  const previous = original.version.split(".").map(Number);
  const delta = version.split(".").map((part,i) => Number(part)-previous[i]).find(n => n !== 0);
  check(delta > 0, "Supply a newer target version");
  const token = ["offline","denied"].includes(scenario) ? "glpat-" + randomBytes(16).toString("hex")
    : process.env.ADE_UPDATE_GITLAB_TOKEN;
  check(token && !/\s/.test(token), "Set ADE_UPDATE_GITLAB_TOKEN in the environment");
  const publicKey = scenario === "signature" ? Buffer.from(
    generateKeyPairSync("ed25519").publicKey.export({format:"jwk"}).x,"base64url").toString("hex") : key;
  const home = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "ade gitlab ")));
  try {
    const profile = path.join(home,"profile.json");
    const db = path.join(home,"investigations.sqlite");
    const app = path.join(home,"Oncall ADE.app");
    fs.cpSync(source,app,{recursive:true,verbatimSymlinks:true,force:false,errorOnExist:true});
    const copy = inspect(app);
    check(copy.version === original.version && copy.digest === original.digest, "Desktop copy mismatch");
    const credential = path.join(home,"update.token");
    if (tokenFile) fs.writeFileSync(credential, token + "\n", {flag:"wx",mode:0o600});
    const config = JSON.stringify({chatgpt:false,updates:{
      source:scenario === "offline" ? await closedEndpoint() : url,
      gitlab_project:project, public_key:publicKey, automatic:true,
      ...(tokenFile && {token_file:credential}),
    }});
    fs.writeFileSync(profile, config, {flag:"wx",mode:0o600});
    seed(db);
    const env = {...settings,HOME:home,TMPDIR:home,XDG_DATA_HOME:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home,
      ADE_TEST_HOME:home,ADE_PROFILE:profile,ADE_PLATFORM_TEST:"1",ADE_PREVIEW_TEST:"1",
      ...(!tokenFile && {ADE_UPDATE_GITLAB_TOKEN:token})};
    await launch(copy.exe, env, scenario, token);
    const installed = inspect(app);
    const receipt = snapshot(db,token,scenario === "upgrade");
    const backups = fs.readdirSync(home).filter(name => name.startsWith(".oncall-ade-"));
    if (scenario === "upgrade") {
      check(installed.version === version && installed.digest !== original.digest, "Updated binary not installed");
      check(backups.length === 1, "Expected one rollback copy");
      const backup = inspect(path.join(home,backups[0],"Oncall ADE " + original.version + ".app"));
      check(backup.version === original.version && backup.digest === original.digest, "Backup mismatch");
      await launch(installed.exe, env, "restarted", token);
      check(snapshot(db,token,true) === receipt, "Conversation changed after restart");
      check(inspect(app).digest === installed.digest, "Unexpected replacement on restart");
    } else {
      check(!backups.length && installed.digest === original.digest && installed.version === original.version,
        "Rejected update modified the desktop");
    }
    check(fs.readFileSync(profile,"utf8") === config && inspect(source).digest === original.digest,
      "Source app or profile was modified");
    console.log("PASS GitLab " + scenario + (tokenFile ? " (token_file) " : " ") + original.version +
      (scenario === "upgrade" ? " -> " + version + ", release notes, defer, install, codesign, backup, restart, settings, ticket and conversation"
        : scenario === "busy" ? ", UI and native install refused, local answer completed, install enabled again, original intact"
        : ", retry and original app intact"));
  } finally {
    fs.rmSync(home,{force:true,recursive:true,maxRetries:5});
  }
}

run().catch(err => {
  console.error(err instanceof TestFailure ? err.message : "Desktop setup or verification failed");
  process.exitCode = 1;
});

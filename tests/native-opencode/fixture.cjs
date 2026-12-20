// Use the installed OpenCode with a temporary global profile, synthetic
// login, local model and stdio MCP. Never forward the operator's environment.
const assert = require("node:assert/strict");
const { execFileSync, spawn, spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs"), http = require("node:http"), path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const [mode = "--rust", desktop] = process.argv.slice(2);
const company = mode === "--company" && require("./company.cjs");
const ui = mode === "--desktop" || !!company;
assert(["--cli", "--rust", "--desktop", "--company"].includes(mode) && (!ui || desktop),
  "Usage: sh scripts/test-native-opencode.sh [--cli|--rust|--desktop BINARY|--company BINARY]");
const runtime = process.env.ADE_RUNTIME_DIR || path.join(process.env.HOME, ".local/share/oncall-ade/runtime");
const exe = process.env.ADE_OPENCODE_BIN || path.join(runtime, "opencode-1.19.6");
assert(path.isAbsolute(exe), "ADE_OPENCODE_BIN must be an absolute path");
fs.accessSync(exe, fs.constants.X_OK);

// Build in the repo, run outside the repo with no inherited cargo environment.
function rustBinary() {
  const build = execFileSync("cargo", ["test", "--offline", "--locked", "--no-run", "--message-format=json"],
    { cwd: "apps/desktop/src-tauri", encoding: "utf8", maxBuffer: 16e6 });
  const bins = build.trim().split("\n").map(JSON.parse)
    .filter(row => row.profile?.test && row.target?.name === "oncall-ade" && row.executable);
  assert.equal(bins.length, 1, "missing ADE Rust test binary");
  return bins[0].executable;
}
const binary = mode === "--rust" ? rustBinary() : desktop && path.resolve(desktop);
const home = fs.realpathSync(fs.mkdtempSync("/tmp/ade-native-"));
const pids = home + "/workers";
const env = {
  HOME: home, PATH: home + "/bin:/usr/bin:/bin", TMPDIR: home,
  OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_DEFAULT_PLUGINS: "1", OPENCODE_DISABLE_PROJECT_CONFIG: "1",
};
const files = new Map();
const key = randomBytes(16).toString("hex"), skill = "review-evidence";
const issue = mode === "--desktop" ? "CI-3142" : "OPS-401", second = mode === "--desktop" ? "REL-4827" : "OPS-402";
const question = "請用工單與監控工具核對 " + issue + " 的現況和處理建議。";
const started = [], completed = [], resumed = [], cancelled = [], errors = [];

function seed(name, data) {
  const file = path.join(home, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  files.set(file, data);
}
function setup(port) {
  const baseURL = "http://127.0.0.1:" + port + "/v1";
  const fixture = { npm: "@ai-sdk/openai-compatible", name: "fixture",
    options: { baseURL }, models: { analyst: { name: "analyst" } } };
  const watcher = { mode: "primary", prompt: "WATCHER-FIXTURE" };
  const desk = { type: "local", command: [process.execPath, path.join(__dirname, "desk.cjs"), pids] };
  const config = {
    $schema: "https://opencode.ai/config.json",
    enabled_providers: ["fixture"], provider: { fixture },
    model: "fixture/analyst", small_model: "fixture/analyst", share: "disabled",
    default_agent: "watcher", agent: { watcher, title: { disable: true }, summary: { disable: true } },
    mcp: { desk }, permission: { "*": "deny", skill: "allow", desk_ticket: "allow", desk_monitor: "allow" },
  };
  seed(".config/opencode/opencode.json", JSON.stringify(config));
  seed(".config/opencode/skills/" + skill + "/SKILL.md",
    "---\nname: " + skill + "\ndescription: Read both evidence sources\n---\nUSE-BOTH-READS\n");
  seed(".local/share/opencode/auth.json", JSON.stringify({ fixture: { type: "api", key } }));
  for (const dir of ["bin", "manual", "desktop", "state"]) fs.mkdirSync(path.join(home, dir));
  fs.symlinkSync(exe, home + "/bin/opencode");
}

// Hold both initial ADE calls until both IDs arrive. Serial dispatch cannot pass.
const pending = new Set();
let releasePair;
const pair = new Promise(resolve => { releasePair = resolve; });
async function requireConcurrent(id) {
  if (!completed.length || pending.size === 2 || id === "OPS-403") return;
  assert(!pending.has(id), "duplicate invocation " + id);
  pending.add(id);
  if (pending.size === 2) releasePair();
  await Promise.race([pair, sleep(12000, null, { ref: false })]);
  assert.equal(pending.size, 2, "cases did not run concurrently");
}

function stream(res, content, tool, args) {
  const call = { index: 0, id: "call_" + randomBytes(5).toString("hex"), type: "function",
    function: { name: tool, arguments: JSON.stringify(args) } };
  const payload = tool ? { tool_calls: [call] } : { content };
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const [delta, finish_reason] of [[payload, null], [{}, tool ? "tool_calls" : "stop"]]) {
    const chunk = { id: "fixture", object: "chat.completion.chunk", created: 1, model: "analyst",
      choices: [{ index: 0, delta, finish_reason }] };
    res.write("data: " + JSON.stringify(chunk) + "\n\n");
  }
  res.end("data: [DONE]\n\n");
}

async function model(req, res) {
  assert.equal(req.url, "/v1/chat/completions");
  assert(req.headers.authorization === "Bearer " + key, "OpenCode login was not used");
  let body = "";
  for await (const chunk of req) body += chunk;
  const { messages, model, tools } = JSON.parse(body);
  assert.equal(model, "analyst");
  const contains = (m, text) => JSON.stringify(m.content).includes(text);
  assert(messages.some(m => m.role === "system" && contains(m, "WATCHER-FIXTURE")), "wrong agent");
  const index = messages.findLastIndex(m => m.role === "user");
  const returned = messages.slice(index + 1).filter(m => m.role === "tool");
  const names = tools?.map(t => t.function.name) || [];
  const analysis = company && company.analysis(messages, index, returned.length);
  if (analysis) {
    assert(names.includes("skill"), "missing Skill on company analysis");
    if (!returned.length) return stream(res, null, "skill", { name: skill });
    assert.equal(returned.length, 1);
    assert(JSON.stringify(returned[0]).includes("USE-BOTH-READS"), "Skill did not run");
    return stream(res, JSON.stringify(analysis));
  }
  const ids = [...new Set(JSON.stringify(messages).match(/OPS-40[123]|CI-3142|REL-4827/g))];
  assert.equal(ids.length, 1, "mixed or missing issue IDs " + ids);
  const [id] = ids;
  assert(returned.length <= 3, "unexpected tool loop");
  for (const name of ["skill", "desk_ticket", "desk_monitor"])
    assert(names.includes(name), "missing " + name + " in " + names);
  if (!returned.length) {
    started.push(id);
    if (!company) await requireConcurrent(id);
    const prior = messages.slice(0, index).some(m => m.role === "assistant" && contains(m, id + " 服務延遲"));
    if (prior) resumed.push(id);
    if (id === "OPS-403" || contains(messages[index], "請再次核對")) {
      assert(!prior, "new case or round reused the old session");
      const disconnected = once(res, "close");
      if (id === "OPS-403") fs.writeFileSync(home + "/state/ops403-pending", "");
      await Promise.race([disconnected, sleep(10000, null, { ref: false })]);
      assert(res.destroyed, "model request continued after cancellation");
      cancelled.push(id);
      return;
    }
    return stream(res, null, "skill", { name: skill });
  }
  assert(JSON.stringify(returned[0]).includes("USE-BOTH-READS"), "skill not loaded");
  if (returned.length === 1) return stream(res, null, "desk_ticket", { id });
  if (returned.length === 2) return stream(res, null, "desk_monitor", { id });
  const evidence = returned.slice(1).map(m => m.content);
  assert.equal(evidence[0], id + " 工單延遲", "missing ticket evidence");
  assert.match(evidence[1], new RegExp(id + " 監控 [0-9]+ms"), "missing monitor evidence");
  completed.push(id);
  stream(res, JSON.stringify({ conclusion: id + " 服務延遲", evidence, gaps: ["未確認影響人數"], next: "確認影響範圍" }));
}
const provider = http.createServer((req, res) => {
  const handle = company && req.url === "/mcp" ? company.assignments :
    company && req.url === "/metrics" ? company.metrics : model;
  handle(req, res).catch(error => {
    if (!errors.length) console.error(error);
    errors.push(error);
    res.writeHead(400).end("fixture rejected request");
  });
});

let child;
function stop() {
  if (!child?.pid) return;
  try { process.kill(-child.pid, "SIGKILL"); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
}
async function execute(file, args, cwd, extra = {}) {
  child = spawn(file, args, { cwd, env: { ...env, ...extra }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let output = "", diagnostic = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { diagnostic += chunk; });
  const timeout = setTimeout(stop, ui ? 180000 : 90000);
  try {
    const [code, signal] = await once(child, "close");
    if (errors.length) throw errors[0];
    assert(!output.includes(key) && !diagnostic.includes(key), "credential in output");
    assert.equal(code, 0, "command failed " + [signal || code, diagnostic, output].join("\n").slice(-3000));
    return output;
  } finally {
    clearTimeout(timeout);
    stop();
    child = undefined;
  }
}

async function testAde(evidence) {
  const extra = ui ? { ADE_NATIVE_UI: "1", ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1" } : {};
  const args = ui ? [] : ["native_opencode_e2e", "--ignored", "--nocapture"];
  const output = await execute(binary, args, home + "/desktop", {
    ADE_TEST_HOME: home + "/state", ADE_NATIVE_E2E: "1", ADE_CLI_EVIDENCE: JSON.stringify(evidence), ...extra,
  });
  console.log(output.trim());
  assert.match(output, ui ? /ADE smoke passed \(hidden\)/ : /1 passed; 0 failed/);
  // CLI + two simultaneous investigations + one follow-up. Recovery must not re-send.
  const expected = [issue, issue, issue, second];
  assert.deepEqual(completed.sort(), expected.sort());
  assert.deepEqual(resumed, [issue], "follow-up must see the earlier response exactly once");
  if (!ui) assert.deepEqual(cancelled, ["OPS-403"], "provider did not receive cancellation");
  assert.deepEqual(started.sort(), [...expected, ...cancelled].sort());
}
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { if (e.code === "ESRCH") return false; throw e; }
}

// A crashed or timed-out desktop cannot reap its separate OpenCode process
// group. Recheck the unique fixture paths before signalling any survivor.
async function cleanupAfterFailure() {
  const run = (file, args) => spawnSync(file, args, { encoding: "utf8" }).stdout?.trim() || "";
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    const matches = run("/usr/bin/pgrep", ["-f", home + "/"]);
    if (!matches) return;
    for (const pid of matches.split("\n")) {
      const cmd = run("/bin/ps", ["-ww", "-p", pid, "-o", "args="]);
      if (!cmd.startsWith(home + "/bin/opencode serve ") &&
          !cmd.endsWith(" " + path.join(__dirname, "desk.cjs") + " " + pids)) continue;
      try { process.kill(Number(pid), signal); }
      catch (err) { if (err.code !== "ESRCH") throw err; }
    }
    await sleep(500);
  }
}
async function main() {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  setup(provider.address().port);
  const cli = (...args) => execute("opencode", args, home + "/manual");
  console.log("OpenCode", (await cli("--version")).trim());
  const events = (await cli("run", "--format", "json", question)).trim().split("\n").map(JSON.parse);
  const text = events.find(event => event.type === "text");
  assert(text, "no CLI response");
  const answer = JSON.parse(text.part.text);
  assert.deepEqual(answer.evidence, [issue + " 工單延遲", issue + " 監控 231ms"]);
  assert.deepEqual(completed, [issue]);
  console.log("PASS CLI", answer.evidence.join(" / "), "via watcher, review-evidence, desk_ticket, desk_monitor");
  if (mode !== "--cli") {
    const readSession = () => cli("export", text.part.sessionID);
    const before = JSON.parse(await readSession());
    assert(before.messages.length > 0);
    if (company) {
      await company.check(home, provider.address().port,
        env => execute(binary, [], home + "/desktop", env), { started, completed, resumed, key });
    } else await testAde(answer.evidence);
    assert.deepEqual(JSON.parse(await readSession()), before, "ADE changed the separate CLI conversation");
    if (!company) console.log("PASS parallel cases, follow-up context, unchanged CLI conversation, no duplicate requests");
  }
  for (const [file, data] of files)
    assert(fs.readFileSync(file, "utf8") === data, "fixture profile changed " + path.basename(file));
  const workers = new Set(fs.readFileSync(pids, "utf8").trim().split(/\s+/).map(Number));
  for (let i = 0; i < 20 && [...workers].some(alive); i++) await sleep(50);
  assert.deepEqual([...workers].filter(alive), [], "OpenCode or MCP workers still running");
  console.log("PASS profile unchanged, OpenCode and MCP workers stopped");
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
main().catch(async error => {
  await cleanupAfterFailure();
  throw error;
}).finally(() => {
  stop();
  provider.close();
  provider.closeAllConnections();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

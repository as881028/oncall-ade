// Only the isolated desktop reads this synthetic, stateless loopback MCP.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {createInterface} = require("node:readline");
const {DatabaseSync} = require("node:sqlite");
const investigate = process.argv.includes("--investigate");
const binary = path.resolve(process.argv.slice(2).find(arg => arg !== "--investigate") || "apps/desktop/src-tauri/target/debug/oncall-ade");
const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade assigned "));
const profile = path.join(home, "profile.json");
const workspace = "assigned-lab", tool = "my_open_tickets", protocolVersion = "2025-06-18";
const token = investigate ? "fixture-mcp" : require("node:crypto").randomBytes(20).toString("hex");
const now = Math.floor(Date.now()/1000);
const ticket = (id, title, service, severity) => ({
  id, title, service, severity, opened:now-600, updated:now-60, assigned_to_me:true, open:true,
});
const first = ticket("OPS-101", "付款失敗", "payments", 3);
const second = ticket("OPS-102", "結帳重試", "checkout", 2);
const ai = investigate && require("./company-investigation.cjs")(first, second);
const dbPath = path.join(home, "company", "assigned-" + workspace, "investigations.sqlite");
const complete = (...issues) => ({workspace, complete:true, total:issues.length, issues});
const snapshots = [
  complete(first, second),
  complete(first, second),
  {workspace, complete:false, total:2, issues:[ticket("OPS-999", "不完整的資料", "build", 1)]},
  503,
  complete(second),
  403,
  complete(second),
  complete(),
];

let child, deadline, hardStop, failure, transcript = "";
let pending, released = 0, served = 0, modelCalls = 0;
function fail(error) {
  failure ??= error;
  if (child?.exitCode === null && !child.signalCode && !hardStop) {
    child.kill("SIGTERM");
    hardStop = setTimeout(() => child.kill("SIGKILL"), 2000);
  }
}
function respond(res, id, result) {
  res.writeHead(200, {"Content-Type":"application/json"});
  res.end(JSON.stringify({jsonrpc:"2.0", id, result}));
}
// A poll can arrive before or after the WebView is ready. Keep the
// partial/unavailable states visible until the assertions have completed.
function flush() {
  if (!pending || served >= released) return;
  const {res, id} = pending;
  pending = undefined;
  const snapshot = snapshots[served++];
  if (typeof snapshot === "number") res.writeHead(snapshot).end();
  else respond(res, id, {isError:false, structuredContent:snapshot});
}

const server = http.createServer(async (req, res) => {
  try {
    assert.equal(req.method, "POST");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.url === "/v1/chat/completions") {
      modelCalls++;
      if (ai) {
        assert.equal(req.headers.authorization, "Bearer fixture-model");
        return ai.complete(JSON.parse(raw), res);
      }
    }
    assert.equal(req.url, "/mcp", "Unexpected model or non-MCP request");
    assert.ok(req.headers.authorization === "Bearer " + token, "Wrong MCP identity");
    assert.equal(req.headers["mcp-protocol-version"], protocolVersion);
    const {jsonrpc, id, method, params} = JSON.parse(raw);
    assert.equal(jsonrpc, "2.0");
    switch (method) {
      case "initialize":
        assert.equal(params.protocolVersion, protocolVersion);
        return respond(res, id, {protocolVersion, capabilities:{tools:{}}});
      case "notifications/initialized":
        assert.equal(id, undefined);
        return res.writeHead(202).end();
      case "tools/list":
        return respond(res, id, {tools:[{
          name:tool, annotations:{readOnlyHint:true, destructiveHint:false},
          inputSchema:{type:"object", properties:{}, additionalProperties:false},
        }, ...(ai ? [ai.tool] : [])]});
      case "tools/call":
        if (ai && params.name === ai.tool.name) return respond(res, id, ai.read(params.arguments));
        assert.deepEqual(params, {name:tool, arguments:{}});
        if (ai) return respond(res, id, {isError:false, structuredContent:complete(first, second)});
        assert.ok(!pending, "Multiple assignment reads in flight");
        pending = {res, id};
        return flush();
      default: throw Error("Unexpected MCP method " + method);
    }
  } catch (error) {
    res.writeHead(400).end();
    fail(error);
  }
});

async function run() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const {port} = server.address();
  if (ai) {
    fs.mkdirSync(path.dirname(dbPath), {recursive:true});
    const seed = new DatabaseSync(dbPath);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config:{ai:true,logs:true,auto:true,scenario:"company-investigation",jira:"company",skill:"oncall",onboarded:true,team:"平台",feedback:false},
      }));
    } finally { seed.close(); }
  }
  fs.writeFileSync(profile, JSON.stringify({chatgpt:false, company:{
    model:ai ? "investigation-fixture" : "fixture", model_port:port, mcp_port:port, assigned:{tool, workspace},
    ...(ai && {analysis_engine:"gateway", read_tools:[ai.tool.name]}),
  }}), {mode:0o600});
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(ADE_|OPENAI_|OPENCODE_|ANTHROPIC_)/.test(name)));
  child = spawn(binary, [], {stdio:["ignore","pipe","pipe"], env:{
    ...env, HOME:home, XDG_DATA_HOME:home, XDG_CONFIG_HOME:home, XDG_CACHE_HOME:home,
    ADE_PROFILE:profile, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
    ADE_COMPANY_TEST:"1", ADE_COMPANY_MCP_TOKEN:token, ADE_COMPANY_MODEL_TOKEN:"fixture-model",
    ...(ai && {ADE_INVESTIGATION_TEST:"1"}),
  }});
  deadline = setTimeout(() => fail(Error("Desktop timeout after " + served + " snapshots")), 65000);
  const output = createInterface({input:child.stdout});
  output.on("line", line => {
    transcript += line + "\n";
    const m = line.match(/^ADE rendered (\d+)$/);
    if (!m) return;
    if (ai) {
      try { ai.release(Number(m[1])); } catch (error) { fail(error); }
      return;
    }
    if (Number(m[1]) !== 51 + released || released >= snapshots.length)
      return fail(Error("Unexpected desktop stage " + line));
    released++;
    flush();
  });
  child.stderr.on("data", part => {transcript += part});
  const [code] = await once(child, "close");
  if (failure) throw failure;
  assert.equal(code, 0, transcript.replaceAll(token, "[redacted]"));
  assert.match(transcript, /ADE smoke passed \(hidden\)/);
  assert.ok(!fs.existsSync(path.join(home, "investigations.sqlite")), "Wrote to the personal workspace");
  const db = new DatabaseSync(dbPath, {readOnly:true});
  try {
    const data = db.prepare("SELECT data FROM workspace").get().data;
    assert.ok(!data.includes(token), "MCP credential persisted");
    const b = JSON.parse(data);
    assert.equal(b.model.company, true);
    assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n, 0);
    if (ai) return ai.verify(db, modelCalls);
    assert.equal(served, snapshots.length);
    assert.equal(modelCalls, 0);
    assert.equal(b.model.generation, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM cases").get().n, 0);
    assert.doesNotMatch(data, /OPS-999|不完整的資料/);
  } finally {
    db.close();
  }
  console.log("PASS company duty overview, loading, 2 assigned, unchanged replay, partial and 503 preserve the last good list, reassignment, 403 withdraws, restored, confirmed empty, 0 model calls, 0 outbox");
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => fail(Error(signal)));
run().finally(async () => {
  clearTimeout(deadline);
  clearTimeout(hardStop);
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    child.kill("SIGKILL");
    await once(child, "close");
  }
  server.closeAllConnections();
  server.close();
  fs.rmSync(home, {recursive:true, force:true});
}).catch(error => {console.error(error.message.replaceAll(token, "[redacted]")); process.exitCode = 1;});

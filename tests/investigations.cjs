// Hold one isolated chat while two local cases queue. Release only after the
// WebView has visited all three visible cases and cancelled the shared job.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawn, execFileSync} = require("node:child_process");
const {once} = require("node:events");
const {DatabaseSync} = require("node:sqlite");
const {setTimeout:delay} = require("node:timers/promises");

async function run(home) {
  const clear = process.argv.includes("--clear");
  const file = path.join(home, "investigations.sqlite");
  const ids = ["INV-101", "INV-102", "INV-103", "INV-104", "INV-105"];
  const now = Math.floor(Date.now() / 1000);
  const cases = Object.fromEntries(ids.map((id, i) => {
    const alert = i === 1, shared = alert || i > 2;
    const origin = alert ? "Uptime Kuma" : "Jira";
    return [id, {
      id, title:i === 4 ? "改派工單" : "測試 " + id, alert, severity:2, team:"平台",
      service:shared ? "build" : "GitLab", env:"stage", assignee:i === 4 ? "other" : "demo",
      opened:now - 300 + i, updated:now - 120 + i, sources:[origin],
      signal:{origin, symptom:shared ? "availability" : "queue", owner:shared ? "INV-102" : id},
    }];
  }));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:clear ? "investigations-clear" : "investigations", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, unified:true, model:{restored:true},
    }));
  } finally {
    seed.close();
  }

  const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
    HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
  };
  const db = new DatabaseSync(file, {readOnly:true});
  const child = spawn(binary, [], {
    timeout:50000, stdio:["ignore","pipe","inherit"],
    env:{...env, ADE_TEST_HOLD_CHAT:"1", ADE_TEST_HOLD_CASE:"1"},
  });
  const closed = once(child, "close");
  let output = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
  try {
    db.exec("PRAGMA busy_timeout=2000");
    const read = () => JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
    const rows = () => db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
    const deadline = Date.now() + 30000;
    while (!output.includes("ADE rendered 5") && Date.now() < deadline && child.exitCode === null && child.signalCode === null)
      await Promise.race([closed, delay(100)]);
    assert.match(output, /ADE rendered 5/);
    const held = read();
    assert.equal(held.model.question, "INV-101 目前進度如何？");
    assert.equal(held.model.subscription, true);
    assert.equal(held.model.status, "OpenCode 調查中");
    assert.deepEqual(held.model.sent.cases, ["INV-101"]);
    assert.deepEqual(held.model.queued, []);
    assert.equal(held.model.generation, 2);
    assert.deepEqual(held.agent.messages.map(m => m.question),
      ["重查 INV-102", "重查 INV-103", "進行中調查", "調查清單", "取消調查 INV-102"]);
    for (const m of held.agent.messages.slice(2, 4)) {
      assert.equal(m.investigations, true);
      assert.deepEqual(m.topics, []);
      assert.deepEqual(m.evidence, []);
      assert.doesNotMatch(JSON.stringify(m), /INV-|等待執行|改派工單/);
    }
    assert.deepEqual(rows().map(c => c.sessions.standard?.state), [undefined, "cancelled", "running", undefined, undefined]);
    fs.writeFileSync(path.join(home, "release-chat"), "", {flag:"wx"});
    while (!output.includes("ADE rendered 6") && Date.now() < deadline && child.exitCode === null && child.signalCode === null)
      await Promise.race([closed, delay(100)]);
    assert.match(output, /ADE rendered 6/);
    assert.equal(read().model.executing, undefined);
    assert.equal(rows()[2].sessions.standard.state, "running");
    fs.writeFileSync(path.join(home, "release-case"), "", {flag:"wx"});
    const [code] = await closed;
    assert.equal(code, 0);
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const b = read(), final = rows();
    assert.deepEqual(b.agent.messages.slice(0, -2), held.agent.messages);
    assert.deepEqual(b.agent.messages.at(-2).sent, held.model.sent);
    assert.equal(b.agent.messages.at(-2).question, held.model.question);
    const results = b.agent.messages.at(-1);
    assert.equal(results.question, "調查結果");
    assert.equal(results.investigations, true);
    assert.equal(results.sent, undefined);
    assert.deepEqual(results.topics, []);
    assert.deepEqual(results.evidence, []);
    assert.doesNotMatch(JSON.stringify(results), /INV-|改派工單|已取消|查證完成|GitLab · /);
    assert.equal(b.model.question, "");
    assert.equal(b.model.subscription, false);
    assert.equal(b.model.executing, undefined);
    assert.deepEqual(b.model.queued, []);
    assert.equal(b.model.generation, 2);
    assert.deepEqual(final.map(c => c.id), ids);
    for (const i of [0, 3, 4]) assert.deepEqual(final[i].sessions, {});
    assert.equal(final[1].sessions.standard.state, "cancelled");
    assert.deepEqual(final[1].sessions.standard.turns, []);
    assert.equal(final[2].sessions.standard.state, "done");
    assert.equal(final[2].sessions.standard.turns.length, 1);
    assert.match(final[2].sessions.standard.turns[0].evidence[0], /^GitLab · /);
    assert.doesNotMatch(JSON.stringify([b, final]), /接下來想問的調查細節/);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    assert.equal(fs.existsSync(path.join(home, ".local/share/oncall-ade/runtime")), false);
    // Change only the test entry point. The second window gets the same
    // saved queries and sessions but must have no memory of viewed results.
    const state = new DatabaseSync(file);
    try {
      state.exec("UPDATE workspace SET data=json_set(data,'$.config.scenario','investigations-reopen') WHERE id=1");
    } finally {
      state.close();
    }
    const again = execFileSync(binary, [], {env, encoding:"utf8", timeout:30000});
    assert.match(again, /ADE smoke passed \(hidden\)/);
    const reopened = read();
    assert.deepEqual(reopened.agent.messages, b.agent.messages);
    assert.deepEqual(rows().map(c => c.sessions), final.map(c => c.sessions));
    assert.equal(reopened.model.generation, 2);
    assert.equal(reopened.model.question, "");
    assert.deepEqual(reopened.model.queued, []);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    assert.equal(fs.existsSync(path.join(home, ".local/share/oncall-ade/runtime")), false);
    console.log("PASS busy investigation list, two jobs for three visible cases, reassigned ticket hidden, draft and return focus, queued to executing, shared cancellation and completion, review focus, results lookup and restart, no extra dispatch or outbox",
      clear ? "(clear ended, retain pending)" : "(keep both results)");
  } finally {
    db.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
}

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-investigations-"));
run(home).finally(() => fs.rmSync(home, {recursive:true, force:true, maxRetries:5}))
  .catch(error => { console.error(error); process.exitCode = 1; });

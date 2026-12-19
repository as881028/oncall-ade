const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-requested-"));
const details = process.argv.includes("--details");
try {
  const file = path.join(home, "investigations.sqlite");
  const ids = ["REQ-101", "REQ-102", "REQ-103"];
  const now = Math.floor(Date.now() / 1000);
  // Only the third ticket qualifies for automatic investigation. The first
  // two need a new operator request after a previous cancellation.
  const cases = Object.fromEntries(ids.map((id, i) => [id, {
    id, title:"建置工單 " + id, service:"GitLab", env:"stage", team:"平台", assignee:"demo",
    severity:2, opened:now - 300 + i, updated:now - 120 + i,
    sessions:i === 2 ? {} : {standard:{id:id + " · standard", state:"cancelled", started:now - 60}},
  }]));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:true, scenario:details ? "requested-details" : "requested-investigations", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, model:{restored:true},
    }));
  } finally {
    seed.close();
  }
  const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
  const output = execFileSync(binary, [], {
    timeout:45000, encoding:"utf8",
    env:{
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
      HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
    },
  });
  assert.match(output, /ADE smoke passed \(hidden\)/);
  const db = new DatabaseSync(file, {readOnly:true});
  try {
    const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
    const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
    assert.deepEqual(rows.map(c => c.id), ids);
    const sessions = rows.map(c => c.sessions.standard);
    assert.deepEqual(sessions.map(s => s.generation), [2, 3, 1]);
    assert.deepEqual(sessions.map(s => s.question), ["重新查證", "重新查證", "首次唯讀查證"]);
    for (const s of sessions) {
      assert.equal(s.state, "done");
      assert.equal(s.turns.length, 1);
      assert.match(s.turns[0].evidence[0], /^GitLab · /);
    }
    assert.equal(b.model.generation, 3);
    assert.equal(b.model.requested, undefined);
    assert.equal(b.model.question, "");
    assert.equal(b.model.subscription, false);
    assert.equal(b.model.cloud_chat, false);
    assert.deepEqual(b.model.queued, []);
    assert.deepEqual(b.agent.messages.map(m => m.question), ["重查 REQ-102", "調查結果"]);
    const [command, results] = b.agent.messages;
    assert.deepEqual(command.topics, ["REQ-102"]);
    assert.equal(command.sent, undefined);
    assert.equal(results.sent, undefined);
    assert.equal(results.investigations, true);
    assert.deepEqual(results.topics, []);
    assert.deepEqual(results.evidence, []);
    assert.doesNotMatch(JSON.stringify(results), /REQ-|查證完成|GitLab · /);
    assert.doesNotMatch(JSON.stringify([b, rows]), /下一張工單的未送出追問|追問草稿/);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    assert.equal(fs.existsSync(path.join(home, ".local/share/oncall-ade/runtime")), false);
    console.log("PASS two manual requests without opening the list, one automatic job excluded, both review editors and return focus, draft, clear across polls, no extra dispatch or outbox",
      details ? "(ticket details and local command during draft)" : "(chat button and general input)");
  } finally {
    db.close();
  }
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}

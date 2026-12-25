// Isolated desktop fixture. Only selecting a row sends a scoped question.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-shift-home-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 900;
  const cases = {};
  function add(id, title, extra = {}) {
    cases[id] = {
      id, title, service:"checkout", env:"stage", team:"平台", assignee:"demo",
      opened:now - 1800, updated, severity:2, source_version:"version-" + id,
      sessions:{standard:{state:"done", turns:[{
        time:now - 840, automatic:true, question:"首次唯讀查證",
        answer:"已核對最近的監控結果。", evidence:["原始監控證據 " + id],
      }]}},
      review:{revision:1}, ...extra,
    };
  }
  add("OPS-101", "結帳頁面延遲");
  add("OPS-102", "報表匯出異常", {review:{at:now - 720, revision:2, draft:"已覆核的回覆草稿"}});
  add("OPS-103", "登入逾時", {
    review:{at:now - 720, revision:2, draft:"已登記的回覆草稿"},
    contact:{at:now - 600, next:now + 1200},
  });
  add("OPS-104", "部署服務已復原", {closed:true});
  add("OPS-105", "已改派的案件", {assignee:"other"});
  const monitor = {alert:true, service:"inventory", sources:["Uptime Kuma"]};
  add("KUMA-1", "庫存同步延遲", monitor);
  add("KUMA-2", "庫存 API 無回應", {...monitor, opened:now - 1200, severity:3});

  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:"shift-home", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, model:{restored:true},
    }));
  } finally {
    seed.close();
  }
  const output = execFileSync(process.argv[2] ||
    path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
    encoding:"utf8", timeout:45000,
    env:{
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
      HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
    },
  });
  assert.match(output, /ADE smoke passed \(hidden\)/);
  const db = new DatabaseSync(file, {readOnly:true});
  try {
    const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
    const records = db.prepare("SELECT body FROM cases").all().map(row => JSON.parse(row.body));
    assert.equal(records.length, Object.keys(cases).length);
    for (const c of records) {
      assert.deepEqual(c.sessions.standard.turns, cases[c.id].sessions.standard.turns);
      assert.deepEqual(c.contact, cases[c.id].contact);
    }
    assert.doesNotMatch(JSON.stringify([b, records]), /未送出的覆核筆記|一般對話未送出的問題/);
    assert.equal(b.config.advanced_ui, false);
    assert.equal(b.model.generation, 0);
    assert.deepEqual(b.model.queued, []);
    assert.equal(b.agent.messages.length, 1);
    const [reply] = b.agent.messages;
    assert.equal(reply.question, "幫我看一下 OPS-101，我接下來要做什麼？");
    assert.deepEqual(reply.topics, ["OPS-101"]);
    assert.equal(reply.case_status, true);
    assert.equal(reply.title, "值班助手");
    assert.deepEqual(reply.evidence, []);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
  } finally {
    db.close();
  }
  console.log("PASS chat-first picker, four counters, one scoped question, stale row rejection, urgent ordering, inline previews and side pane and drafts without duplicate dispatch or writeback");
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}

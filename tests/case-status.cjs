// A historical lookup can become a live card. Recheck and cancellation receipts stay historical.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-case-status-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 900;
  const ids = ["CASE-101", "CASE-102", "CASE-103"];
  const cases = Object.fromEntries(ids.map((id, i) => [id, {
    id, title:"建置工單 " + id, service:"build", env:"stage", team:"平台",
    assignee:"demo", severity:2, opened:updated - 300 + i, updated,
    update:{seq:i + 1, at:updated, events:["Assigned"]}, source_version:"version-" + id,
    sessions:i ? {} : {standard:{state:"done", turns:[{
      time:now - 840, question:"首次唯讀查證", answer:"建置完成", evidence:["GitLab · 建置完成"],
    }]}},
    review:{revision:1}, prompt:{kind:i ? "start" : "review", until:0, revision:1, severity:2, updated},
  }]));
  const messages = [
    ["重查 CASE-103", "CASE-103 已排入重新查證。"],
    ["取消調查 CASE-103", "CASE-103 已取消。執行中的工作可能稍後才停止，結果將捨棄。"],
    ["查狀態 CASE-103", "CASE-103 · 共用 OLD-901 的調查 · 調查完成。本單仍需獨立覆核。"],
  ].map(([question, text], i) => ({
    number:i + 1, time:now - 700 + i, title:"工作管理", question, text, topics:["CASE-103"], evidence:[],
  }));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:"case-status", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, model:{restored:true, update_seq:ids.length}, agent:{recent:["CASE-103"], serial:messages.length, messages},
    }));
  } finally {
    seed.close();
  }

  let recorded;
  for (let run = 0; run < 2; run++) {
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout:45000, encoding:"utf8",
      env:{
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file);
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), ids);
      for (const c of rows) {
        assert.deepEqual(c.sessions.standard?.turns, cases[c.id].sessions.standard?.turns);
        if (c.assignee === "demo") assert.deepEqual(c.update, cases[c.id].update);
        if (c.id !== "CASE-101") {
          assert.equal(c.contact, undefined);
          continue;
        }
        recorded ??= c.contact;
        assert.equal(c.review.note, "使用者確認可完成建置");
        assert.equal(c.prompt.kind, "follow_up");
        assert.equal(recorded.next, recorded.at + 15 * 60);
        assert.deepEqual(c.contact, recorded);
      }
      const saved = b.agent.messages;
      for (const [i, m] of saved.slice(0, 2).entries()) {
        assert.equal(m.case_status, undefined);
        assert.deepEqual(m, messages[i]);
      }
      const lookups = saved.slice(2);
      assert.deepEqual(lookups.map(m => m.topics), [["CASE-103"], ["CASE-101"], ["CASE-102"], ["CASE-101"]]);
      assert.deepEqual(lookups.map(m => m.question), ["查狀態 CASE-103", "查狀態 CASE-101", "查狀態 CASE-102", "查狀態"]);
      for (const m of lookups) {
        assert.equal(m.case_status, true);
        assert.equal(m.title, "案件狀態");
        assert.deepEqual(m.evidence, []);
        assert.doesNotMatch(m.text, /OLD-901|建置|待覆核|已回覆|已取消|調查完成|轉回草稿/);
      }
      assert.doesNotMatch(JSON.stringify(lookups), /使用者確認可完成建置|GitLab · 建置完成/);
      assert.doesNotMatch(JSON.stringify([b, rows]), /查狀態未送出的追問/);
      assert.deepEqual(b.agent.recent, run ? [] : ["CASE-103"]);
      if (run) assert.equal(b.model.reset_at, b.agent.serial);
      assert.equal(b.model.update_seq, ids.length);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      if (!run) db.exec("UPDATE cases SET body=json_set(body,'$.assignee','other') WHERE id='CASE-102'");
    } finally {
      db.close();
    }
  }
  console.log("PASS live case status, scoped lookup, review → draft → follow-up, preserved receipts and draft, legacy migration, reassignment, restart and reset, no dispatch or outbox");
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}

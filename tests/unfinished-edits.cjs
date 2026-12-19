// Only the query is saved. The window owns the live list and all unfinished text.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-unfinished-edits-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 900;
  const cases = {};
  for (const [i, type] of ["review", "draft", "check", "untouched", "alert"].entries()) {
    const id = "EDT-" + (100 + i), alert = type === "alert", approved = !alert && type !== "review";
    const severity = alert ? 2 : 4 - i;
    cases[id] = {
      id, severity, alert, closed:alert, title:"建置服務 " + id,
      service:"build", env:"stage", team:"平台", assignee:"demo", opened:updated - 300, updated,
      signal:alert || type === "draft" || type === "check"
        ? {symptom:"build", owner:"EDT-104", origin:alert ? "Uptime Kuma" : "Jira"} : undefined,
      sessions:{standard:{state:"done", turns:[{
        time:updated + 100, question:"首次唯讀查證", answer:"已恢復", evidence:["原始證據 " + id],
      }]}},
      update:alert ? undefined : {seq:i + 1, at:updated, events:["Assigned"]},
      source_version:"version-" + id, reply_base:type === "check" ? "prior-" + id : undefined,
      review:{revision:2, at:approved ? updated + 180 : 0, draft:approved ? "原始建議 " + id : ""},
      prompt:alert ? undefined : {kind:approved ? "draft" : "review", revision:2, severity, updated, until:0},
    };
  }
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:"unfinished-edits", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, unified:true, model:{restored:true, update_seq:4},
    }));
  } finally {
    seed.close();
  }

  let saved, recorded;
  for (let run = 0; run < 2; run++) {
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
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      assert.doesNotMatch(JSON.stringify([b, rows]), /保留提問內容|保留覆核內容|改寫[甲乙]的內容/);
      for (const c of rows) {
        const original = cases[c.id];
        assert.deepEqual(c.update, original.update);
        assert.deepEqual(c.sessions.standard.turns, original.sessions.standard.turns);
        assert.equal(c.review.draft, original.review.draft);
        assert.equal(c.review.at, original.review.at);
        assert.equal(c.reply_base, original.reply_base);
        if (c.id === "EDT-102") {
          recorded ??= c.contact;
          assert.deepEqual(c.contact, recorded);
          assert.ok(recorded.at >= now && recorded.at <= Math.floor(Date.now() / 1000));
          assert.equal(recorded.next, recorded.at + 25 * 60);
          assert.equal(c.review.revision, original.review.revision + 1);
          assert.deepEqual(c.prompt, {...original.prompt, kind:"follow_up", revision:c.review.revision, until:recorded.next});
        } else {
          assert.equal(c.contact, undefined);
          assert.deepEqual(c.prompt, original.prompt);
        }
      }
      const messages = b.agent.messages;
      assert.equal(messages.length, 5);
      assert.deepEqual(messages[0].page, ["open",0]);
      assert.deepEqual(messages[0].topics, ["EDT-100","EDT-101","EDT-102","EDT-103"]);
      assert.equal(messages[2].case_status, true);
      assert.deepEqual(messages[2].topics, ["EDT-103"]);
      for (const m of [messages[1],messages[3],messages[4]]) {
        assert.equal(m.unfinished_edits, true);
        assert.equal(m.title, "未完成編輯");
        assert.equal(m.page, undefined);
        assert.equal(m.page_state, undefined);
        assert.deepEqual(m.topics, []);
        assert.deepEqual(m.evidence, []);
        assert.doesNotMatch(JSON.stringify(m), /EDT-\d+|建置服務|原始證據|原始建議/);
      }
      saved ??= messages;
      assert.deepEqual(messages, saved);
      assert.equal(b.model.update_seq, 4);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    } finally {
      db.close();
    }
  }
  console.log("PASS live unfinished review, draft and own comment, original numbering, refresh, return, registration, restart, no stored private text, dispatch, unread changes or outbox");
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}

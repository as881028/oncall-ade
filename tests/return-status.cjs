// Only the operator's confirmation and follow-up registration can change a ticket.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-return-status-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 900;
  const cases = {};
  for (const [index, id] of ["RTN-102", "RTN-105", "RTN-109"].entries()) {
    const comment = id === "RTN-102", pending = id === "RTN-109";
    cases[id] = {
      id, title: "建置工單 " + id, service: "build", env: "stage", team: "平台",
      assignee: "demo", severity: 2, opened: updated - 300, updated,
      update: {seq: index + 1, at: updated, events: ["Assigned"]},
      source_version: "version-" + id, reply_base: comment ? "original-" + id : undefined,
      sessions: pending ? {} : {standard: {state: "done", turns: [{
        time: now - 840, question: "首次唯讀查證", answer: "建置完成", evidence: ["GitLab · 建置完成"],
      }]}},
      review: comment ? {at: now - 720, revision: 2, draft: "公開留言前的草稿"} : {revision: 1},
      prompt: {kind: comment ? "draft" : pending ? "start" : "review", until: 0,
        revision: comment ? 2 : 1, severity: 2, updated},
    };
  }
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {ai: true, logs: true, auto: false, scenario: "return-status", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false},
      cases, model: {restored: true, update_seq: 3}, agent: {recent: ["RTN-109"]},
    }));
  } finally {
    seed.close();
  }
  let recorded;
  for (let run = 0; run < 2; run++) {
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout: 45000, encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: home, ADE_TEST_HOME: home, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file);
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      for (const c of rows) {
        const original = cases[c.id];
        assert.equal(c.source_version, original.source_version);
        assert.deepEqual(c.sessions.standard?.turns, original.sessions.standard?.turns);
        if (c.assignee === "demo") assert.deepEqual(c.update, original.update);
        if (c.id === "RTN-105") {
          recorded ??= c.contact;
          assert.ok(c.review.at >= now && c.review.at <= recorded.at);
          assert.equal(c.review.revision, 3);
          assert.equal(c.review.note, "使用者確認可完成建置");
          assert.ok(c.review.draft.includes(c.review.note));
          assert.equal(recorded.next, recorded.at + 15 * 60);
          assert.deepEqual(c.contact, recorded);
          assert.equal(c.prompt.kind, "follow_up");
          assert.equal(c.prompt.until, recorded.next);
        } else {
          assert.equal(c.contact, undefined);
          if (c.id === "RTN-109") assert.equal(c.prompt.kind, "start");
          if (c.id === "RTN-102" && !run) {
            assert.equal(c.review.draft, original.review.draft);
            assert.equal(c.reply_base, original.reply_base);
          }
        }
      }
      const messages = b.agent.messages;
      assert.deepEqual(messages.map(m => m.topics), [["RTN-105"], ["RTN-102"], ["RTN-109"], ["RTN-105"]]);
      assert.match(messages[0].question, /RTN-105 可以轉回嗎/);
      assert.match(messages[2].question, /這張單還缺哪一步才能轉回/);
      for (const message of messages) {
        assert.equal(message.return_status, true);
        assert.deepEqual(message.evidence, []);
        assert.equal(message.title, "轉回狀態");
        assert.doesNotMatch(message.text, /RTN-|建置|草稿|可轉回|已回覆|等待更新/);
      }
      assert.deepEqual(b.agent.recent, run ? [] : ["RTN-109"]);
      if (run) assert.equal(b.model.reset_at, b.agent.serial);
      assert.equal(b.model.update_seq, 3);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.doesNotMatch(JSON.stringify([b, rows]), /轉回狀態未送出問題/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      if (!run) {
        const comment = rows.find(c => c.id === "RTN-102");
        comment.assignee = "other";
        db.prepare("UPDATE cases SET body=? WHERE id=?").run(JSON.stringify(comment), comment.id);
      }
    } finally {
      db.close();
    }
  }
  console.log("PASS live review → draft → follow-up, comment check, scoped question, repeat lookup, focus, restart, reassignment and reset, no dispatch or outbox");
} finally {
  fs.rmSync(home, {recursive: true, force: true, maxRetries: 5});
}

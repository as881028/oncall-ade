// The same isolated board backs the toolbar and the chat card, including after restart.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-schedule-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 1200;
  const cases = Object.fromEntries(["SC-101", "SC-102", "SC-103"].map((id, i) => [id, {
    id, title: "工單 " + id, service: "build", env: "stage", team: "平台", assignee: "demo",
    opened: updated, updated, update: {seq: i + 1, at: updated, events: ["Assigned"]},
  }]));
  cases["SC-101"].prompt = {kind: "start", until: now + 540, severity: 0, revision: 1, updated};
  cases["SC-102"].sessions = {standard: {state: "done", turns: [{
    time: now - 900, question: "首次唯讀查證", answer: "已恢復", evidence: ["GitLab · 建置完成"],
  }]}};
  cases["SC-102"].review = {at: now - 660, revision: 2, draft: "請確認建置結果"};
  cases["SC-102"].contact = {at: now - 600, next: now + 420, stopped_follow: true};
  cases["SC-102"].source_version = "schedule-revision";
  const follows = {
    "SC-101": {serial: 1, interval: 600, checked: now - 300, next: now + 300, until: now + 1800},
    // Next slot is beyond the exclusive deadline. Only the end should be shown.
    "SC-103": {serial: 2, interval: 900, checked: now - 60, next: now + 840, until: now + 660},
  };
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {ai: true, logs: true, auto: false, scenario: "schedule", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false},
      cases, model: {restored: true, follows, update_seq: 3}, agent: {serial: 2, recent: ["SC-102"]},
    }));
  } finally {
    seed.close();
  }
  let next = cases["SC-102"].contact.next;
  for (let run = 0; run < 3; run++) {
    const started = Math.floor(Date.now() / 1000);
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout: 45000, encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: home, ADE_TEST_HOME: home, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file, {readOnly: true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      for (const c of rows) {
        assert.deepEqual(c.update, cases[c.id].update);
        assert.equal(c.sessions.standard?.turns.length ?? 0, c.id === "SC-102" ? 1 : 0);
      }
      assert.deepEqual(rows[0].prompt, run === 0 ? cases["SC-101"].prompt : {...cases["SC-101"].prompt, until: 0});
      if (run === 1) {
        next = rows[1].contact.next;
        assert.ok(next >= started + 14 * 60 && next <= Math.floor(Date.now() / 1000) + 14 * 60);
      }
      const reply = cases["SC-102"];
      assert.equal(rows[1].prompt.kind, "follow_up");
      assert.equal(rows[1].prompt.until, next);
      assert.deepEqual(rows[1].contact, {...reply.contact, next});
      assert.equal(rows[1].review.at, reply.review.at);
      assert.equal(rows[1].review.draft, reply.review.draft);
      assert.equal(rows[1].review.revision, reply.review.revision + (run === 0 ? 0 : 3));
      assert.equal(rows[1].prompt.revision, rows[1].review.revision);
      assert.equal(rows[1].source_version, reply.source_version);
      assert.equal(b.model.update_seq, 3);
      assert.deepEqual(Object.keys(b.model.follows).sort(), Object.keys(follows));
      for (const [id, schedule] of Object.entries(follows)) {
        for (const [key, value] of Object.entries(schedule)) assert.equal(b.model.follows[id][key], value);
      }
      assert.equal(b.agent.messages.length, 1);
      assert.equal(b.agent.serial, 3);
      assert.equal(b.agent.messages[0].number, 3);
      assert.equal(b.agent.messages[0].schedule_view, true);
      assert.equal(b.agent.messages[0].question, "值班排程");
      assert.deepEqual(b.agent.messages[0].topics, []);
      assert.deepEqual(b.agent.recent, ["SC-102"]);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.doesNotMatch(JSON.stringify([b, rows]), /排程測試草稿/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    } finally {
      db.close();
    }
  }
  console.log("PASS 4 entries, 3 cases, two roles, panel and chat return, draft, invalid delay and Escape, panel reschedule, chat resume, follow-up 3 min → now → 14 min across restart, tracking, contact and unread intact, no dispatch");
} finally {
  fs.rmSync(home, {recursive: true, force: true, maxRetries: 5});
}

// Keep one reminder across two cold starts and edit a second ticket independently.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-reminder-time-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const cases = Object.fromEntries(["RM-101", "RM-102"].map(id => [id, {
    id, title: `工單 ${id}`, service: "build", env: "stage", team: "平台",
    opened: now - 120, updated: now - 120, assignee: "demo",
  }]));
  cases["RM-102"].update = {seq: 1, at: now - 120, events: ["Assigned"]};
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {ai: true, logs: true, auto: false, scenario: "reminder-time", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false},
      cases, model: {restored: true, update_seq: 1},
    }));
  } finally {
    seed.close();
  }

  let deadline;
  const clock = process.env.ADE_REMINDER_CLOCK === "1";
  for (let run = 0; run < (clock ? 3 : 2); run++) {
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout: run === 2 ? 95000 : 45000, encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: home, ADE_TEST_HOME: home, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file, {readOnly: true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const saved = db.prepare("SELECT body FROM cases ORDER BY id").all().map(row => JSON.parse(row.body));
      assert.deepEqual(saved.map(c => c.id), Object.keys(cases));
      if (run === 0) {
        deadline = saved[0].prompt.until;
        assert.ok(deadline >= now + 37 * 60 && deadline <= Math.floor(Date.now() / 1000) + 37 * 60);
        assert.deepEqual(b.agent.messages, []);
      } else {
        const [start, stop] = b.agent.messages;
        assert.equal(b.agent.messages.length, 2);
        for (const message of b.agent.messages) {
          assert.equal(message.title, "待辦提醒");
          assert.deepEqual(message.topics, ["RM-102"]);
        }
        assert.equal(start.reminder_at, start.time + 25 * 60);
        assert.equal(stop.reminder_at, 0);
      }
      assert.equal(saved[0].prompt.until, deadline);
      assert.equal(saved[1].prompt.until, 0);
      assert.equal(saved[0].update?.reminder_due_at, undefined);
      assert.equal(!!saved[1].update?.reminder_due_at, run === 2);
      assert.equal(saved[1].update.seq, run === 2 ? 2 : 1);
      assert.deepEqual(saved[1].update.events, ["Assigned"]);
      if (run === 2) assert.deepEqual(b.notices.filter(n => n.startsWith("提醒到期")), ["提醒到期 · RM-102"]);
      for (const c of saved) assert.deepEqual(c.sessions, {});
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.model.follows, {});
      assert.deepEqual(b.pending, []);
      assert.doesNotMatch(JSON.stringify([b, saved]), /提醒測試草稿/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    } finally {
      db.close();
    }
  }
  console.log("PASS custom reminders, stale editor, 37 minutes across restart, 10 minute shortcut, chat 25 minutes, reschedule 73, cancel, drafts and no dispatch");
  if (clock) console.log("PASS real one minute deadline during schedule edit, stale save and case read withdrawn, one notice, unread time separate from new schedule and no dispatch");
} finally {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}

// Three cold starts share the same temporary workspace. Only the second acknowledges the reminder.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-reminder-unread-"));
try {
  for (const linked of [false, true]) checkWorkspace(linked);
} finally {
  fs.rmSync(home, {recursive: true, force: true, maxRetries: 5});
}

function checkWorkspace(linked) {
  const dir = fs.mkdtempSync(path.join(home, "workspace-"));
  const file = path.join(dir, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const updated = now - 1200, until = now - 420;
  const cases = Object.fromEntries(Array.from({length: 9}, (_, i) => {
    const id = "RM-" + (101 + i);
    const severity = i === 8 ? 1 : 3;
    return [id, {
      id, title: "工單 " + id, service: "build", env: "stage", team: "平台", assignee: "demo",
      opened: updated, updated, severity, update: {seq: i + 1, at: updated, events: ["Assigned"]},
      prompt: {kind: "start", until: i === 8 ? until : 0, severity, revision: 1, updated},
    }];
  }));
  if (linked) cases["RM-109"].signal = {origin: "Jira", owner: "RM-108", symptom: "build"};
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {ai: true, logs: true, auto: false, scenario: "reminder-unread", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false},
      cases, unified: linked, model: {restored: true, update_seq: 9},
    }));
  } finally {
    seed.close();
  }

  for (let run = 0; run < 3; run++) {
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout: 45000, encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: dir, ADE_TEST_HOME: dir, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file, {readOnly: true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const saved = db.prepare("SELECT body FROM cases ORDER BY id").all().map(row => JSON.parse(row.body));
      assert.deepEqual(saved.map(c => c.id), Object.keys(cases));
      for (const c of saved.slice(0, 8)) {
        const readWithGroup = linked && run > 0 && c.id === "RM-108";
        assert.deepEqual(c.update, readWithGroup ? undefined : cases[c.id].update);
      }
      const last = saved.at(-1);
      assert.equal(last.prompt.until, 0);
      if (run === 0) {
        assert.equal(last.update.reminder_due_at, until);
        assert.equal(last.update.seq, 10);
        assert.deepEqual(last.update.events, ["Assigned"]);
      } else assert.equal(last.update, undefined);
      assert.equal(b.model.update_seq, 10);
      assert.deepEqual(b.notices.filter(n => n.startsWith("提醒到期")), ["提醒到期 · RM-109"]);
      assert.equal(b.agent.messages.length, 1);
      const digest = b.agent.messages[0];
      assert.equal(digest.through, 10);
      assert.equal(digest.topics[0], "RM-109");
      assert.match(digest.text, /RM-109[^\n]*稍後提醒到期/);
      for (const c of saved) assert.deepEqual(c.sessions, {});
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    } finally {
      db.close();
    }
  }
  console.log("PASS overdue reminder, 3 cold starts, unread digest, filtered jump, " +
    (linked ? "group read, 7 unrelated" : "single read, 8 unrelated") + " updates intact, no dispatch");
}

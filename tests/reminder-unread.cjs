// Verify the existing single, group and digest flows across three cold starts.
// A separate workspace exercises a live sequence through two filtered incidents.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-reminder-unread-"));
try {
  for (const mode of ["single", "group", "individual", "sequence"]) checkWorkspace(mode);
} finally {
  fs.rmSync(home, {recursive: true, force: true, maxRetries: 5});
}

function checkWorkspace(mode) {
  const linked = mode !== "single";
  const sequence = mode === "sequence";
  const dir = fs.mkdtempSync(path.join(home, "workspace-"));
  const file = path.join(dir, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const updated = now - 1200, until = now - 420;
  const cases = Object.fromEntries(Array.from({length: 9}, (_, i) => {
    const id = "RM-" + (101 + i);
    const expired = i === 8 || (sequence && i === 6);
    const severity = expired ? 1 : sequence && i === 5 ? 2 : 3;
    return [id, {
      id, title: "工單 " + id, service: "build", env: "stage", team: "平台", assignee: "demo",
      opened: updated, updated, severity, update: {seq: i + 1, at: updated, events: ["Assigned"]},
      prompt: {kind: "start", until: expired ? until : 0, severity, revision: 1, updated},
    }];
  }));
  if (linked) cases["RM-109"].signal = {origin: "Jira", owner: "RM-108", symptom: "build"};
  if (mode === "individual") cases["RM-107"].signal = {...cases["RM-109"].signal};
  if (sequence) cases["RM-107"].signal = {...cases["RM-109"].signal, owner: "RM-106"};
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

  for (let run = 0; run < (sequence ? 1 : 3); run++) {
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
      const reminders = b.notices.filter(n => n.startsWith("提醒到期"));
      if (sequence) {
        for (const c of saved) {
          const read = ["RM-109", "RM-106", "RM-107"].includes(c.id);
          assert.deepEqual(c.update, read ? undefined : cases[c.id].update);
          assert.equal(c.prompt.until, 0);
        }
        assert.equal(b.model.update_seq, 11);
        assert.deepEqual(reminders.sort(), ["提醒到期 · RM-107", "提醒到期 · RM-109"]);
        assert.deepEqual(b.agent.messages, []);
      } else {
        for (const c of saved.slice(0, 8)) {
          const read = linked && run > 0 && c.id === "RM-108";
          assert.deepEqual(c.update, read ? undefined : cases[c.id].update);
        }
        const last = saved.at(-1);
        assert.equal(last.prompt.until, 0);
        if (run === 0) {
          assert.equal(last.update.reminder_due_at, until);
          assert.equal(last.update.seq, 10);
          assert.deepEqual(last.update.events, ["Assigned"]);
        } else assert.equal(last.update, undefined);
        assert.equal(b.model.update_seq, 10);
        assert.deepEqual(reminders, ["提醒到期 · RM-109"]);
        assert.equal(b.agent.messages.length, 1);
        const digest = b.agent.messages[0];
        assert.equal(digest.through, 10);
        assert.equal(digest.topics[0], "RM-109");
        assert.match(digest.text, /RM-109[^\n]*稍後提醒到期/);
      }
      assert.doesNotMatch(JSON.stringify([b, saved]), /單筆已讀未送出草稿/);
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
  if (sequence) {
    console.log("PASS two due incidents, filtered next unread, return and exhaustion, 6 other updates intact, no dispatch or outbox");
    return;
  }
  const result = mode === "individual" ? "read one in panel and one in digest, linked third still unread"
    : linked ? "group read, 7 other updates intact" : "single read, 8 other updates intact";
  console.log("PASS overdue reminder, 3 cold starts, filtered jump, " + result + ", no dispatch or outbox");
}

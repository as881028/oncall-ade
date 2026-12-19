// Verify read-only visits separately from a sequence of explicit acknowledgements.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const modes = ["mixed", "summary", "successive"];
if (process.env.ADE_REMINDER_CLOCK === "1") modes.push("expiry", "refresh");
for (const mode of modes) {
  const mixed = mode !== "summary", successive = mode === "successive";
  const refresh = mode === "refresh", expiry = mode === "expiry" || refresh;
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-return-hint-"));
  try {
    const file = path.join(dir, "investigations.sqlite");
    const now = Math.floor(Date.now() / 1000), updated = now - 900;
    const cases = {};
    function add(id, severity, seq, event, fields = {}) {
      cases[id] = {
        id, title: "工單 " + id, service: "build", env: "stage", team: "平台",
        opened: updated - 120, updated, assignee: "demo", severity,
        update: seq ? {seq, at: updated + seq, events: [event]} : undefined, ...fields,
      };
    }
    if (mixed) {
      add("RT-100", 2, 1, "Assigned");
      add("RT-101", 2, 2, "Edited", {
        signal: {origin: "Jira", owner: "RT-100", symptom: "build"},
        opened: updated - 60, changed: true,
      });
      add("RT-102", 1, 5, "Assigned", {opened: updated});
      // The next incident still has an unread member even though its owner is read.
      if (successive) cases["RT-102"].signal = {origin: "Jira", owner: "RT-105", symptom: "build"};
    }
    add("RT-103", 3, 3, "Assigned", {
      prompt: {kind: "start", until: now + (expiry ? 30 : 600), severity: 3, revision: 1, updated},
    });
    // The fresh version must be acknowledged against the linked incident's owner.
    if (refresh) cases["RT-103"].signal = {origin: "Jira", owner: "RT-105", symptom: "build"};
    add("RT-104", 3, 4, "Closed", {closed: true});
    add("RT-105", 3); // Already read, but still an active task.
    const seed = new DatabaseSync(file);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config: {ai: true, logs: true, auto: false, scenario: expiry ? "return-expiry" : "return-hint", jira: "preview",
          skill: "oncall", onboarded: true, team: "平台", feedback: false},
        cases, unified: true, model: {restored: true, update_seq: 5},
      }));
    } finally {
      seed.close();
    }
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout: expiry ? 95000 : 45000, encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: dir, ADE_TEST_HOME: dir, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file, {readOnly: true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      for (const c of rows) {
        assert.deepEqual(c.sessions, {});
        if (expiry && c.id === "RT-103") {
          if (refresh) assert.equal(c.update, undefined);
          else {
            assert.equal(c.update.seq, 6);
            assert.equal(c.update.reminder_due_at, cases[c.id].prompt.until);
            assert.deepEqual(c.update.events, []);
          }
          assert.equal(c.prompt.until, 0);
          assert.deepEqual(b.notices.filter(n => n.startsWith("提醒到期")), ["提醒到期 · RT-103"]);
          continue;
        }
        const confirmed = successive && ["RT-101", "RT-100", "RT-102"].includes(c.id);
        assert.deepEqual(c.update, confirmed ? undefined : cases[c.id].update);
        assert.equal(c.prompt?.until, c.closed ? undefined : cases[c.id].prompt?.until ?? 0);
      }
      assert.equal(b.model.update_seq, expiry ? 6 : 5);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.agent.messages, []);
      assert.deepEqual(b.pending, []);
      assert.doesNotMatch(JSON.stringify([b, rows]), /返回提示未送出草稿/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    } finally {
      db.close();
    }
    console.log(refresh ? "PASS linked expiry viewed in place, explicit read and next, draft intact, one notice, no dispatch"
      : expiry ? "PASS fresh expiry after read withdraws next action, new unread intact, one notice, no dispatch"
      : successive ? "PASS explicit read RT-101 → RT-100 → RT-102, owner and focus, two untouched unread, draft intact, no dispatch"
      : mixed ? "PASS priority linked retry, live deferral and resume, targeted return, unread and draft intact, no dispatch"
      : "PASS summary only, closed unread stays in chat and returns to the same row, no dispatch");
  } finally {
    fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5});
  }
}

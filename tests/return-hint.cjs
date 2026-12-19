// A priority recommendation and its fallback share the same read-only navigation.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

for (const mixed of [true, false]) {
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
    }
    add("RT-103", 3, 3, "Assigned", {
      prompt: {kind: "start", until: now + 600, severity: 3, revision: 1, updated},
    });
    add("RT-104", 3, 4, "Closed", {closed: true});
    add("RT-105", 3); // Already read, but still an active task.
    const seed = new DatabaseSync(file);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config: {ai: true, logs: true, auto: false, scenario: "return-hint", jira: "preview",
          skill: "oncall", onboarded: true, team: "平台", feedback: false},
        cases, unified: true, model: {restored: true, update_seq: 5},
      }));
    } finally {
      seed.close();
    }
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
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      for (const c of rows) {
        assert.deepEqual(c.update, cases[c.id].update);
        assert.equal(c.prompt?.until, c.closed ? undefined : cases[c.id].prompt?.until ?? 0);
        assert.deepEqual(c.sessions, {});
      }
      assert.equal(b.model.update_seq, 5);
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
    console.log(mixed ? "PASS priority linked retry, live deferral and resume, targeted return, unread and draft intact, no dispatch"
      : "PASS summary only for deferred and closed unread, read task excluded, no dispatch");
  } finally {
    fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5});
  }
}

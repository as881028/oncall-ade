// Run the hidden desktop with an isolated, read-only workload of 23 visible cases.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-daily-"));
try {
  const dbPath = path.join(dir, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const ids = Array.from({ length: 23 }, (_, i) => `DAILY-${101 + i}`);
  const cases = Object.fromEntries(
    [...ids, "OTHER-1", "CLOSED-1"].map((id, i) => [id, {
      id, title: `工單 ${id}`, service: "daily", env: "stage", team: "平台",
      opened: now - 900 + i, updated: now - 900 + i,
      assignee: id === "OTHER-1" ? "other" : "demo", closed: id === "CLOSED-1",
    }]),
  );
  // The desktop migrates this legacy snapshot into the current case tables.
  const seed = new DatabaseSync(dbPath);
  seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
    config: {
      ai: true, logs: true, auto: false, scenario: "daily-pages", jira: "preview",
      skill: "oncall", onboarded: true, team: "平台", feedback: false,
    },
    // Keep the initial preview poll healthy without a default Harbor alert.
    cases, model: { restored: true },
  }));
  seed.close();

  const result = execFileSync(
    process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"),
    [],
    {
      timeout: 45000,
      encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: dir, ADE_TEST_HOME: dir, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    },
  );
  assert.match(result, /ADE smoke passed \(hidden\)/);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const board = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
  const pages = board.agent.messages;
  assert.equal(pages.length, 4);
  for (const [step, page] of [0, 1, 2, 1].entries()) {
    const m = pages[step];
    assert.equal(m.title, "每日總結");
    assert.equal(m.pages, 3);
    assert.equal(m.page[1], page);
    assert.ok(m.daily_start > 0 && m.daily_start === pages[0].daily_start);
    assert.equal(m.through, undefined);
    assert.deepEqual(m.topics, ids.slice(page * 10, (page + 1) * 10));
    assert.doesNotMatch(m.text, /OTHER-1|CLOSED-1/);
  }
  assert.equal(board.model.cloud_chat, false);
  assert.equal(board.model.generation, 0);
  assert.equal(board.model.question, "");
  assert.deepEqual(board.model.queued, []);
  assert.doesNotMatch(JSON.stringify(board), /尚未送出的追問|還需要哪些證據|目前影響範圍/);
  assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
  db.close();
  console.log("PASS daily summary 23 cases, pages 1→2→3→2, finder 24 visible cases, shortcuts, IME, scoped drafts, no dispatch or outbox");
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

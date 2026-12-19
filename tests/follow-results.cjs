// Exercise expiry during startup, live expiry and a second startup on the same disposable DB.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-follows-"));
try {
  const dbPath = path.join(dir, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const cases = {}, follows = {};
  const stats = { rechecks: 0, busy: 0, unavailable: 0, missed: 0 };
  const until = now - 60;
  const turns = [{
    time: now - 600, question: "首次唯讀查證", answer: "已取得紀錄", evidence: ["GitLab · 工作已完成"],
  }];
  const sessions = { standard: { state: "done", turns } };
  function add(id, fields, schedule) {
    cases[id] = {
      id, title: `工單 ${id}`, service: "build", env: "stage", team: "平台",
      opened: now - 900, updated: now - 900, assignee: "demo", ...fields,
    };
    follows[id] = {
      serial: Object.keys(cases).length, interval: 60, until, next: until,
      checked: until - 60, unchanged: 2, last: "same", stats, ...schedule,
    };
  }
  add("FOL-101", { sessions }, { stats: undefined }); // Older workspace, only the unchanged count.
  add("FOL-102", {}, { next: until - 180, checked: 0, unchanged: 0, last: "waiting" });
  add("FOL-103", { sessions: { standard: { state: "blocked" } } }, {
    last: "unavailable", unchanged: 0, stats: { ...stats, rechecks: 1, busy: 1, unavailable: 1 },
  });
  // Last comparison already complete, the exclusive deadline will pass while writing a question.
  const live = now + 8;
  add("FOL-104", { sessions }, { next: live, until: live, checked: live - 60, unchanged: 1 });
  add("FOL-105", { sessions: { standard: {
    state: "done", generation: 1,
    turns: [...turns, { ...turns[0], time: until - 30, question: "重新查證" }],
  } } }, { last: "busy", unchanged: 0, stats: { ...stats, rechecks: 1, busy: 1, generation: 1 } });
  add("CLOSED-1", { closed: true });
  add("OTHER-1", { assignee: "other" });
  add("UNLISTED-1", { unlisted: true });
  const seed = new DatabaseSync(dbPath);
  seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
    config: {
      ai: true, logs: true, auto: false, scenario: "follow-results", jira: "preview",
      skill: "oncall", onboarded: true, team: "平台", feedback: false,
    },
    cases, model: { restored: true, follows, generation: 1 }, agent: { serial: 8, recent: ["FOL-101"] },
  }));
  seed.close();

  function launch() {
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
    try {
      const board = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT id,body FROM cases ORDER BY id").all();
      assert.equal(rows.length, 8);
      const saved = Object.fromEntries(rows.map(row => [row.id, JSON.parse(row.body)]));
      for (const id of ["FOL-101", "FOL-102", "FOL-103", "FOL-104", "FOL-105"]) {
        const outcome = saved[id].follow_result;
        assert.ok(outcome.at >= follows[id].until);
        assert.equal(outcome.schedule.serial, follows[id].serial);
        assert.equal(outcome.schedule.until, follows[id].until);
      }
      assert.equal(saved["FOL-102"].follow_result.schedule.stats.missed, 3);
      assert.equal(saved["FOL-101"].follow_result.schedule.stats.partial, true);
      assert.equal(saved["FOL-105"].follow_result.rechecked, true);
      assert.deepEqual(Object.keys(saved).filter(id => saved[id].update?.events.includes("TrackingGap")),
        ["FOL-102", "FOL-103"]);
      assert.deepEqual(board.notices.filter(s => s.includes("追蹤到期")).map(s => s.split(" ")[0]).sort(),
        ["FOL-101", "FOL-102", "FOL-103", "FOL-104", "FOL-105"]);
      for (const id of ["CLOSED-1", "OTHER-1", "UNLISTED-1"]) {
        assert.equal(saved[id].follow_result, undefined);
      }
      assert.deepEqual(board.model.follows, {});
      assert.deepEqual(board.agent.messages, []);
      assert.equal(board.agent.serial, 8);
      assert.deepEqual(board.agent.recent, ["FOL-101"]);
      assert.equal(board.model.cloud_chat, false);
      assert.equal(board.model.generation, 1);
      assert.equal(board.model.question, "");
      assert.deepEqual(board.model.queued, []);
      assert.doesNotMatch(JSON.stringify([board, saved]), /稍後再送的一般問題|待核對的追問/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      return {
        results: Object.values(saved).map(c => c.follow_result),
        updates: Object.values(saved).map(c => c.update),
        notices: board.notices, seq: board.model.update_seq,
      };
    } finally {
      db.close();
    }
  }
  const first = launch();
  assert.deepEqual(launch(), first);
  console.log("PASS tracking results, 5 visible, 3 excluded, live expiry, legacy counts, completed recheck, return links, drafts, restart without duplicate reminders or dispatch");
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

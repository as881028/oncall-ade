// Open the same disposable snapshot twice. Both identical questions start outside the 40-row window.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-question-history-"));
try {
  const dbPath = path.join(dir, "investigations.sqlite");
  const time = Math.floor(Date.now() / 1000) - 180;
  const ids = Array.from({ length: 42 }, (_, i) => `HIST-${101 + i}`);
  const cases = Object.fromEntries([...ids, "HIDDEN-1"].map((id, i) => [id, {
    id, title: `工單 ${id}`, service: "build", env: "stage", team: "平台",
    opened: time + i + 1, updated: time + i + 1, assignee: id === "HIDDEN-1" ? "other" : "demo",
  }]));
  const question = "目前的調查進度如何？";
  const message = (number, offset, question, text, sent) => ({
    number, time: time + offset, question, text, title: "平台", topics: [], evidence: [],
    ...(sent && { sent }),
  });
  // Receipts are stored in completion order. The first three and both sends share a timestamp.
  const messages = [
    message(1, 0, "工作總覽", "總覽已更新"),
    message(2, 0, "異動摘要", "沒有新異動"),
    message(3, 0, "每日總結", "沒有待覆核項目"),
    message(4, 60, question, "第一次查詢結果", { time, after_message: 1 }),
    message(5, 61, question, "第二次查詢結果", { time, after_message: 2 }),
    message(6, 62, "舊版提問", "舊版回答"),
    message(7, 64, "已改派的提問", "已改派的回覆", {
      time: time + 63, after_message: 6, cases: ["HIDDEN-1"],
    }),
  ];
  const seed = new DatabaseSync(dbPath);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {
        ai: true, logs: true, auto: false, scenario: "question-history", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false,
      },
      cases, model: { restored: true }, agent: { serial: 7, messages },
    }));
  } finally {
    seed.close();
  }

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
      const rows = db.prepare("SELECT body FROM cases").all().map(row => JSON.parse(row.body));
      assert.equal(rows.filter(c => c.assignee === "demo").length, 42);
      for (const c of rows) assert.deepEqual(c.sessions, {});
      assert.equal(board.agent.serial, 7);
      assert.deepEqual(board.agent.messages.filter(m => m.number !== 7), messages.slice(0, 6));
      assert.equal(board.model.generation, 0);
      assert.equal(board.model.cloud_chat, false);
      assert.equal(board.model.question, "");
      assert.deepEqual(board.model.queued, []);
      assert.doesNotMatch(JSON.stringify([board, rows]), /回看時的一般草稿|回看時的單案草稿/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      return board.agent;
    } finally {
      db.close();
    }
  }
  const first = launch();
  assert.deepEqual(launch(), first);
  console.log("PASS delayed replies across 42 cases, two identical same-second questions, legacy and hidden messages, return focus, drafts and restart without dispatch");
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

// Revisit retained chat replies independently of the investigation sessions.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-daily-questions-"));
try {
  const dbPath = path.join(dir, "investigations.sqlite");
  const start = new Date().setHours(0, 0, 0, 0) / 1000;
  const later = Math.min(start + 1, Math.floor(Date.now() / 1000));
  const ids = Array.from({ length: 42 }, (_, i) => `ASK-${101 + i}`);
  const cases = Object.fromEntries([...ids, "PRIVATE-1"].map((id, i) => [id, {
    id, title: `案件 ${id}`, service: "checkout", env: "stage", team: "平台",
    opened: i < 2 ? start - 60 : later, updated: i < 2 ? start - 60 : later,
    assignee: id === "PRIVATE-1" ? "other" : "demo",
    signal: { origin: "Jira", symptom: "latency", owner: i < 2 ? ids[0] : id },
  }]));
  const reply = (number, time, question, topics, fields = {}) => ({
    number, time, question, title: "平台", text: `查詢結果 ${number}`, topics,
    evidence: topics.map(id => `Jira ${id} · 樣本 ${number}`), ...fields,
  });
  const messages = [
    reply(1, start - 1, "昨天的提問", [ids[0]]),
    reply(2, start, "查手冊", [ids[0]], { sop: true }),
    reply(3, start, "已改派的追問", [ids[0], "PRIVATE-1"]),
    reply(4, start, "沒有依據的提問", [ids[0]], { evidence: [] }),
    // Two cross-case questions sent before midnight completed in the same second today.
    ...[5, 6].map(n => reply(n, start, "逾時影響範圍？", ids.slice(0, 2), {
      sent: { time: start - 1, after_message: 1, cases: ids.slice(0, 2) },
    })),
    ...Array.from({ length: 10 }, (_, i) => reply(7 + i, later, `確認批次 ${i}`, [ids[2 + i]])),
  ];
  const seed = new DatabaseSync(dbPath);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {
        ai: true, logs: true, auto: false, scenario: "daily-questions", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false,
      },
      cases, unified: true, model: { restored: true }, agent: { serial: messages.length, messages },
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
      assert.equal(board.agent.serial, messages.length + 2);
      assert.equal(board.agent.messages.length, messages.length + 2);
      const [daily, next] = board.agent.messages.slice(-2);
      assert.equal(daily.daily_start, start);
      assert.match(daily.text, /完成調查 0 輪/);
      assert.equal(daily.daily_activity, undefined);
      assert.deepEqual(daily.daily_answers, messages.slice(4).map(m => m.number).reverse());
      assert.doesNotMatch(JSON.stringify(daily), /逾時影響範圍|查詢結果|樣本/);
      assert.ok(daily.topics.includes("ASK-102"));
      assert.equal(next.page[1], 1);
      assert.equal(next.daily_answers, undefined);
      assert.equal(board.model.cloud_chat, false);
      assert.equal(board.model.generation, 0);
      assert.equal(board.model.question, "");
      assert.deepEqual(board.model.queued, []);
      assert.deepEqual(board.pending, []);
      const rows = db.prepare("SELECT body FROM cases").all().map(row => JSON.parse(row.body));
      assert.equal(rows.length, 43);
      for (const c of rows) assert.deepEqual(c.sessions, {});
      assert.doesNotMatch(JSON.stringify([board, rows]), /回看問題草稿/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      return board.agent;
    } finally {
      db.close();
    }
  }
  const first = launch();
  assert.deepEqual(launch(), first);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("UPDATE cases SET body=json_set(body,'$.assignee','other') WHERE id='ASK-102'");
  } finally {
    db.close();
  }
  assert.deepEqual(launch(), first);
  console.log("PASS daily questions, 42 cases, 12 replies, same-second cross-case answers, later evidence, search, pages, drafts, restart and reassignment without dispatch");
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

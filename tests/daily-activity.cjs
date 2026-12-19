// Open today's summary, then reopen the same isolated workspace without requesting it again.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-daily-activity-"));
try {
  const dbPath = path.join(dir, "investigations.sqlite");
  const start = new Date().setHours(0, 0, 0, 0) / 1000;
  const latest = Math.min(start + 1, Math.floor(Date.now() / 1000));
  const ids = Array.from({ length: 12 }, (_, i) => `DAY-${100 + i}`);
  const turn = (id, label, time = start) => ({
    time, question: "首次唯讀查證", answer: label, evidence: [`Jira ${id} · ${label}`],
  });
  const session = (...turns) => ({ state: "done", turns });
  const cases = Object.fromEntries([...ids, "OLD-1", "SOP-1", "OTHER-1"].map(id => [id, {
    id, title: `案件 ${id}`, service: "daily", env: "stage", team: "平台",
    opened: start - 120, updated: start, assignee: id === "OTHER-1" ? "other" : "demo",
    signal: {
      origin: id === "DAY-111" ? "Uptime Kuma" : "Jira", symptom: "availability",
      owner: ["DAY-101", "OTHER-1"].includes(id) ? "DAY-111" : id,
    },
    sessions: { standard: session(turn(id, "核對結果", id === "DAY-109" ? latest : start)) },
  }]));
  cases["DAY-100"].closed = true;
  // An owner mentioned in a row can be outside the numbered work list.
  cases["DAY-103"].signal.owner = "DAY-100";
  cases["DAY-100"].sessions = {
    standard: session(
      turn("DAY-100", "昨天", start - 1), turn("DAY-100", "第一次"),
      { ...turn("DAY-100", "手冊"), sop: true }, turn("DAY-100", "第二次"),
    ),
    personal: session(turn("DAY-100", "個人查證")),
  };
  Object.assign(cases["DAY-111"], { alert: true, closed: true, sessions: {} });
  cases["OLD-1"].sessions.standard.turns[0].time = start - 1;
  cases["SOP-1"].sessions.standard.turns[0].sop = true;
  const seed = new DatabaseSync(dbPath);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {
        ai: true, logs: true, auto: false, scenario: "daily-activity", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false,
      },
      cases, unified: true, model: { restored: true },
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
      const [first, next] = board.agent.messages;
      assert.equal(board.agent.messages.length, 2);
      assert.equal(first.title, "每日總結");
      assert.match(first.text, /完成調查 13 輪 · 解除告警 1 件/);
      assert.equal(first.daily_start, start);
      assert.equal(first.page[1], 0);
      assert.ok(first.page_owners.includes("DAY-100"));
      assert.ok(first.topics.includes("DAY-103") && !first.topics.includes("DAY-100"));
      assert.equal(next.page[1], 1);
      assert.equal(next.daily_activity, undefined);
      assert.deepEqual(first.daily_activity.map(entry => entry.id),
        latest > start ? ["DAY-109", ...ids.filter(id => id !== "DAY-109")] : ids);
      assert.equal(first.daily_activity.flatMap(entry => entry.rounds).length, 13);
      assert.deepEqual(first.daily_activity.at(-1), { id: "DAY-111", rounds: [], recovered_at: start });
      assert.doesNotMatch(JSON.stringify(first.daily_activity), /核對結果|個人查證|第一次|第二次/);
      assert.equal(board.kuma, null);
      assert.equal(board.model.cloud_chat, false);
      assert.equal(board.model.generation, 0);
      assert.equal(board.model.question, "");
      assert.deepEqual(board.model.queued, []);
      assert.deepEqual(board.pending, []);
      const saved = db.prepare("SELECT body FROM cases").all().map(row => JSON.parse(row.body));
      assert.equal(saved.length, Object.keys(cases).length);
      for (const { id, sessions } of saved) {
        assert.deepEqual(Object.keys(sessions).sort(), Object.keys(cases[id].sessions).sort());
        for (const [key, session] of Object.entries(sessions)) {
          assert.equal(session.state, "done");
          assert.equal(session.generation, 0);
          assert.deepEqual(session.turns, cases[id].sessions[key].turns);
        }
      }
      assert.doesNotMatch(JSON.stringify([board, saved]), /總結回看草稿/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      return board.agent;
    } finally {
      db.close();
    }
  }
  const first = launch();
  assert.deepEqual(launch(), first);
  for (const hidden of ["DAY-100", "DAY-103"]) {
    const db = new DatabaseSync(dbPath);
    try {
      for (const id of ["DAY-100", "DAY-103"]) {
        const saved = JSON.parse(db.prepare("SELECT body FROM cases WHERE id=?").get(id).body);
        saved.assignee = hidden === id ? "other" : "demo";
        db.prepare("UPDATE cases SET body=? WHERE id=?").run(JSON.stringify(saved), id);
      }
    } finally {
      db.close();
    }
    assert.deepEqual(launch(), first);
  }
  console.log("PASS daily activity, 12 cases, 13 rounds, recovery links, original evidence, independent pages, drafts, restart and two reassignments without dispatch");
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

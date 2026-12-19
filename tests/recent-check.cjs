// Inspect the last completed check from a case draft, without invoking an agent.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-recent-check-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const t = Math.floor(Date.now() / 1000) - 120;
  const cases = Object.fromEntries(["RC-101", "RC-102", "RC-103", "RC-104", "PRIVATE-1"].map(id => [id, {
    id, title: `案件 ${id}`, service: "checkout", env: "stage", team: "平台",
    assignee: id === "PRIVATE-1" ? "other" : "demo", opened: t - 60, updated: t - 60,
    signal: {origin: "Jira", owner: id, symptom: "latency"}, sessions: {},
  }]));
  const session = (id, label, time) => ({
    state: "done", turns: [{time, question: "首次唯讀查證", answer: label, evidence: [`Jira ${id} · ${label}樣本`]}],
  });
  for (const id of ["RC-101", "RC-102", "RC-103"])
    cases[id].sessions.standard = session(id, "標準查證", t);
  Object.assign(cases["RC-102"], {changed: true, updated: t + 10});
  cases["RC-103"].sessions.personal = session("RC-103", "個人查證", t + 1);
  const reply = (number, time, text, extra = {}) => ({
    number, time, text, title: "平台", question: "RC-101 有進展嗎？",
    topics: ["RC-101"], evidence: [`Jira RC-101 · ${text}樣本`], ...extra,
  });
  const messages = [
    reply(1, t + 1, "第一筆"),
    reply(2, t + 1, "第二筆"),
    reply(3, t + 2, "手冊", {sop: true}),
    reply(4, t + 3, "已改派", {topics: ["RC-101", "PRIVATE-1"]}),
    reply(5, t + 4, "不可見提問", {sent: {time: t + 3, after_message: 4, cases: ["PRIVATE-1"]}}),
    reply(6, t + 5, "無依據", {question: "RC-104 有進展嗎？", topics: ["RC-104"], evidence: []}),
  ];
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {ai: true, logs: true, auto: false, scenario: "recent-check", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false},
      cases, unified: true, model: {restored: true}, agent: {serial: messages.length, messages},
    }));
  } finally {
    seed.close();
  }

  for (let run = 0; run < 2; run++) {
    if (run === 1) {
      // Simulate a lost source between visits to the same stored conversation.
      const db = new DatabaseSync(file);
      try {
        db.exec("UPDATE workspace SET data=json_set(data,'$.jira_error','測試來源中斷') WHERE id=1");
      } finally {
        db.close();
      }
    }
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout: 45000, encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: home, ADE_TEST_HOME: home, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file, {readOnly: true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      assert.equal(b.jira_error, run === 1 ? "測試來源中斷" : "");
      assert.deepEqual(b.agent.messages, messages);
      assert.equal(b.model.cloud_chat, false);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      const saved = db.prepare("SELECT body FROM cases").all().map(row => JSON.parse(row.body));
      assert.equal(saved.length, Object.keys(cases).length);
      for (const {id, sessions} of saved) {
        assert.deepEqual(Object.keys(sessions).sort(), Object.keys(cases[id].sessions).sort());
        for (const [kind, session] of Object.entries(sessions)) {
          assert.equal(session.generation, 0);
          assert.equal(session.state, "done");
          assert.deepEqual(session.turns, cases[id].sessions[kind].turns);
        }
      }
      assert.doesNotMatch(JSON.stringify([b, saved]), /查證預覽草稿/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    } finally {
      db.close();
    }
  }
  console.log("PASS recent check, same-second chat, updated ticket, personal investigation, drafts, selection and restart with Jira unavailable, no dispatch");
} finally {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}

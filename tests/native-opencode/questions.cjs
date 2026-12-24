// Real OpenCode with an isolated profile. A single initial dispatch per
// ticket. Human input returns through the existing tool, never a new prompt.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const first = "OPS-401",
  second = "OPS-402";
const calls = [],
  mode = process.env.ADE_TEST_QUESTIONS;
const disabled = mode === "default" || mode === "denied";
const ordinary = disabled || mode === "noask";
let bytesSent = 0,
  asked = 0,
  replied = 0;
exports.assignments = (rows) => {
  if (mode === "serial" && !replied) return rows.slice(0, 1);
  if (mode === "withdraw" && calls.some(([id, n]) => id === second && n === 1)) return rows.slice(1);
  return rows;
};
exports.respond = async ({ messages, index, returned, names, bytes, emit }) => {
  bytesSent += bytes;
  assert.equal(messages.filter((m) => m.role === "user").length, 1);
  const ids = [...new Set(JSON.stringify(messages[index]).match(/OPS-40[12]/g))];
  assert.equal(ids.length, 1);
  const [id] = ids;
  calls.push([id, returned.length]);
  assert.equal(names.includes("question"), !disabled, "question tool does not match explicit permission");
  for (const name of ["bash", "edit", "write", "task"]) assert(!names.includes(name));
  if (!returned.length) return emit(null, "desk_ticket", { id });
  assert.equal(returned[0].content, id + " 工單延遲");
  if (!ordinary && id === first && returned.length === 1) {
    asked = Date.now();
    return emit(null, "question", {
      questions: [
        {
          header: "核對環境",
          question: "請確認環境？  SYNTHETIC_ASK",
          options: [
            { label: "正式", description: "線上" },
            { label: "測試", description: "測試環境" },
          ],
        },
      ],
    });
  }
  if (!ordinary && id === first) {
    replied = Date.now();
    assert.equal(returned.length, 2);
    // Before the second assignment its number is just part of the human's answer.
    const expected = mode === "serial" ? "OPS-402 的資料" : "SYNTHETIC_ANSWER";
    assert(JSON.stringify(returned[1]).includes(expected));
  } else {
    if (mode === "early") await new Promise((r) => setTimeout(r, 2800));
    assert.equal(returned.length, 1);
    assert.doesNotMatch(JSON.stringify(messages), /SYNTHETIC_ASK|SYNTHETIC_ANSWER|OPS-402 的資料/);
  }
  return emit(
    JSON.stringify({
      conclusion: id + " 已核對延遲",
      evidence: [returned[0].content],
      gaps: [],
      next: ordinary ? "要確認影響時段嗎？" : "確認影響時段",
    }),
  );
};
exports.run = async ({ state, workspace, env, run, database }) => {
  const dir = state + "/company/assigned-" + workspace;
  fs.mkdirSync(dir, { recursive: true });
  const seed = new DatabaseSync(dir + "/investigations.sqlite");
  seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  seed.prepare("INSERT INTO workspace VALUES(1,?)").run(
    JSON.stringify({
      config: {
        ai: true,
        logs: true,
        auto: true,
        scenario: "human-" + mode,
        jira: "company",
        skill: "oncall",
        onboarded: true,
        team: "平台",
        feedback: false,
      },
    }),
  );
  seed.close();
  exports.active = true;
  const output = await run({
    ...env,
    ADE_TEST_HOME: state,
    ...(mode === "default" ? {} : { ADE_TICKET_QUESTIONS: "1" }),
  });
  assert.match(output, /ADE smoke passed/);
  const stopped = mode === "cancel" || mode === "withdraw";
  const a = [
      [first, 0],
      [first, 1],
    ],
    b = [
      [second, 0],
      [second, 1],
    ];
  assert.deepEqual(
    calls,
    mode === "serial"
      ? [...a, [first, 2], ...b]
      : stopped || ordinary
        ? [...a, ...b]
        : [...a, ...b, [first, 2]],
  );
  if (mode === "long") assert(replied - asked > 180000);
  const db = database(state);
  const cases = db.prepare("SELECT body FROM cases").all();
  assert(cases.length === 2 || (mode === "withdraw" && cases.length === 1));
  for (const row of cases) {
    const c = JSON.parse(row.body),
      s = c.sessions.standard;
    if (stopped && c.id === first) {
      if (mode === "cancel") assert.equal(s.state, "cancelled");
      assert(!s?.turns?.length);
      continue;
    }
    assert.equal(s.state, "done");
    assert.equal(s.turns.length, 1);
    assert(s.turns[0].automatic);
  }
  for (const table of ["workspace", "cases", "investigations"])
    assert.doesNotMatch(
      JSON.stringify(db.prepare("SELECT * FROM " + table).all()),
      /SYNTHETIC_ASK|SYNTHETIC_ANSWER|OPS-402 的資料/,
    );
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox").get().n, 0);
  db.close();
  console.log(
    "PASS",
    mode,
    JSON.stringify(calls),
    "2 prompts,",
    calls.length,
    "provider requests,",
    bytesSent,
    "input bytes,",
    replied ? replied - asked + " ms from question to answer" : "no continuation",
    "0 outbox",
  );
};

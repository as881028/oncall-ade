const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dailyQuestions, questionPage } = require("../apps/desktop/src/dailyQuestions.ts");

const id = "REV-1", peer = "REV-10";
function reply(number, extra = {}) {
  return {number, time: 20, question: "目前還有影響嗎？", text: "待處理", topics: [id, peer],
    evidence: ["Jira REV-1 · v1", "Jira REV-10 · v2"], ...extra};
}
function board(...messages) {
  return {unified: true, model: {enabled: true, reset_at: 0}, agent: {messages},
    cases: Object.fromEntries([id, peer].map(key => [key, {id: key, assignee: "demo", signal: {origin: "Jira"}}]))};
}
const day = {number: 30, daily_start: 10, time: 20, daily_answers: [4, 1, 3, 2, 2]};
const questions = (b, summary = day) => dailyQuestions(b, summary).map(a => a.number);

test("reply time and number fix the day, ordering and cutoff independently of wording or submission time", () => {
  const b = board(reply(1, {time: 10, sent: {time: 9}}), reply(2), reply(3), reply(4, {time: 19}), reply(5));
  assert.deepEqual(questions(b), [3, 2, 4, 1]);
  assert.deepEqual(dailyQuestions(b, day)[0], {number: 3, time: 20, question: "目前還有影響嗎？", topics: [id, peer]});
  assert.deepEqual(questions(b, {...day, number: 3}), [2, 1]);
  assert.deepEqual(questions(b, {...day, daily_answers: undefined}), []);
  assert.deepEqual(questions(b, {...day, daily_start: undefined}), []);
  assert.deepEqual(questions(board(reply(1, {time: 9}), reply(2, {time: 21}))), []);
});

test("visibility is checked again for all topic and original question references", () => {
  const b = board(reply(1), reply(2, {topics: [id], sent: {cases: [peer]}}),
    reply(3, {topics: [id], evidence: ["Jira REV-1 · v2"]}));
  assert.deepEqual(questions(b), [3, 2, 1]);
  b.cases[peer].assignee = "other";
  assert.deepEqual(questions(b), [3]);
  delete b.cases[peer];
  assert.deepEqual(questions(b), [3]);
  b.model.reset_at = 3;
  assert.deepEqual(questions(b), []);
  b.model.reset_at = 0;
  b.agent.messages = [reply(5)];
  assert.deepEqual(questions(b), []);
});

test("controls, failed replies and unsupported evidence cannot become questions", () => {
  for (const patch of [{retry: {}}, {sent: {automatic:true}}, {sop: true}, {daily_start: 10}, {through: 0}, {page: ["Open", 0]},
      {text: " "}, {question: " "}, {topics: []}, {evidence: []}, {evidence: ["Jira REV-1 ·  "]},
      {evidence: ["unrelated · Jira REV-1 · up"]}, {topics: [id], evidence: ["Jira REV-10 · up"]}])
    assert.deepEqual(questions(board(reply(1, patch))), []);
  const b = board(reply(2, {evidence: ["Jira REV-10 · up"]}));
  assert.deepEqual(dailyQuestions(b, day)[0].topics, [peer]);
  b.model.enabled = false;
  assert.deepEqual(questions(b), []);
});

test("standalone platform requires a named topic and treats service evidence as case evidence only for that topic", () => {
  const b = board(reply(1, {question: "查 ＲＥＶ－１", evidence: ["build · timed out"]}),
    reply(2, {evidence: ["build · down"]}));
  b.unified = false;
  assert.deepEqual(questions(b), [1]);
  assert.deepEqual(dailyQuestions(b, day)[0].topics, [id]);
});

test("standalone Kuma checks the exact alert evidence even for a contextual follow-up", () => {
  const key = "KUMA-1";
  const b = board(reply(1, {topics: [key], evidence: ["Uptime Kuma KUMA-1 · 異常"]}),
    reply(2, {topics: [key], question: "KUMA-1 恢復了嗎？", evidence: ["Uptime Kuma KUMA-10 · 正常"]}),
    reply(3, {topics: [key], evidence: ["Grafana KUMA-1 · 正常"]}));
  b.unified = false;
  b.kuma = {};
  b.cases[key] = {id: key, alert: true, kuma_id: 9};
  assert.deepEqual(questions(b), [1]);
  b.cases[key].kuma_id = 0;
  assert.deepEqual(questions(b), []);
});

test("search combines literal terms across the original question and confirmed cases with independent paging", () => {
  const answers = Array.from({length: 12}, (_, i) => reply(i + 1, {question: i === 10 ? "API [x] 逾時" : "核對付款"}));
  assert.deepEqual(questionPage(answers, "", 1).rows.map(a => a.number), [11, 12]);
  const result = questionPage(answers, "ｒｅｖ－１０  api [x]", 1);
  assert.equal(result.index, 0);
  assert.deepEqual(result.rows.map(a => a.number), [11]);
  assert.equal(questionPage(answers, ".*", 0).count, 0);
  assert.equal(questionPage(answers, "待處理", 0).count, 0);
});

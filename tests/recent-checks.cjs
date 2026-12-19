const { test } = require("node:test");
const assert = require("node:assert/strict");
const { recentChecks, checkWarnings } = require("../apps/desktop/src/recentChecks.ts");

const id = "REV-1", peer = "CI-10", alert = "KUMA-1";
const own = "Jira REV-1 · 回報逾時", linked = "GitLab CI-10 · 執行中", down = "Uptime Kuma KUMA-1 · 異常";
function item(key, origin) {
  return {id: key, assignee: "demo", updated: 10, sessions: {}, title: "相同標題", service: "build",
    signal: {origin, owner: alert}};
}
function board(...messages) {
  return {unified: true, model: {enabled: true, reset_at: 0}, agent: {messages}, cases: {
    [id]: item(id, "Jira"), [peer]: item(peer, "GitLab"),
    [alert]: {...item(alert, "Uptime Kuma"), alert: true, kuma_id: 9},
  }};
}
const turn = (answer, extra = {}) => ({time: 20, question: "首次唯讀查證", answer, evidence: [own], ...extra});
const session = (...turns) => ({state: "done", turns});
const chat = (number, extra = {}) => ({number, time: 20, question: "目前如何？", text: "回答 " + number,
  topics: [id], evidence: [own], ...extra});
const answers = b => recentChecks(b, id).map(row => row.answer);

test("same-second turns fall between the correct replies and keep distinct stable keys", () => {
  const b = board(chat(1), chat(2, {sent: {time: 18, after_message: 0}}));
  const advice = {gap: "未確認影響", next: "核對範圍"};
  b.cases[id].sessions = {
    standard: session(turn("初查", {after_message: 1}), turn("重查", {after_message: 1})),
    personal: session(turn("個人查證", {time: 21, advice})),
  };
  const hits = recentChecks(b, id);
  assert.deepEqual(hits.map(row => row.answer), ["個人查證", "回答 2", "重查", "初查", "回答 1"]);
  assert.deepEqual(hits.map(row => row.kind), ["personal", "chat", "standard", "standard", "chat"]);
  assert.deepEqual(hits[0].advice, advice);
  assert.equal(new Set(hits.map(row => row.key)).size, hits.length);
  b.agent.messages.push(chat(3, {time: 22}));
  assert.deepEqual(recentChecks(b, id).slice(1), hits);
});

test("SOP, empty results, failed questions and controls never displace an earlier completed check", () => {
  const patches = [{retry: {scope: id}}, {sop: true}, {page: ["open", 0]}, {through: 0},
    {daily_start: 10}, {evidence: []}, {evidence: ["   "]}, {text: " "}, {question: " "}];
  const b = board(...patches.map((patch, i) => chat(i + 1, patch)));
  b.cases[id].sessions.standard = session(turn("完成", {time: 19}), turn("手冊", {sop: true}),
    turn("沒有依據", {evidence: []}), turn("空白依據", {evidence: [" "]}), turn(" "));
  assert.deepEqual(answers(b), ["完成"]);
});

test("chat checks expire at reset and disappear if a topic or original target is reassigned", () => {
  const b = board(chat(1), chat(2, {topics: [id, peer], evidence: [own, linked]}),
    chat(3, {sent: {time: 18, after_message: 1, cases: [id, peer]}}));
  b.cases[id].sessions.standard = session(turn("先前查證", {time: 19}));
  assert.deepEqual(answers(b), ["回答 3", "回答 2", "回答 1", "先前查證"]);
  b.model.reset_at = 1;
  assert.deepEqual(answers(b), ["回答 3", "回答 2", "先前查證"]);
  b.cases[peer].assignee = "other";
  assert.deepEqual(answers(b), ["先前查證"]);
  b.cases[id].assignee = "other";
  assert.deepEqual(answers(b), []);
  delete b.cases[id];
  assert.deepEqual(answers(b), []);
});

test("a mixed investigation can be previewed only while its entire original scope remains verifiable", () => {
  const b = board();
  b.cases[id].sessions.standard = session(turn("綜合判斷", {evidence: [own, linked, down]}));
  assert.deepEqual(recentChecks(b, id)[0].evidence, [own, linked, down]);
  b.cases[peer].signal.owner = peer;
  assert.deepEqual(answers(b), []);
  b.cases[peer].signal.owner = alert;
  b.cases[peer].assignee = "other";
  assert.deepEqual(answers(b), []);
  delete b.cases[peer];
  assert.deepEqual(answers(b), []);
});

test("a similar ID, a matching title and a linked alert cannot establish ticket evidence", () => {
  const b = board();
  b.cases[alert].sessions.standard = session(turn("告警的調查", {evidence: [down, own]}));
  for (const evidence of [[down], ["Jira REV-10 · REV-1"], ["GitLab REV-1 · 錯誤來源"],
    ["Jira REV-1 ·   "], ["說明 · " + own], [own, "Jira MISSING-1 · 舊資料"]]) {
    b.cases[id].sessions.standard = session(turn("無法核對", {evidence}));
    b.agent.messages = [chat(1, {evidence})];
    assert.deepEqual(answers(b), [], JSON.stringify(evidence));
  }
});

test("closed or unlisted tickets retain their own historical checks on the standalone platform", () => {
  const b = board(chat(1, {question: "查 ＲＥＶ－１", evidence: ["build · 逾時"]}),
    chat(2, {question: "查 REV-10", evidence: ["build · 逾時"]}));
  b.unified = false;
  const c = b.cases[id];
  delete c.signal;
  c.sessions.standard = session(turn("舊查證", {time: 10, evidence: ["原始服務紀錄"]}));
  for (const patch of [{closed: true}, {closed: false, unlisted: true}]) {
    Object.assign(c, patch);
    assert.deepEqual(answers(b), ["回答 1", "舊查證"]);
  }
});

test("standalone Kuma checks use the exact incident key even for follow-up questions without an ID", () => {
  const other = "Uptime Kuma KUMA-10 · 正常";
  const b = board(chat(1, {topics: [alert], evidence: [down]}),
    chat(2, {topics: [alert], question: "KUMA-1 正常嗎？", evidence: [other]}));
  b.unified = false;
  b.kuma = {interval: 30, monitors: {}};
  delete b.cases[alert].signal;
  b.cases[alert].sessions.standard = session(turn("告警調查", {time: 18, evidence: [down]}),
    turn("別筆紀錄", {time: 19, evidence: [other]}));
  assert.deepEqual(recentChecks(b, alert).map(row => row.answer), ["回答 1", "告警調查"]);
});

test("source gaps and later ticket changes are independent of alert samples and recovery", () => {
  const b = board(chat(1, {topics: [id, alert], evidence: [own, down]}));
  const [original] = recentChecks(b, id);
  const notices = (gap = false) => checkWarnings(b, id, original, gap).join(" ");
  b.cases[alert].updated = 25;
  b.cases[id].updated = original.time;
  assert.equal(notices(), "");
  b.cases[id].changed = true;
  b.cases[alert].closed = true;
  assert.match(notices(true), /來源待確認/);
  assert.match(notices(true), /工單已更新/);
  assert.match(notices(true), /KUMA-1.*解除/);
  b.cases[alert].updated = original.time;
  b.cases[alert].closed_after_message = 0;
  assert.doesNotMatch(notices(), /解除/);
  b.cases[alert].closed_after_message = 1;
  assert.match(notices(), /KUMA-1.*解除/);
  b.cases[id].unlisted = true;
  assert.match(notices(), /待核對/);
  assert.deepEqual(original.evidence, [own, down]);
});

test("a running or interrupted follow-up preserves the previous evidence and indicates its status", () => {
  const b = board();
  const s = b.cases[id].sessions.standard = session(turn("已查證"));
  const notices = () => {
    const [check] = recentChecks(b, id);
    assert.equal(check.answer, "已查證");
    return checkWarnings(b, id, check, false).join(" ");
  };
  Object.assign(s, {state: "running", started: 21});
  assert.match(notices(), /進行中/);
  s.state = "interrupted";
  assert.match(notices(), /未完成/);
  s.started = 19;
  assert.equal(notices(), "");
});

// Synthetic timeline checks using the same scoped rows as the desktop.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { checkedTopics, caseTimeline } = require("../apps/desktop/src/laterUpdates.ts");
const laterUpdates = (b, rows) => caseTimeline(b, rows).updates;

const id = "LAB-1", peer = "LAB-10", alert = "KUMA-1";
const jira = { id, updated: 90, assignee: "demo", signal: {origin: "Jira"} };
const down = { id: alert, alert: true, updated: 90, signal: {origin: "Uptime Kuma"} };
const info = {question: "查ＬＡＢ－１", topics: [id], time: 100, number: 3, evidence: ["Jira LAB-1 · v1"]};
const board = (cases = {}, unified = true) => ({
  model: {enabled: true}, unified,
  cases: { [id]: jira, [peer]: {...jira, id: peer}, [alert]: down, ...cases },
});
function chat(b, change = {}) {
  const m = {...info, ...change};
  return {id: "agent-" + m.number, order: m.number * 2, time: m.time, checked: checkedTopics(b, m)};
}
function turn(line, time, order, item = jira, extra = {}) {
  return { id: line, time, order, item, turn: { evidence: ["evidence"], time, ...extra } };
}

test("multiple cases use only exact evidence keys and visible topics", () => {
  const b = board({ [id]: {...jira, updated: 120}, [alert]: {...down, updated: 105} });
  const m = { topics: [id, alert], evidence: ["Jira LAB-1 · v1", "Uptime Kuma KUMA-1 · up"] };
  assert.deepEqual(laterUpdates(b, [chat(b, m)]).get("agent-3"), [{id, at:120, kind:"updated"}]);
  for (const line of ["Jira LAB-10 · LAB-1", "Jira LAB-1 ·   ", "other · Jira LAB-1 · v1"]) {
    assert.deepEqual(checkedTopics(b, {...info, evidence:[line]}), []);
  }
  b.cases[id].assignee = "other";
  assert.deepEqual(checkedTopics(b, {...info, ...m}), []);
  assert.equal(laterUpdates(b, [turn("old", 100, 1)]).size, 0);
});

test("only a confirmed later closure counts, including same-second chat ordering", () => {
  const b = board({[alert]: {...down, closed:true, updated:100, closed_after_message:3}});
  const m = {topics:[alert], evidence:["Uptime Kuma KUMA-1 · down"]};
  const rows = [turn("original", 90, 1, down), chat(b, m), chat(b, {...m, number:4})];
  const changes = laterUpdates(b, rows);
  assert.deepEqual([...changes.keys()], ["original", "agent-3"]);
  assert.deepEqual(changes.get("agent-3"), [{id:alert, at:100, kind:"recovery"}]);
  assert.equal(laterUpdates(board({[alert]: {...down, updated:150}}), [rows[0]]).size, 0);
});

test("later checks navigate to the exact newest evidence, ignoring SOPs and empty rows", () => {
  const b = board();
  const rows = [chat(b), turn("check-1", 110, 7), turn("check-2", 110, 7),
    turn("manual", 120, 7, jira, {sop:true}), turn("empty", 130, 7, jira, {evidence:[" "]})];
  const changes = laterUpdates(b, rows);
  assert.deepEqual([...changes.keys()], ["agent-3", "check-1"]);
  assert.equal(caseTimeline(b, rows).latest.get(id).line, "check-2");
  for (const list of changes.values()) {
    assert.deepEqual(list, [{id, at:110, kind:"proof", line:"check-2"}]);
  }
  b.model.enabled = false;
  assert.equal(laterUpdates(b, rows).size, 0);
});

test("known ordering breaks ties in both directions, legacy same-second ties stay silent", () => {
  const b = board();
  for (const order of [undefined, 5, 7]) {
    const check = turn("standard", 100, order);
    const rows = order === 7 ? [chat(b), check] : [check, chat(b)];
    const changes = laterUpdates(b, rows);
    if (order === undefined) assert.equal(changes.size, 0);
    else assert.deepEqual(changes.get(rows[0].id), [{id, at:100, kind:"proof", line:rows[1].id}]);
  }
  assert.equal(laterUpdates(b, [chat(b), chat(b, {number:4})]).get("agent-3")[0].line, "agent-4");
});

test("own comments, read receipts, ordinary pages and stale drafts cannot create a check", () => {
  const b = board({[id]: {...jira, source_version:"v2", reply_base:"v1", update:{at:130, events:["Edited"]}}});
  const rows = [chat(b)];
  for (const extra of [{page:["open",0]}, {through:1}, {sop:true}, {daily_start:1},
      {evidence:[]}, {question:""}, {topics:[]}]) {
    rows.push(chat(b, {time:110, number:4, ...extra}));
  }
  assert.equal(laterUpdates(b, rows).size, 0);
  delete b.cases[id].update;
  assert.equal(laterUpdates(b, rows).size, 0);
});

test("an unlisted ticket has unknown status, a later confirmed closure is distinct", () => {
  const b = board({[id]: {...jira, updated:110, unlisted:true}});
  assert.deepEqual(laterUpdates(b,[chat(b)]).get("agent-3"), [{id, at:110, kind:"unlisted"}]);
  b.cases[id] = {...jira, updated:110, closed:true};
  assert.deepEqual(laterUpdates(b,[chat(b)]).get("agent-3"), [{id, at:110, kind:"closed"}]);
});

test("standalone assistant must have an explicit matching case, independent of recall", () => {
  const b = board({}, false);
  const m = {...info, evidence:["Harbor · 403"], topics:[id, peer]};
  assert.deepEqual(checkedTopics(b, m), [id]);
  assert.deepEqual(checkedTopics(b, {...m, question:"目前呢？"}), []);
  assert.deepEqual(checkedTopics(b, {...m, question:"比較 lab-10、LAB-1"}), [id, peer]);
});


test("a polling delay can put the changed revision before the previous check on the source clock", () => {
  const b = board({[id]: {...jira, changed:true}});
  const check = turn("last",100,1);
  assert.deepEqual(laterUpdates(b,[check]).get("last"), [{id, at:90, kind:"updated"}]);
  const {checkWarnings} = require("../apps/desktop/src/recentChecks.ts");
  b.cases[id].sessions = {};
  assert.deepEqual(checkWarnings(b,id,{topics:[id],time:100},false),["工單已更新"]);
});

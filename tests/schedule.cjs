const assert = require("node:assert/strict");
const {test} = require("node:test");
const {scheduleRows} = require("../apps/desktop/src/schedule.ts");

const ticket = (id, fields = {}) => ({id, assignee: "demo", observation: {since: 0}, ...fields});
const reminder = until => ({kind: "start", until});
const reply = next => ({contact: {next}, prompt: {kind: "follow_up", until: next}});
const tracking = (next, until = 600) => ({interval: 60, next, until});
function board(cases, follows = {}) {
  return {cases: Object.fromEntries(cases.map(c => [c.id, c])), model: {enabled: true, follows}};
}

test("chronological order keeps both actions on one ticket and resolves ties by role then ID", () => {
  const b = board([
    ticket("Z", {prompt: reminder(180)}), ticket("C", reply(180)), ticket("B"),
    ticket("A"), ticket("Y", reply(140)),
  ], {Z: tracking(180), B: tracking(220), A: tracking(180)});
  const expected = [
    {id: "Y", kind: "follow_up", role: "human", at: 140},
    {id: "C", kind: "follow_up", role: "human", at: 180},
    {id: "Z", kind: "reminder", role: "human", at: 180},
    {id: "A", kind: "compare", role: "assistant", at: 180},
    {id: "Z", kind: "compare", role: "assistant", at: 180},
    {id: "B", kind: "compare", role: "assistant", at: 220},
  ];
  const before = structuredClone(b);
  assert.deepEqual(scheduleRows(b, 100), expected);
  assert.deepEqual(b, before);
  assert.deepEqual(scheduleRows(board(Object.values(b.cases).reverse(), b.model.follows), 100), expected);
});

test("an external reply due now remains actionable while zero on a reminder clears it", () => {
  const b = board([
    ticket("DUE", reply(0)), ticket("CLEARED", {prompt: reminder(0)}),
    ticket("CANCEL", {...reply(240), contact: {next: null}}),
    ticket("STALE", {...reply(240), contact: {next: 300}}),
    ticket("MISSING", {contact: {next: 240}}), ticket("WAIT", reply(300)),
  ], {DUE: tracking(125), WAIT: tracking(175)});
  assert.deepEqual(scheduleRows(b, 100), [
    {id: "DUE", kind: "follow_up", role: "human", at: 0},
    {id: "WAIT", kind: "follow_up", role: "human", at: 300},
  ]);
});

test("tracking ends at an exclusive deadline and never announces a check after it", () => {
  const b = board([ticket("A"), ticket("B"), ticket("C")],
    {A: tracking(240, 240), B: tracking(300, 240), C: tracking(220, 240)});
  assert.deepEqual(scheduleRows(b, 230), [
    {id: "C", kind: "compare", role: "assistant", at: 220},
    {id: "A", kind: "end", role: "assistant", at: 240},
    {id: "B", kind: "end", role: "assistant", at: 240},
  ]);
  assert.deepEqual(scheduleRows(b, 240), []);
  assert.deepEqual(scheduleRows(b, 241), []);
});

test("a source gap does not cancel a scheduled attempt or an operator follow-up", () => {
  const b = board([ticket("R", reply(420)), ticket("T")], {T: {...tracking(300), last: "unavailable"}});
  b.unknown = true;
  b.jira_error = "offline";
  assert.deepEqual(scheduleRows(b, 240), [
    {id: "T", kind: "compare", role: "assistant", at: 300},
    {id: "R", kind: "follow_up", role: "human", at: 420},
  ]);
});

test("invalid or retired tracking and observed alerts do not create extra work", () => {
  const b = board([
    ticket("WATCH", {assignee: "", alert: true, observation: {since: 50}, prompt: reminder(140)}),
    ticket("INVALID"), ticket("UNLISTED", {unlisted: true, prompt: {kind: "check", until: 180}}),
    ticket("ALERT", {assignee: "", alert: true, prompt: {kind: "alert", until: 220}}),
  ], {INVALID: {...tracking(150), interval: 0}, MISSING: tracking(190), UNLISTED: tracking(200)});
  assert.deepEqual(scheduleRows(b, 100), [
    {id: "UNLISTED", kind: "reminder", role: "human", at: 180},
    {id: "ALERT", kind: "reminder", role: "human", at: 220},
  ]);
});

test("reassignment, closure and disabling the workspace hide both actions immediately", () => {
  const b = board([ticket("T", {prompt: reminder(120)})], {T: tracking(250)});
  assert.equal(scheduleRows(b, 100).length, 2);
  b.cases.T.assignee = "other";
  assert.deepEqual(scheduleRows(b, 100), []);
  b.cases.T.assignee = "demo";
  b.cases.T.closed = true;
  assert.deepEqual(scheduleRows(b, 100), []);
  b.cases.T.closed = false;
  b.model.enabled = false;
  assert.deepEqual(scheduleRows(b, 100), []);
});

test("reload, edits and cancellation use current deadlines, never old receipts or expiry reports", () => {
  const b = board([ticket("T", {prompt: reminder(250)})], {T: tracking(300)});
  b.agent = {messages: [{reminder_at: 170, topics: ["T"]}]};
  b.cases.T.follow_result = {schedule: tracking(160)};
  const loaded = JSON.parse(JSON.stringify(b));
  assert.deepEqual(scheduleRows(loaded, 100).map(r => r.at), [250, 300]);
  loaded.cases.T.prompt.until = 380;
  loaded.model.follows.T.next = 360;
  assert.deepEqual(scheduleRows(loaded, 100).map(r => r.at), [360, 380]);
  delete loaded.model.follows.T;
  delete loaded.cases.T.prompt;
  assert.deepEqual(scheduleRows(loaded, 100), []);
});

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {taskOrder, unreadGroups} = require("../apps/desktop/src/workPriority.ts");

function ticket(id, extra = {}) {
  return {id, assignee: "demo", severity: 1, opened: 100, prompt: {kind: "start", until: 0},
    observation: {since: 0}, update: {seq: 2, events: ["Assigned"]}, ...extra};
}
function group(...items) {
  return unreadGroups({unified: true, cases: Object.fromEntries(items.map(c => [c.id, c]))});
}

test("the explanation compares the two leading tasks, even within the same incident", () => {
  const owner = ticket("A", {severity: 2, opened: 90});
  const retry = ticket("B", {signal: {owner: "A"}, severity: 2, prompt: {kind: "retry", until: 0}});
  const recent = ticket("C", {update: {seq: 10, events: ["Assigned"]}});
  const {newest, groups, first} = group(recent, owner, retry);
  assert.equal(newest, 10);
  assert.equal(first.item, retry);
  assert.equal(first.owner, owner.id);
  assert.equal(first.reason, "同級優先重查");
  assert.deepEqual(groups.map(g => g.items.map(c => c.id)), [["B", "A"], ["C"]]);
  assert.equal(group({...owner, severity: 1}, retry, recent).first.reason, "嚴重度較高");
  assert.equal(group(owner, {...retry, prompt: owner.prompt}, recent).first.reason, "同順位較早開單");
});

test("a second incident can outrank a sibling and determine the tie breaker", () => {
  const first = ticket("A", {severity: 3});
  const sibling = ticket("B", {signal: {owner: "A"}});
  const other = ticket("C", {severity: 3});
  for (const input of [[other, sibling, first], [sibling, first, other]]) {
    const hint = group(...input).first;
    assert.equal(hint.item, first);
    assert.equal(hint.reason, "同順位依單號");
  }
  assert.equal(group(first, sibling, {...other, opened: 120}).first.reason, "同順位較早開單");
});

test("history, a running investigation without a prompt, observation and deferrals are not an invitation to act", () => {
  const waiting = [
    ticket("A", {closed: true}),
    ticket("B", {prompt: {kind: "follow_up", until: 300}, update: {seq: 6, events: ["FollowupDue"]}}),
    ticket("C", {observation: {since: 20}, alert: true}),
    ticket("D", {prompt: undefined, sessions: {standard: {state: "running"}}}),
    ticket("E", {prompt: {kind: "retry", until: 200}, update: {seq: 5, events: [], reminder_due_at: 100}}),
    ticket("F", {update: undefined}), ticket("H", {assignee: "other", update: {seq: 14}}),
  ];
  const brief = group(...waiting);
  assert.equal(brief.first, undefined);
  assert.equal(brief.newest, 6);
  assert.equal(brief.groups.length, 5);
  const due = ticket("G", {prompt: {kind: "follow_up", until: 0}});
  assert.deepEqual(group(...waiting, due).first, {item: due, owner: "G", reason: "唯一待處理的未讀案件"});
  assert.equal(group().first, undefined);
});

test("the return origin follows visibility and grouping, never an inaccessible owner", () => {
  const hidden = ticket("H", {assignee: "other"});
  const member = ticket("M", {signal: {owner: "H"}});
  assert.equal(group(hidden, member).first.owner, "M");
  assert.equal(group(member).first.owner, "M");
  const readOwner = ticket("H", {update: undefined});
  assert.equal(group(readOwner, member).first.owner, "H");
  assert.equal(unreadGroups({unified: false, cases: {M: member, H: readOwner}}).first.owner, "M");
});

test("full task ordering still uses deadline before severity and leaves observation last", () => {
  const alert = ticket("A", {alert: true, assignee: "", prompt: {kind: "alert", until: 0},
    sessions: {standard: {state: "running"}}});
  const due = ticket("B", {prompt: {kind: "follow_up", until: 300}});
  const later = ticket("C", {severity: 3, prompt: {kind: "retry", until: 400}});
  const observing = ticket("D", {severity: 3, observation: {since: 200}});
  assert.deepEqual([later, observing, due, alert].sort(taskOrder), [alert, due, later, observing]);
  assert.equal(group(later, observing, due, alert).first.item, alert);
});

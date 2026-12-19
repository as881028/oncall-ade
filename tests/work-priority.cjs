const assert = require("node:assert/strict");
const {test} = require("node:test");
const {firstAction, matchingGroups, selectedUnread, taskOrder, unreadAtVisit, unreadGroups} = require("../apps/desktop/src/workPriority.ts");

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

test("next action respects the full incident filter before pagination", () => {
  const urgent = Array.from({length: 8}, (_, i) => ticket("A" + i, {severity: 3}));
  const owner = ticket("B", {severity: 2});
  const due = ticket("C", {signal: {owner: "B"}, update: {seq: 12, reminder_due_at: 100}});
  const brief = group(...urgent, owner, due);
  assert.equal(firstAction(matchingGroups(brief.groups, false)).item, urgent[0]);
  const selected = matchingGroups(brief.groups, true);
  assert.deepEqual(selected.map(g => g.key), ["B"]);
  assert.equal(firstAction(selected).item, owner);
  const afterOwner = group(...urgent, {...owner, update: undefined}, due);
  const next = firstAction(matchingGroups(afterOwner.groups, true));
  assert.equal(next.item, due);
  assert.equal(next.owner, owner.id);
  assert.equal(next.item.update.seq, 12);
  const afterDue = group(...urgent, owner, {...due, update: undefined});
  assert.equal(firstAction(matchingGroups(afterDue.groups, true)), undefined);
  assert.equal(afterDue.rows.length, 9);
});

test("replacing or deferring a candidate changes the next action without widening scope", () => {
  const unrelated = ticket("A", {severity: 3});
  const due = ticket("B", {update: {seq: 12, reminder_due_at: 100}});
  const next = candidate => firstAction(matchingGroups(group(unrelated, candidate).groups, true));
  assert.equal(next(due).item.update.seq, 12);
  assert.equal(next({...due, update: {...due.update, seq: 13}}).item.update.seq, 13);
  for (const change of [
    {closed: true}, {assignee: "other"}, {observation: {since: 200}}, {prompt: undefined},
    {prompt: {kind: "start", until: 500}}, {update: {seq: 15, events: ["FollowupDue"]}},
  ]) assert.equal(next({...due, ...change}), undefined);
});

test("a priority visit pins one ticket, its incident and the update actually shown", () => {
  const a = ticket("A"), b = ticket("B", {signal:{owner:"A"}, update:{seq:12,events:["Edited"]}});
  const view = (version, id="B") => selectedUnread(group(a,b).groups, id, version);
  const original = view().version;
  assert.deepEqual(original, {id:"B", owner:"A", seq:12});
  assert.equal(view(original).changed, false);
  a.update = {seq:13, events:["Escalated"]};
  assert.equal(view(original).changed, false);
  assert.equal(view({...original, id:"A"}).changed, true);
  b.signal.owner = "B";
  const moved = view(original);
  assert.equal(moved.changed, true);
  assert.equal(view(moved.version).changed, false);
  b.update = undefined;
  assert.equal(view(moved.version), undefined);
  b.update = {seq:14, reminder_due_at:400, events:[]};
  assert.equal(view().changed, true);
  assert.equal(view(moved.version).changed, true);
  const refreshed = view().version;
  assert.equal(view(refreshed).changed, false);
  b.assignee = "other";
  assert.equal(view(refreshed), undefined);
  assert.deepEqual(original, {id:"B", owner:"A", seq:12});
});

test("review the selected member only, preserving the filter and expanded list through repeated updates", () => {
  const visit = {id: "B", owner: "A", seq: 2, dueOnly: true, limit: 18};
  const owner = ticket("A", {update: {seq: 9, reminder_due_at: 500}});
  const member = ticket("B", {signal: {owner: "A"}});
  const view = (origin, item) => unreadAtVisit(group(owner, item).groups, origin);
  assert.equal(view(visit, member).refresh, undefined);
  const version = seq => ({...member, update: {seq, at: 510, events: ["Edited"]}});
  const first = view(visit, version(10));
  assert.deepEqual(first.refresh, {...visit, seq: 10, refreshed: true});
  assert.equal(visit.seq, 2);
  assert.equal(view(first.refresh, version(10)).refresh, undefined);
  const again = view(first.refresh, version(11));
  assert.deepEqual(again.refresh, {...first.refresh, seq: 11});
  assert.equal(again.item.id, "B");
  assert.equal(view(again.refresh, {...member, update: undefined}), undefined);
  assert.equal(view(again.refresh, {...member, assignee: "other"}), undefined);
});

test("relinking the same unread version requires another look under the visible owner", () => {
  const visit = {id: "B", owner: "A", seq: 2, dueOnly: false, limit: 6, refreshed: true};
  const item = ticket("B", {signal: {owner: "C"}});
  const visible = group(ticket("C", {update: undefined}), item);
  const moved = unreadAtVisit(visible.groups, visit);
  assert.deepEqual(moved.refresh, {...visit, owner: "C"});
  assert.equal(unreadAtVisit(visible.groups, moved.refresh).refresh, undefined);
  const hidden = group(ticket("C", {assignee: "other"}), item);
  assert.deepEqual(unreadAtVisit(hidden.groups, moved.refresh).refresh, {...visit, owner: "B"});
});

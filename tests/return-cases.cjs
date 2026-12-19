const assert = require("node:assert/strict");
const {test} = require("node:test");
const {returnCases, returnSummary} = require("../apps/desktop/src/returnCases.ts");

const draft = (id, fields = {}) => ({
  id, title: "更新狀態", assignee: "demo", opened: 3, updated: 11, severity: 2,
  review: {at: 16, revision: 3, reason: "", draft: "待核對原文", note: "覆核說明"},
  prompt: {kind: "draft", revision: 3, severity: 2, updated: 11, until: 0},
  observation: {since: 0}, sessions: {}, ...fields,
});
const board = (...cases) => ({model: {enabled: true}, cases: Object.fromEntries(cases.map(c => [c.id, c]))});
const ids = entries => entries.map(row => row.id);

test("the full current board counts each draft once, independent of unread state and pagination", () => {
  const rows = Array.from({length: 16}, (_, i) => draft("T-" + (100 + i), {opened: 22 - i}));
  const b = board(...rows, draft("URGENT", {severity: 3, prompt: {...draft().prompt, severity: 3}}),
    draft("CHECK", {reply_base: "before", update: {seq: 12}}));
  const original = structuredClone(b);
  const current = returnCases(b);
  assert.deepEqual(ids(current.ready), ["URGENT", ...ids(rows).reverse()]);
  assert.deepEqual(ids(current.check), ["CHECK"]);
  assert.equal(returnSummary(current), "可轉回 17 件 · 確認是否已回覆 1 件");
  assert.doesNotMatch(JSON.stringify(current), /待核對原文|覆核說明|before/);
  assert.deepEqual(b, original);
});

test("a public comment moves a draft to confirmation, a recorded reply removes it even when due", () => {
  const b = board(draft("A"));
  const c = b.cases.A;
  assert.equal(returnSummary(returnCases(b)), "可轉回 1 件");
  c.reply_base = "earlier";
  assert.equal(returnSummary(returnCases(b)), "確認是否已回覆 1 件");
  for (const next of [110, 0]) {
    c.contact = {at: 23, next};
    assert.equal(returnSummary(returnCases(b)), "");
  }
  c.prompt.kind = "follow_up";
  assert.deepEqual(returnCases(b).check, []);
});

test("snoozed work stays in the list in deadline order until the host reactivates it", () => {
  const b = board(draft("L"), draft("M", {reply_base: "earlier"}));
  b.cases.L.prompt.until = 80;
  b.cases.M.prompt.until = 60;
  assert.equal(returnSummary(returnCases(b, 61)), "");
  const later = returnCases(b, 61).later;
  assert.deepEqual(ids(later), ["M", "L"]);
  assert.equal(later[0].own, true);
  b.cases.M.prompt.until = 0;
  assert.deepEqual(ids(returnCases(b, 61).check), ["M"]);
  assert.deepEqual(ids(returnCases(b, 61).later), ["L"]);
});

test("visibility, draft and host approval must all be current", () => {
  const {review, prompt} = draft();
  for (const fields of [
    {assignee: "other"}, {closed: true}, {alert: true}, {unlisted: true}, {changed: true},
    {observation: {since: 5}}, {prompt: undefined}, {review: undefined}, {updated: 12},
    {review: {...review, draft: "  "}}, {review: {...review, at: 0}}, {review: {...review, reason: "受阻"}},
    {review: {...review, revision: 4}}, {prompt: {...prompt, kind: "review"}},
    {sessions: {standard: {state: "running"}}}, {prompt: {...prompt, kind: "retry"}},
  ]) {
    const b = board(draft("A", fields), draft("B", {...fields, reply_base: "earlier"}));
    assert.deepEqual(returnCases(b), {gap: false, ready: [], check: [], later: []}, JSON.stringify(fields));
  }
  const b = board(draft("A"));
  b.model.enabled = false;
  assert.equal(returnSummary(returnCases(b)), "");
});

test("a source gap withdraws all offers, including deferred and own-comment entries", () => {
  const b = board(draft("A"), draft("B", {reply_base: "earlier"}), draft("C"));
  b.cases.C.prompt.until = 400;
  for (const failure of [{unknown: true}, {jira_error: "429"}, {monitor_error: "offline"},
      {kuma: {interval: 10}, sample: 0}, {kuma: {interval: 10}, sample: 74}])
    assert.deepEqual(returnCases({...b, ...failure}, 100), {gap: true, ready: [], check: [], later: []});
  const live = returnCases({...b, kuma: {interval: 10}, sample: 75}, 100);
  assert.equal(live.ready.length + live.check.length + live.later.length, 3);
});

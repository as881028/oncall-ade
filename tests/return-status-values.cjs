const assert = require("node:assert/strict");
const {test} = require("node:test");
const {returnStatus, statusQueries} = require("../apps/desktop/src/returnStatus.ts");
const {returnCases} = require("../apps/desktop/src/returnCases.ts");
const {currentReviewNotes, editReviewNote} = require("../apps/desktop/src/reviewNotes.ts");

function ticket() {
  return {
    id:"OPS-1", title:"服務狀態", assignee:"demo", updated:15, severity:2,
    sessions:{}, observation:{since:0},
    prompt:{kind:"draft", until:0, updated:15, revision:9, severity:2},
    review:{revision:9, at:22, reason:"", note:"未公開備註", draft:"覆核後草稿"},
  };
}
const board = c => ({model:{enabled:true, reset_at:0}, cases:{[c.id]:c}});

function pending(id) {
  const c = ticket();
  c.id = id;
  c.opened = 1;
  c.prompt.kind = "review";
  c.review = {revision:9, at:0, reason:"", note:"", draft:""};
  return c;
}

test("unfinished reviews belong to each ticket even when they move to a shared alert", () => {
  const a = pending("A"), other = pending("B"), b = board(a);
  b.cases.B = other;
  const before = structuredClone(b);
  let notes = editReviewNote(new Map(), a, "A pending");
  notes = editReviewNote(notes, other, "B pending");
  assert.deepEqual(b, before);
  b.unified = true;
  a.signal = other.signal = {owner:"C"};
  b.cases.C = {id:"C", closed:true, alert:true};
  a.prompt.until = 120;
  assert.equal(currentReviewNotes(b, notes, 100), notes);
  const edited = editReviewNote(notes, a, "A edited");
  assert.equal(edited.get("A").text, "A edited");
  assert.equal(notes.get("A").text, "A pending");
  const cleared = editReviewNote(edited, other, "");
  assert.deepEqual([...cleared.keys()], ["A"]);
  assert.equal(cleared.get("A").text, "A edited");
});

test("a stale or invisible review is discarded without affecting its sibling or reappearing", () => {
  const c = pending("A"), other = pending("B"), b = board(c);
  b.cases.B = other;
  const notes = editReviewNote(editReviewNote(new Map(), c, "private"), other, "keep");
  for (const change of [
    {closed:true}, {alert:true}, {assignee:"other"}, {unlisted:true}, {changed:true}, {opened:2},
    {id:"X"}, {review:undefined}, {review:{...c.review,at:20}}, {review:{...c.review,reason:"blocked"}},
    {prompt:undefined}, {prompt:{...c.prompt,revision:10}}, {prompt:{...c.prompt,kind:"draft"}},
    {prompt:{...c.prompt,revision:10}, review:{...c.review,revision:10}},
    {updated:17}, {severity:3}, {contact:{at:18,next:25}}, {sessions:{standard:{state:"running"}}},
    {source_check:"retry"}, {source_check:"tracked"}, {source_check:"running"},
  ]) {
    const changed = {...b,cases:{A:{...c,...change},B:other}};
    const kept = currentReviewNotes(changed, notes, 100);
    assert.deepEqual([...kept.keys()], ["B"], JSON.stringify(change));
    assert.equal(currentReviewNotes(b, kept, 101).has("A"), false);
  }
  assert.deepEqual([...currentReviewNotes({...b,cases:{B:other}}, notes, 100).keys()], ["B"]);
  for (const change of [{unknown:true},{jira_error:"offline"},{model:{enabled:false}},{kuma:{interval:10},sample:65}])
    assert.equal(currentReviewNotes({...b,...change}, notes, 100).size, 0);
});

test("single-ticket status matches the list, including own comments and deferred approval", () => {
  const c = ticket(), b = board(c);
  for (const own of [false, true]) {
    if (own) c.reply_base = "private-revision";
    for (const until of [0, 110, 98]) {
      c.prompt.until = until;
      const snapshot = structuredClone(b);
      const status = returnStatus(b, c, 100);
      assert.equal(status.state, until ? "later" : own ? "check" : "ready");
      assert.equal(status.until, until);
      assert.equal(returnCases(b, 100)[status.state][0].id, c.id);
      if (own) assert.match(status.reason, /公開留言/);
      assert.doesNotMatch(JSON.stringify(status), /未公開備註|覆核後草稿|private-revision/);
      assert.deepEqual(snapshot, b);
    }
  }
});

test("no draft is offered after an update, stale approval, assignment change or closure", () => {
  for (const fields of [
    {changed:true}, {severity:3}, {updated:16}, {unlisted:true}, {observation:{since:80}},
    {review:undefined}, {review:{...ticket().review,revision:10}}, {review:{...ticket().review,draft:" "}},
    {prompt:undefined}, {sessions:{standard:{state:"running"}}}, {closed:true},
  ]) {
    const c = {...ticket(), ...fields};
    assert.ok(["blocked", "unlisted", "running", "closed"].includes(returnStatus(board(c), c).state));
  }
  const hidden = {...ticket(), assignee:"other"};
  assert.equal(returnStatus(board(hidden), hidden), undefined);
  const alert = {...ticket(), alert:true};
  assert.equal(returnStatus(board(alert), alert), undefined);
});

test("recovery needs a current review prompt regardless of historical answers or alert evidence", () => {
  const c = ticket(), b = board(c);
  c.signal = {owner:"ALERT-1"};
  b.cases["ALERT-1"] = {alert:true, closed:true};
  c.sessions.standard = {state:"done", turns:[{answer:"可轉回給報單人"}]};
  c.review = {...c.review, reason:"關聯告警仍在持續。", draft:"", at:0};
  const p = c.prompt;
  delete c.prompt;
  assert.equal(returnStatus(b, c).state, "blocked");
  assert.equal(returnStatus(b, c).reason, c.review.reason);
  c.review.reason = "";
  for (const kind of ["start", "retry", "review"]) {
    c.prompt = {...p, kind, until:680};
    const s = returnStatus(b, c);
    assert.equal(s.state, kind);
    assert.equal(s.until, 680);
  }
  c.review.revision++;
  assert.equal(returnStatus(b, c).state, "blocked");
});

test("a failed or late source withdraws approval but preserves an existing follow-up", () => {
  for (const failure of [{unknown:true}, {jira_error:"internal"}, {monitor_error:"internal"},
      {kuma:{interval:10},sample:74}]) {
    const c = ticket(), b = {...board(c), ...failure};
    assert.equal(returnStatus(b, c, 100).state, "gap");
    assert.doesNotMatch(returnStatus(b, c, 100).reason, /internal/);
    c.prompt.kind = "follow_up";
    for (const next of [130, 0]) {
      c.contact = {at:30, next};
      c.prompt.until = next;
      const status = returnStatus(b, c, 100);
      assert.equal(status.state, next ? "waiting" : "due");
      assert.equal(status.until, next);
      assert.match(status.reason, /來源待確認/);
    }
  }
});

test("only the latest visible query per ticket is live, even after reset or reassignment", () => {
  const c = ticket(), b = board(c);
  b.cases.B = {...c, id:"B"};
  b.cases.A = {alert:true, id:"A"};
  b.agent = {messages:[[c.id], ["B"], [c.id], ["B", c.id], ["A"], ["missing"], []]
    .map((topics, i) => ({topics, number:i+1, return_status:true}))};
  b.agent.messages.push({topics:["B"],number:8});
  assert.deepEqual([...statusQueries(b).latest], [[c.id, 3], ["B", 2]]);
  assert.deepEqual([...statusQueries(b).visible.keys()], [1, 2, 3]);
  c.assignee = "other";
  assert.deepEqual([...statusQueries(b).visible.keys()], [2]);
  b.model.reset_at = 2;
  assert.equal(statusQueries(b).latest.size, 0);
  b.model.reset_at = 0;
  b.model.enabled = false;
  assert.equal(statusQueries(b).latest.size, 0);
  assert.equal(returnStatus(b, b.cases.B), undefined);
});

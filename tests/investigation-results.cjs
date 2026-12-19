const assert = require("node:assert/strict");
const {test} = require("node:test");
const {investigations} = require("../apps/desktop/src/caseStatus.ts");
const {initialView, updateView, investigationResults, clearResults, receiveWorkspace} = require("../apps/desktop/src/investigationResults.ts");

const turn = () => ({question:"重新查證", answer:"不重複答案", time:100, evidence:["不重複依據"]});
const ticket = (id, owner = id) => ({
  id, opened:1, updated:50, severity:2, title:"正在查看 " + id, assignee:"demo",
  signal:{owner,origin:"Jira"}, review:{at:0, revision:1, reason:"", draft:"不複製草稿"},
  sessions:{}, observation:{since:0},
});
const pending = generation => ({
  started:100, generation, state:"running", turns:[turn()], question:"重新查證",
});
function setup() {
  const a = ticket("A"), t = ticket("T","A"), x = ticket("X");
  a.alert = true;
  a.sessions.standard = pending(1);
  x.sessions.standard = pending(2);
  const b = {unified:true, model:{enabled:true, reset_at:0}, agent:{messages:[]}, cases:{A:a,T:t,X:x}};
  const start = initialView(b);
  b.agent.messages.push({number:3, investigations:true});
  const view = updateView(b,start,investigations(b),true);
  return {b, start, view, a, t, x};
}
const results = (b,view) => investigationResults(b,view,101);
const ids = (b,view) => results(b,view).map(r => r.rows.map(c => c.id));
function finish(c) {
  c.sessions.standard.state = "done";
  c.sessions.standard.turns.push(turn());
}

test("a terminal result belongs to the one new turn, even at the same second as an old answer", () => {
  const {b,view,x} = setup();
  assert.deepEqual(results(b,view), []);
  assert.doesNotMatch(JSON.stringify(view), /不重複|不複製|正在查看|重新查證/);
  const s = x.sessions.standard;
  s.state = "done";
  const label = () => results(b,view)[0].outcome;
  assert.equal(label(),"尚無本輪查證依據");
  for (const update of [{sop:true}, {time:99}, {question:"其他提問"}, {evidence:[" "] }]) {
    s.turns.push({...turn(), ...update});
    assert.equal(label(),"尚無本輪查證依據");
    s.turns.pop();
  }
  finish(x);
  x.prompt = {kind:"review",severity:2,revision:1,updated:50,until:0};
  const copy = structuredClone(b);
  assert.equal(label(),"查證完成");
  assert.equal(results(b,view)[0].rows[0].stage,"待人工覆核");
  assert.doesNotMatch(JSON.stringify(results(b,view)), /不重複|不複製/);
  assert.deepEqual(b,copy);
  b.jira_error = "來源異常";
  assert.equal(label(),"查證資料待核對");
  assert.equal(results(b,view)[0].rows[0].stage,"來源待確認");
  b.jira_error = "";
  x.changed = true;
  assert.equal(label(),"查證資料待核對");
  x.changed = false;
  s.turns.push(turn());
  assert.equal(label(),"尚無本輪查證依據");
});

test("a shared investigation can end while an independent case still runs, and each task stays separate", () => {
  const {b,view,a,t,x} = setup();
  for (const [state,label] of [["blocked","查證受阻"],["interrupted","查證中斷"],["cancelled","已取消"]]) {
    a.sessions.standard.state = state;
    assert.deepEqual(ids(b,view), [["A","T"]]);
    assert.equal(results(b,view)[0].outcome,label);
    assert.deepEqual(investigations(b).map(r => r.id),["X"]);
  }
  a.closed = true;
  t.prompt = {kind:"review",severity:2,revision:1,updated:50,until:0};
  assert.deepEqual(results(b,view)[0].rows.map(r => r.stage), ["告警已解除","待人工覆核"]);
  finish(x);
  assert.deepEqual(ids(b,view), [["X"],["A","T"]]);
  t.sessions.standard = pending(3);
  assert.deepEqual(ids(b,view), [["X"],["A"]]);
  finish(t);
  assert.deepEqual(ids(b,view), [["X"],["A"]]);
});

test("retries cannot inherit a previous shortcut or enroll in the background", () => {
  const {b,view,x} = setup();
  finish(x);
  assert.deepEqual(ids(b,view),[["X"]]);
  x.sessions.standard = pending(3);
  const refreshed = updateView(b,view,investigations(b),true);
  assert.deepEqual(ids(b,refreshed),[]);
  const selected = updateView(b,refreshed,investigations(b),true,"X");
  finish(x);
  assert.deepEqual(ids(b,view),[]);
  assert.deepEqual(ids(b,refreshed),[]);
  assert.deepEqual(ids(b,selected),[["X"]]);
  assert.equal(results(b,selected)[0].generation,3);
  x.signal.owner = "NEW";
  assert.deepEqual(ids(b,selected),[]);
});

test("a superseded link or reassignment is withdrawn immediately, including after visibility returns", () => {
  for (const patch of [{assignee:"other"}, {unlisted:true}, {opened:7}, {signal:{owner:"OTHER"}}]) {
    const {b,view,a,t} = setup();
    finish(a);
    b.cases.T = {...t,...patch};
    assert.deepEqual(ids(b,view),[["A"]]);
    const pruned = updateView(b,view,[],false);
    b.cases.T = t;
    assert.deepEqual(ids(b,pruned),[["A"]]);
  }
  const {b,view,a} = setup();
  a.alert = false;
  finish(a);
  a.assignee = "other";
  assert.deepEqual(ids(b,view),[]);
  const pruned = updateView(b,view,[],false);
  a.assignee = "demo";
  assert.deepEqual(ids(b,pruned),[]);
});

test("a stored list, unrelated work, hidden chat or reset cannot seed results", () => {
  const {b,view,start,x} = setup();
  const restored = initialView(b);
  const hidden = updateView(b,start,investigations(b),false);
  b.cases.LATE = ticket("LATE","A");
  b.cases.NEW = ticket("NEW");
  b.cases.NEW.sessions.standard = pending(3);
  const polled = updateView(b,view,investigations(b),true);
  assert.equal(polled,view);
  finish(b.cases.A);
  finish(b.cases.NEW);
  finish(x);
  assert.deepEqual(ids(b,polled),[["X"],["A","T"]]);
  for (const empty of [restored,hidden]) assert.deepEqual(ids(b,updateView(b,empty,[],true)),[]);
  b.model.reset_at = 3;
  assert.deepEqual(ids(b,view),[]);
  assert.deepEqual(updateView(b,view,[],true).seen,[]);
});

test("clearing completed rows preserves pending work and never discards a newer generation", () => {
  const {b,view,a,x} = setup();
  a.sessions.standard.state = "cancelled";
  const old = results(b,view);
  const kept = clearResults(view,old);
  assert.deepEqual(ids(b,kept),[]);
  finish(x);
  assert.deepEqual(ids(b,kept),[["X"]]);
  a.sessions.standard = pending(3);
  b.agent.messages.push({number:4,investigations:true});
  const newer = updateView(b,kept,investigations(b),true);
  finish(a);
  assert.deepEqual(ids(b,clearResults(newer,old)),[["A","T"],["X"]]);
});

test("a rapid result can arrive in the same render batch as a manual request without opening a list", () => {
  for (const op of ["standard","agent","local_command"]) {
    const {b,x,a} = setup();
    b.agent.messages = [];
    const first = receiveWorkspace(undefined, structuredClone(b), "read");
    b.model.requested = ["X",2];
    const accepted = receiveWorkspace(first, structuredClone(b), op);
    delete b.model.requested;
    finish(x);
    finish(a);
    const latest = receiveWorkspace(accepted,b,"read");
    assert.deepEqual(ids(b,latest.view),[["X"]]);
    const [result] = results(b,latest.view);
    assert.equal(result.requested,true);
    assert.equal(result.outcome,"查證完成");
    assert.doesNotMatch(JSON.stringify(latest.view), /正在查看|不重複|重新查證|不複製/);
    const cleared = {...latest, view:clearResults(latest.view,[result])};
    assert.deepEqual(receiveWorkspace(cleared,b,"read").view.seen,[]);
    assert.deepEqual(receiveWorkspace(latest,b,"agent_reset").view.seen,[]);
    assert.deepEqual(receiveWorkspace(undefined,b,"read").view.seen,[]);
  }
});

test("a stale or mismatched receipt cannot mark an unrelated operator, shared member or background case", () => {
  const {b} = setup();
  b.agent.messages = [];
  const initial = receiveWorkspace(undefined,b,"read");
  for (const [op,requested] of [["standard",["T",1]], ["agent",["X",1]], ["agent",["MISSING",1]],
      ["agent",undefined], ["read",["X",2]], ["personal",["A",1]], ["auto",["X",2]], ["ask_case",["X",2]]]) {
    b.model.requested = requested;
    assert.deepEqual(receiveWorkspace(initial,b,op).view.seen,[]);
  }
  b.model.requested = ["X",2];
  b.cases.X.assignee = "other";
  assert.deepEqual(receiveWorkspace(initial,b,"standard").view.seen,[]);
});

test("opening the list preserves operator attribution, and a new generation never borrows it", () => {
  const {b,a,x} = setup();
  b.agent.messages = [];
  b.model.requested = ["A",1];
  const active = receiveWorkspace(undefined,b,"standard");
  assert.deepEqual(active.view.seen.map(v => v.id),["A"]);
  delete b.model.requested;
  b.agent.messages.push({number:1,investigations:true});
  const view = updateView(b,active.view,investigations(b),true);
  a.sessions.standard.state = "blocked";
  finish(x);
  assert.deepEqual(results(b,view).map(r => [r.id,r.requested,r.outcome]), [
    ["X",false,"查證完成"], ["A",true,"查證受阻"],
  ]);
  assert.deepEqual(ids(b,view),[["X"],["A","T"]]);
  a.sessions.standard = pending(3);
  b.agent.messages.push({number:2,investigations:true});
  const next = updateView(b,view,investigations(b),true);
  finish(a);
  assert.equal(results(b,next)[0].requested,false);
});

test("a busy command replaces the original round even on the same second, without a list or extra turn", () => {
  const {b,x} = setup();
  b.agent.messages = [];
  b.model.question = "保留中的原始追問";
  b.model.requested = ["X",2];
  const old = receiveWorkspace(undefined,structuredClone(b),"standard");
  x.sessions.standard.state = "cancelled";
  const previousResults = results(b,old.view);
  assert.equal(previousResults[0].outcome,"已取消");
  x.sessions.standard = pending(3);
  b.model.requested = ["X",3];
  const retry = receiveWorkspace(old,structuredClone(b),"local_command");
  delete b.model.requested;
  finish(x);
  const current = receiveWorkspace(retry,b,"read");
  const rows = results(b,clearResults(current.view,previousResults));
  assert.deepEqual(rows.map(r => [r.id,r.generation,r.requested]),[["X",3,true]]);
  assert.equal(current.board.model.question,"保留中的原始追問");
  assert.equal(current.board.agent.messages.length,0);
});

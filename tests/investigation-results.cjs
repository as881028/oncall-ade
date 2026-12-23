const assert = require("node:assert/strict");
const {test} = require("node:test");
const {investigations} = require("../apps/desktop/src/caseStatus.ts");
const {taskPriority} = require("../apps/desktop/src/workOverview.ts");
const {initialView, updateView, investigationResults, clearResults, receiveWorkspace,
  resultTasks, resultSummary, visitResult, nextResultTask} = require("../apps/desktop/src/investigationResults.ts");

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

function batch() {
  const {b,start,a,t,x} = setup();
  const peer = b.cases.P = ticket("P","A");
  const outside = b.cases.U = ticket("U");
  const view = updateView(b,start,investigations(b),true);
  finish(a);
  a.closed = true;
  finish(x);
  t.severity = 3;
  outside.severity = 4;
  for (const c of [x, t, peer, outside]) {
    c.prompt = {kind:c === outside ? "start" : "review", severity:c.severity, revision:1, updated:50, until:0};
  }
  const queue = (v = view) => resultTasks(b,results(b,v),taskPriority(b,101),101);
  return {b,a,t,x,peer,view,queue};
}

test("the result shortlist compares its own runners-up, keeping reviews independent under one recovery", () => {
  const {b,t,x,peer,queue} = batch();
  const copy = structuredClone(b);
  const current = queue();
  assert.equal(taskPriority(b,101).pick.item.id,"U");
  assert.deepEqual(current.tasks.map(v => [v.item.id, v.round.owner, v.label]), [
    ["T","A","待人工覆核"], ["P","A","待人工覆核"], ["X","X","待人工覆核"],
  ]);
  assert.equal(current.reason,"嚴重度較高");
  assert.deepEqual(b,copy);
  t.prompt.until = 200;
  assert.equal(queue().reason,"同順位依單號");
  peer.prompt.revision++;
  assert.equal(queue().reason,undefined);
  assert.deepEqual(queue().tasks.map(v => v.item.id),["X"]);
  x.observation.since = 55;
  assert.deepEqual(queue().tasks,[]);
});

test("the result shortcut counts finished rounds separately and never borrows another task or private text", () => {
  const {b,t,peer,x,view,queue} = batch();
  const header = () => resultSummary(queue());
  const before = structuredClone(b);
  assert.deepEqual(header(),{total:"調查結果 2 份", work:"可處理 3 件",
    state:"ready",title:"本批先看 T · 待人工覆核"});
  assert.deepEqual(b,before);
  x.sessions.standard = pending(3);
  assert.equal(header().total,"調查結果 1 份");
  assert.equal(header().work,"可處理 2 件");
  t.assignee = "other";
  assert.equal(header().title,"本批先看 P · 待人工覆核");
  peer.prompt.until = 200;
  assert.equal(header().state,"idle");
  assert.equal(header().work,"暫無待辦");
  assert.doesNotMatch(JSON.stringify(header()), /待人工覆核|正在查看|不複製|不重複|本批先看/);
  assert.equal(resultSummary(queue(clearResults(view,results(b,view)))),undefined);
  b.model.reset_at = 4;
  assert.equal(header(),undefined);
});

test("loss of any source overrides both an actionable and a quiet result until recovery", () => {
  for (const gap of [{unknown:true},{monitor_error:"監控中斷"},{jira_error:"工單中斷"},
      {kuma:{interval:10},sample:75}]) {
    const {b,t,peer,x,queue} = batch();
    const header = () => resultSummary(queue());
    for (const until of [0,200]) {
      for (const c of [t,peer,x]) c.prompt.until = until;
      const prior = header();
      Object.assign(b,gap);
      assert.deepEqual(header(),{total:"調查結果 2 份",work:"來源待確認",
        title:"查看來源狀態與本視窗的調查結果",state:"gap"});
      for (const key of Object.keys(gap)) delete b[key];
      assert.deepEqual(header(),prior);
    }
  }
});

test("one visit per member, even after creating a draft, and no mutation on visiting or returning", () => {
  const {t,b,queue} = batch();
  const before = structuredClone(b);
  const first = visitResult(queue(),"T");
  assert.deepEqual(b,before);
  assert.deepEqual([...first.remaining], [["P",{owner:"A",generation:1}],["X",{owner:"X",generation:2}]]);
  t.review.at = 100;
  t.prompt.kind = "draft";
  assert.equal(queue().tasks[0].label,"核對轉回草稿");
  assert.equal(nextResultTask(queue(),"T",first).item.id,"P");
  const second = visitResult(queue(),"P",first);
  assert.equal(nextResultTask(queue(),"P",second).item.id,"X");
  const last = visitResult(queue(),"X",second);
  assert.equal(nextResultTask(queue(),"X",last),undefined);
  assert.equal(nextResultTask(queue(),"X",visitResult(queue(),"X")).item.id,"T");
  assert.equal(visitResult(queue(),"U"),undefined);
});

test("a live pass skips reassignments, deferred and waiting tickets and pauses during an outage", () => {
  for (const patch of [{assignee:"other"},{unlisted:true},{signal:{owner:"X"}},{closed:true},
      {source_check:"running"},{source_check:"tracked"},{observation:{since:90}},
      {prompt:{kind:"review",until:150}},{prompt:{kind:"follow_up",until:150},contact:{next:150}}]) {
    const {b,peer,queue} = batch();
    const first = visitResult(queue(),"T");
    Object.assign(peer,patch);
    assert.equal(nextResultTask(queue(),"T",first).item.id,"X");
    b.jira_error = "無法連線";
    assert.deepEqual(queue().tasks,[]);
    assert.equal(nextResultTask(queue(),"T",first),undefined);
  }
  const {b,peer,queue} = batch();
  peer.prompt.kind = "follow_up";
  peer.contact = {next:0};
  assert.equal(queue().tasks[1].label,"跟進時間已到");
  b.kuma = {interval:10};
  b.sample = 75;
  assert.deepEqual(queue().tasks,[]);
});

test("a recheck, late completion or detached origin cannot redirect a pass", () => {
  const {b,t,peer,x,view,queue} = batch();
  peer.prompt.until = 200;
  const first = visitResult(queue(),"T");
  peer.prompt.until = 0;
  x.sessions.standard = pending(3);
  const newer = updateView(b,view,investigations(b),true,"X");
  finish(x);
  const live = queue(newer);
  assert.deepEqual(live.tasks.map(v => v.item.id),["T","P","X"]);
  assert.equal(nextResultTask(live,"T",first),undefined);
  const nextPass = visitResult(live,"T");
  assert.equal(nextResultTask(live,"T",nextPass).item.id,"P");
  t.signal.owner = "X";
  assert.equal(nextResultTask(queue(newer),"T",nextPass),undefined);
  assert.deepEqual(queue(clearResults(newer,results(b,newer))).tasks,[]);
});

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
  for (const op of ["standard","agent","ask_analysis","local_command","investigate","ask_shift"]) {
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
      ["agent",undefined], ["ask_analysis",["X",1]], ["ask_analysis",undefined], ["read",["X",2]], ["personal",["A",1]], ["auto",["X",2]], ["ask_case",["X",2]]]) {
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

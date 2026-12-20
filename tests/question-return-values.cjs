const assert = require("node:assert/strict");
const {test} = require("node:test");
const {questionTargets,otherCase,interruptedBy,updateQuestions,availableReplies,canResumeDetail} = require("../apps/desktop/src/questionReturn.ts");
const {receiveWorkspace} = require("../apps/desktop/src/investigationResults.ts");
const {editDraft} = require("../apps/desktop/src/questionDrafts.ts");

const question = "同一題";
const sent = {time:30,after_message:3};
const board = (active, queued, replies = []) => ({
  model:{enabled:true, reset_at:0, question:active ? question : "",
    queued:queued.map(() => ({question, sent})), question_links:{active, queued, replies}},
});
const lines = (...ids) => ids.map(id => ({id}));
const answer = number => ({id:"agent-" + number, original:{id:"agent-" + number + "-q"}});

test("returning from a reply requires the same visible ticket in the filtered list", () => {
  const origin = {id:"B", opened:20, closed:false, alert:false, assignee:"demo"};
  assert.equal(canResumeDetail(origin),true);
  assert.equal(canResumeDetail({...origin,assignee:"other"}),false);
  assert.equal(canResumeDetail({...origin,unlisted:true}),false);
  assert.equal(canResumeDetail({...origin,updated:25},origin),true);
  for (const change of [{id:"A"}, {opened:21}, {closed:true}, {assignee:"other"}, {unlisted:true}, {alert:true}])
    assert.equal(canResumeDetail({...origin,...change},origin),false);
  assert.equal(canResumeDetail(undefined,origin),false);
  const alert = {...origin,alert:true,assignee:""};
  assert.equal(canResumeDetail(alert,{...alert}),true);
});

test("an automatic Ticket investigation is not an operator follow-up", () => {
  const b = board(8,[9]);
  b.cases = {B: {id:"B",assignee:"demo"}};
  b.model.sent = {...sent,cases:["A"],automatic:true};
  assert.equal(otherCase(b,"B"),undefined);
  assert.deepEqual(questionTargets(b,lines("waiting","queued-0")).pending,[{token:9,line:"queued-0"}]);
  b.model.sent.automatic = false;
  assert.deepEqual(otherCase(b,"B"),{keep:8});
  assert.equal(questionTargets(b,lines("waiting","queued-0")).pending.length,2);
});

test("a committed interruption is retained across immediate polls and consumed once", () => {
  function snapshot(active, replies) {
    return {...board(active,[],replies), cases:{},agent:{messages:[]}};
  }
  const started = snapshot(9,[]);
  const plain = receiveWorkspace(undefined,started,"read");
  const command = structuredClone(started);
  command.model.question_links.interrupted = 9;
  const flagged = receiveWorkspace(plain,command,"local_command",9);
  assert.deepEqual(flagged.questions.saved,[9]);
  const repeated = receiveWorkspace(flagged,command,"local_command",9);
  const answerBoard = snapshot(undefined,[[9,8]]);
  const done = receiveWorkspace(repeated,answerBoard,"read");
  assert.deepEqual(done.questions,{saved:[9],opened:[]});
  const viewed = {...done, questions:updateQuestions(answerBoard,done.questions,{opened:9})};
  assert.deepEqual(receiveWorkspace(viewed,answerBoard,"read").questions.saved,[]);
  assert.deepEqual(receiveWorkspace(viewed,answerBoard,"local_command",9).questions.saved,[]);
  assert.deepEqual(receiveWorkspace(undefined,answerBoard,"read").questions.saved,[]);
  assert.deepEqual(receiveWorkspace(plain,command,"read").questions.saved,[]);
  assert.deepEqual(receiveWorkspace(done,answerBoard,"agent_reset").questions.saved,[]);
});

test("a dispatched command can race a reply but must never switch to a successor", () => {
  const next = board(12,[],[[11,4]]);
  next.model.question_links.interrupted = 12;
  for (const op of ["local_command","daily","list_page"]) {
    assert.deepEqual(interruptedBy(next,op,11),{keep:11});
    assert.deepEqual(interruptedBy(next,op,12),{keep:12});
    assert.equal(interruptedBy(next,op,10),undefined);
  }
  assert.equal(interruptedBy(next,"agent",11),undefined);
  assert.equal(interruptedBy(next,"read",12),undefined);
  const finished = board(undefined,[],[[11,4]]);
  assert.deepEqual(interruptedBy(finished,"local_command",11),{keep:11});
  assert.equal(interruptedBy(finished,"read",11),undefined);
  const normal = board(12,[13]);
  for (const op of ["agent","ask_case","local_command","native","notify_completed","auto","read"])
    assert.equal(interruptedBy(normal,op,12),undefined);
});

test("visiting the same or a reassigned case never creates a second referral", () => {
  const b = board(4,[]);
  b.model.sent = {...sent,cases:["A","B"]};
  b.cases = Object.fromEntries(["A","B","C","D"].map(id => [id,{id,assignee:id === "D" ? "other" : "demo"}]));
  for (const id of ["","A","B","D","missing"]) assert.equal(otherCase(b,id),undefined);
  assert.deepEqual(otherCase(b,"C"),{keep:4});
  const history = updateQuestions(b,undefined,otherCase(b,"C"));
  const lost = updateQuestions(board(5,[]),history);
  assert.deepEqual(lost.saved,[]);
  assert.deepEqual(updateQuestions(board(5,[],[[4,6]]),lost).saved,[]);
  b.model.enabled = false;
  assert.equal(otherCase(b,"C"),undefined);
  assert.deepEqual(updateQuestions(b,history),{saved:[],opened:[]});
});

test("an explicit reply comes first and overlaps never create duplicate results", () => {
  const b = board(6,[],[[1,8],[2,9],[3,10],[4,11]]);
  const rows = [answer(8),answer(9),answer(10),...lines("agent-11","waiting")];
  let state;
  for (const keep of [1,2,2,4,6]) state = updateQuestions(b,state,{keep});
  const chosen = id => questionTargets(b,rows,id).reply;
  const result = id => availableReplies(b,rows,state.saved,chosen(id)).map(p => p.token);
  assert.deepEqual(result(2),[2,1]);
  assert.deepEqual(result(3),[3,1,2]);
  assert.deepEqual(result(6),[1,2]);
  state = updateQuestions(b,state,{opened:2});
  assert.deepEqual(result(),[1]);
  b.model.reset_at = 10;
  state = updateQuestions(b,state);
  assert.deepEqual(result(),[]);
  assert.deepEqual(state,{saved:[4,6],opened:[]});
});

test("a selected question retains its identity through queue changes and same-second replies", () => {
  const b = board(1,[2,3]);
  const initial = questionTargets(b,lines("waiting","queued-0","queued-1"),2);
  assert.deepEqual(initial.pending,[{line:"waiting",token:1},{line:"queued-0",token:2},{line:"queued-1",token:3}]);
  const next = questionTargets(board(2,[3],[[1,4]]),[answer(4),...lines("waiting","queued-0")],2);
  assert.deepEqual(next.pending,[{line:"waiting",token:2},{line:"queued-0",token:3}]);
  assert.equal(next.reply,undefined);
  const complete = board(3,[],[[1,4],[2,5]]);
  const visible = [answer(4),answer(5),...lines("agent-6","waiting")];
  assert.deepEqual(questionTargets(complete,visible,2).reply,{line:"agent-5",token:2});
  assert.equal(questionTargets(complete,visible).reply,undefined);
});

test("filtering an inaccessible queued case never changes another slot or its count", () => {
  const b = board(7,[8,9]);
  assert.deepEqual(questionTargets(b,lines("waiting","queued-1"),8).pending,
    [{line:"waiting",token:7},{line:"queued-1",token:9}]);
  assert.deepEqual(questionTargets(b,lines("queued-1"),9).pending,[]);
  b.model.question_links.queued = [9];
  assert.deepEqual(questionTargets(b,lines("waiting","queued-0","queued-1"),9).pending,
    [{line:"waiting",token:7}]);
});

test("a hidden, cleared, trimmed or ambiguous answer has no fallback to a newer receipt", () => {
  const b = board(undefined,[],[[8,10],[9,11]]);
  const rows = [answer(10),answer(11),...lines("agent-12")];
  for (const missing of [[],rows.slice(1),[...lines("agent-10"),answer(11)],
    [{id:"agent-10",original:{id:"agent-11-q"}}]]) {
    assert.equal(questionTargets(b,missing,8).reply,undefined);
  }
  b.model.reset_at = 10;
  assert.equal(questionTargets(b,rows,8).reply,undefined);
  assert.deepEqual(questionTargets(b,rows,9).reply,{token:9,line:"agent-11"});
  b.model.question_links.replies.push([9,12]);
  assert.equal(questionTargets(b,rows,9).reply,undefined);
  delete b.model.question_links;
  assert.deepEqual(questionTargets(b,rows,9),{pending:[],reply:undefined});
});

test("a link off screen needs no ticket text and does not change the board or history", () => {
  const rows = [answer(7),...Array.from({length:50},(_,i) => ({id:"agent-" + (i+8)}))];
  const b = board(undefined,[],[[2,7]]);
  const copy = structuredClone({rows,b});
  assert.deepEqual(questionTargets(b,rows,2),{pending:[],reply:{token:2,line:"agent-7"}});
  assert.deepEqual({rows,b},copy);
  b.model.enabled = false;
  assert.equal(questionTargets(b,rows,2).reply,undefined);
});

function desk(change = {}) {
  const ticket = {opened:1, assignee:"demo", alert:false, closed:false, sessions:{}};
  return {...board(undefined,[]), agent:{messages:[]}, cases:{
    A:{id:"A", ...ticket, ...change}, B:{id:"B", ...ticket},
  }};
}
function typeDraft(w, round, id, text, page) {
  const drafts = editDraft(w.drafts,w.board,w.board.cases[id],{round,id,value:{text,page}});
  return {...w,drafts};
}
function writing() {
  let w = receiveWorkspace(undefined,desk(),"read");
  w = typeDraft(w,"chat","","第 2 張",12);
  w = typeDraft(w,"chat","A","聊天");
  w = typeDraft(w,"standard","A","調查");
  w = typeDraft(w,"personal","A","個人");
  return typeDraft(w,"standard","B","另一張");
}

test("unsent questions stay independent across editors, visits and refreshes in this window", () => {
  const w = writing();
  const refreshed = receiveWorkspace(w,desk({updated:20,source_version:"next"}),"read");
  assert.equal(refreshed.drafts,w.drafts);
  const {chat,standard,personal} = refreshed.drafts;
  assert.equal(chat.get("").page,12);
  assert.equal(chat.get("A").text,"聊天");
  assert.equal(standard.get("A").text,"調查");
  assert.equal(personal.get("A").text,"個人");
  assert.equal(standard.get("B").text,"另一張");
  assert.deepEqual(w.board,desk());
  assert.equal(typeDraft(w,"standard","A","").drafts.standard.has("A"),false);
  const restarted = receiveWorkspace(undefined,w.board,"read");
  for (const rows of Object.values(restarted.drafts)) assert.equal(rows.size,0);
});

test("a late acceptance clears only the submitted edit, even if a replacement has identical text", () => {
  const w = writing(), id = "A";
  for (const round of ["chat","standard","personal"]) {
    const submitted = w.drafts[round].get(id);
    const accepted = old => editDraft(old.drafts,old.board,w.board.cases[id],{id,round,submitted});
    const newer = typeDraft(w,round,id,submitted.text);
    assert.equal(accepted(newer),newer.drafts);
    const after = accepted(w);
    assert.equal(after[round].has(id),false);
    for (const other of Object.keys(after)) if (other !== round) assert.equal(after[other],w.drafts[other]);
    assert.equal(after.standard.get("B").text,"另一張");
    assert.equal(after.chat.get("").page,12);
  }
});

test("losing a Ticket invalidates every editor even when withdrawal and reissue render together", () => {
  const w = writing();
  for (const change of [{opened:2},{assignee:"other"},{alert:true},{closed:true},{unlisted:true},{id:"C"},null]) {
    const b = desk(change);
    if (!change) delete b.cases.A;
    const lost = receiveWorkspace(w,b,"read");
    const back = receiveWorkspace(lost,desk(),"read");
    for (const round of ["chat","standard","personal"]) assert.equal(back.drafts[round].has("A"),false);
    assert.equal(back.drafts.standard.get("B").text,"另一張");
    assert.equal(back.drafts.chat.get("").page,12);
    const stale = {id:"A",round:"chat",value:{text:"尚未處理的輸入"}};
    assert.equal(editDraft(lost.drafts,lost.board,w.board.cases.A,stale),lost.drafts);
  }
  const alert = receiveWorkspace(undefined,desk({alert:true,assignee:""}),"read");
  const editing = typeDraft(alert,"standard","A","監控");
  assert.equal(editing.drafts.standard.get("A").text,"監控");
  const changed = receiveWorkspace(editing,desk({alert:true,assignee:"other"}),"read");
  assert.equal(changed.drafts.standard.has("A"),false);
});

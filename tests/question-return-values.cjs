const assert = require("node:assert/strict");
const {test} = require("node:test");
const {questionTargets} = require("../apps/desktop/src/questionReturn.ts");

const question = "同一題";
const sent = {time:30,after_message:3};
const board = (active, queued, replies = []) => ({
  model:{enabled:true, reset_at:0, question:active ? question : "",
    queued:queued.map(() => ({question, sent})), question_links:{active, queued, replies}},
});
const lines = (...ids) => ids.map(id => ({id}));
const answer = number => ({id:"agent-" + number, original:{id:"agent-" + number + "-q"}});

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

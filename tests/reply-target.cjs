const {test} = require("node:test");
const assert = require("node:assert/strict");
const {conversationCase, arrivals, interrupt, addressed} = require("../apps/desktop/src/replyTarget.ts");

const ticket = (id, opened = 10) => ({id, opened, assignee:"demo", alert:false, closed:false});
const a = ticket("A-1"), b = ticket("B-2"), c = ticket("C-3");
const board = (...items) => ({cases:Object.fromEntries(items.map(item => [item.id,item])),
  model:{reset_at:0}, agent:{messages:[]}});
const all = board(a,b,c);
const pending = interrupt(undefined,a,[b],false);

test("only the last human question or explicit composer selection establishes a topic", () => {
  const data = board(a,b);
  data.agent.messages.push({number:1,question:"A-1 進度",sent:{cases:[a.id]}},
    {number:2,question:"背景初查",sent:{cases:[b.id],automatic:true}});
  assert.equal(conversationCase(data,""),a);
  assert.equal(conversationCase(data,b.id),b);
  data.model.reset_at = 2;
  assert.equal(conversationCase(data,""),undefined);
  data.model.question = "比較兩張";
  data.model.sent = {cases:[a.id,b.id]};
  assert.equal(conversationCase(data,""),undefined);
});

test("a new assignment interrupts once, polling and progress do not", () => {
  const before = board(a,{...b,assignee:"other"});
  const next = board(a,b,{...c,unlisted:true});
  assert.deepEqual(arrivals(before,next),[b]);
  assert.deepEqual(arrivals(next,board({...a,updated:100},{...b,title:"新說明"})),[]);
  assert.equal(interrupt(undefined,a,[a],false),undefined);
  assert.equal(interrupt(undefined,a,[b],true).drafting,true);
  assert.equal(interrupt(pending,a,[c],true).drafting,false);
  assert.equal(interrupt(pending,a,[b],false).incoming.length,1);
});

test("ask once on ambiguity, route an explicit reference without guessing substrings", () => {
  for (const q of ["那現在怎麼處理？","B-20 呢","A-1 和 B-2","C-3","新單和舊案有關嗎"]) {
    assert.equal(addressed(all,pending,q),undefined);
  }
  assert.equal(addressed(all,pending,"那Ａ－１呢？"),a.id);
  assert.equal(addressed(all,pending,"請問b-2狀況"),b.id);
  assert.equal(addressed(all,pending,"剛剛那張新單呢？"),b.id);
  const multiple = interrupt(pending,a,[c],false);
  assert.equal(addressed(all,multiple,"那張新單呢？"),undefined);
  const choosing = {...pending,choosing:true};
  assert.equal(interrupt(choosing,a,[c],false),choosing);
});

test("never follow a stale button to a closed, withdrawn or reissued case", () => {
  for (const next of [{...b,closed:true},{...b,unlisted:true},{...b,assignee:"other"},ticket(b.id,11)]) {
    assert.equal(addressed(board(a,next),pending,"剛剛那張新單呢？"),undefined);
    assert.equal(addressed(board(a,next),pending,"B-2"),undefined);
  }
});

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { revisionFor } = require("../apps/desktop/src/questionRevision.ts");

const id = "REV-123";
const board = (props = {}) => ({
  model: {enabled: true, cloud_chat: true, company: false, analysis_engine: "opencode"},
  cases: {[id]: {id, assignee: "demo", ...props}},
});
const message = {
  number: 7, question: id + " 目前進度？", text: "其他文字",
  sent: {time: 30, after_message: 4, cases: [id]},
  retry: {company: false, scope: id, prefixed: true}, evidence: [],
};
test("only a host-added prefix is removed, and a general question stays general", () => {
  const b = board();
  const scoped = revisionFor(b, message);
  assert.equal(scoped.scope, id);
  assert.equal(scoped.text, "目前進度？");
  const explicit = {...message, retry: {...message.retry, prefixed: false}};
  assert.equal(revisionFor(b, explicit).text, message.question);
  const general = revisionFor(b, {...explicit, retry: {...explicit.retry, scope: null}});
  assert.equal(general.scope, "");
  assert.equal(general.text, message.question);
});

test("missing metadata, success and mismatched scopes cannot offer a revision", () => {
  for (const change of [{retry: undefined}, {sent: undefined}, {sop: true},
    {sent: {...message.sent, automatic:true}},
    {sent: {cases: ["REV-124"]}}, {page: ["open",0]}, {evidence: ["sample"]}, {question: "進度"}]) {
    assert.equal(revisionFor(board(), {...message, ...change}), undefined);
  }
});

test("reassignment hides the question and an inactive case or model blocks the action", () => {
  assert.equal(revisionFor(board({assignee: "other"}), message), undefined);
  for (const flags of [{unlisted: true}, {closed: true}]) {
    assert.ok(revisionFor(board(flags), message).reason);
  }
  const b = board();
  const company = {...message, retry: {...message.retry, company: true}};
  assert.match(revisionFor(b, company).reason, /公司/);
  b.model.cloud_chat = false;
  assert.match(revisionFor(b, message).reason, /OpenCode/);
  b.model.cloud_chat = true;
  b.model.analysis_engine = "";
  assert.equal(revisionFor(b, message).reason, undefined);
  b.model.analysis_engine = "gateway";
  assert.match(revisionFor(b, message).reason, /OpenCode/);
  b.model.analysis_engine = "opencode";
  b.model.company = true;
  assert.deepEqual(revisionFor(b, company), {number:7, scope:id, text:"目前進度？", reason:undefined});
  b.model.initial_paused = true;
  assert.equal(revisionFor(b, company).reason, undefined);
  b.model.analysis_engine = "";
  assert.match(revisionFor(b, company).reason, /OpenCode/);
  b.model.analysis_engine = "opencode";
  b.model.cloud_chat = false;
  assert.ok(revisionFor(b, company).reason);
});

test("native retries edit the exact live question and never send a receipt on restart", () => {
  const b = board();
  const q = {...message, question:"  token=fixture  ",retry:{...message.retry,volatile:true}};
  b.model.question_links = {volatile:["agent-7-q"]};
  assert.equal(revisionFor(b, q).text,q.question);
  assert.equal(revisionFor(b, {...q,question:message.question}).text,message.question);
  b.model.question_links = {volatile:["agent-8-q"]};
  assert.equal(revisionFor(b, {...q,question:"receipt"}).text,"");
  assert.equal(revisionFor(board(), {...q,question:"receipt"}).text,"");
});

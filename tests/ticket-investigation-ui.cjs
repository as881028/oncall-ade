const assert = require("node:assert/strict");
const {test} = require("node:test");
const {ticketInvestigation, currentTicketQuestion, ticketReplies} =
  require("../apps/desktop/src/ticketInvestigation.ts");
const {recentChecks} = require("../apps/desktop/src/recentChecks.ts");

function board() {
  const id = "QA-41";
  const c = {id, assignee:"demo", signal:{origin:"Jira", owner:id}, sessions:{}};
  const b = {
    assignments:{state:"ready", at:Math.floor(Date.now()/1000), count:1},
    cases:{[id]:c}, agent:{messages:[]},
    model:{company:true, enabled:true, cloud_chat:true, queued:[], reset_at:0},
  };
  return {b,c};
}

test("manual AI dispatch only appears for open Tickets with a model and never selects a fallback", () => {
  const {b,c} = board();
  const action = () => ticketInvestigation(b,c,false);
  assert.deepEqual(action(), {label:"請 AI 調查", provider:"公司模型", reason:undefined});
  for (const patch of [{alert:true},{closed:true},{unlisted:true}])
    assert.equal(ticketInvestigation(b,{...c,...patch},false), undefined);
  assert.match(ticketInvestigation(b,c,true).reason, /OpenCode/);
  b.model.question = "請查別張 Ticket";
  assert.match(action().reason,/主 Agent/);
  b.model.question = "";
  c.contact = {next:0};
  assert.match(action().reason,/跟進/);
  delete c.contact;
  c.sessions.standard = {state:"running", turns:[]};
  assert.match(action().reason,/正在調查/);
  c.sessions.standard = {state:"blocked", turns:[]};
  assert.equal(action().label,"請 AI 重新調查");
  b.assignments.state = "partial";
  assert.match(action().reason,/Jira/);
  assert.equal(action().provider,"公司模型");
  b.model.cloud_chat = false;
  assert.equal(action(),undefined);
  b.model.company = false;
  b.model.cloud_chat = true;
  assert.equal(action().provider,"ChatGPT 訂閱");
  b.model.enabled = false;
  assert.equal(action(),undefined);
});

test("the pending conversation only hosts the active agent-dispatched Ticket in its explicit scope", () => {
  const {b,c} = board();
  Object.assign(b.model, {subscription:true, question:"調查", sent:{cases:[c.id]}});
  const current = () => currentTicketQuestion(b,c);
  assert.equal(current(),false);
  c.sessions.standard = {state:"running"};
  assert.equal(current(),false);
  c.sessions.standard.agent_dispatch = true;
  assert.equal(current(),true);
  b.model.sent.cases.push("QA-42");
  assert.equal(current(),false);
  b.model.sent.cases = ["QA-42"];
  assert.equal(current(),false);
  b.model.sent.cases = [c.id];
  c.sessions.standard.state = "cancelled";
  assert.equal(current(),false);
});

test("identical same-second submissions stay distinct while a mirrored reply is displayed only once", () => {
  const {b,c} = board();
  b.kuma = {monitors:{}};
  const evidence = ["Jira QA-41 · 測試", "MCP check · 231 ms"];
  const turn = {question:"請調查 QA-41", time:110, answer:"已核對", evidence, chat_message:3, after_message:3};
  c.sessions.standard = {state:"done", turns:[turn]};
  const message = {time:110, question:turn.question, text:turn.answer, topics:[c.id], sent:{cases:[c.id]}, evidence};
  b.agent.messages.push({...message,number:2}, {...message,number:3});
  const reply = ticketReplies(b);
  assert.equal(reply(c,turn),3);
  assert.equal(reply({...c,id:"QA-42"},turn),undefined);
  assert.equal(reply(c,{...turn,chat_message:1}),undefined);
  assert.deepEqual(recentChecks(b,c.id).map(row => row.key), ["standard-0-110","chat-2"]);
  b.agent.messages.length = 0;
  assert.equal(ticketReplies(b)(c,turn),undefined);
  assert.deepEqual(recentChecks(b,c.id).map(row => row.key),["standard-0-110"]);
  for (const lines of [["MCP check · QA-41"], ["Jira QA-410 · 測試", "MCP check · QA-41"],
      ["Jira QA-41 · 測試", "Jira QA-42 · 測試"]]) {
    turn.evidence = lines;
    assert.deepEqual(recentChecks(b,c.id), []);
  }
});

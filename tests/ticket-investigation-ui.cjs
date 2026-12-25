const assert = require("node:assert/strict");
const {test} = require("node:test");
const {initialTicketLabel, investigationRequest, ticketInvestigation, currentTicketQuestion, ticketOpenCode, ticketReplies, ticketIssueMessage} =
  require("../apps/desktop/src/ticketInvestigation.ts");
const {recentChecks} = require("../apps/desktop/src/recentChecks.ts");
const {workStage, actionable} = require("../apps/desktop/src/workOverview.ts");
const {reviewHistory} = require("../apps/desktop/src/reviewFacts.ts");
const {dailyPage} = require("../apps/desktop/src/dailyActivity.ts");

function board() {
  const id = "QA-41";
  const c = {id, assignee:"demo", signal:{origin:"Jira", owner:id}, sessions:{}};
  const b = {
    assignments:{state:"ready", at:Math.floor(Date.now()/1000), count:1},
    cases:{[id]:c}, agent:{messages:[]}, config:{auto:true},
    model:{company:true, enabled:true, cloud_chat:true, queued:[], reset_at:0, analysis_engine:"opencode"},
  };
  return {b,c};
}

test("a blocked answer has one chat row, survives eviction and never joins a verified turn", () => {
  const {b,c} = board();
  const issue = {chat_message:12, text:"AI 初版回覆｜尚未驗證", summary:"AI 初版回覆｜尚未驗證"};
  c.sessions.standard = {state:"blocked", turns:[], issue};
  const m = {number:12, sent:{cases:[c.id]}, question:"查案", retry:{}, topics:[], text:issue.text};
  b.agent.messages.push(m);
  assert.equal(ticketIssueMessage(b,c), 12);
  assert.equal(ticketReplies(b)(c, {chat_message:12}), undefined);
  m.sent.cases = ["OTHER-42"];
  assert.equal(ticketIssueMessage(b,c), undefined);
  b.agent.messages = [];
  assert.equal(ticketIssueMessage(b,c), undefined);
  assert.match(c.sessions.standard.issue.text, /尚未驗證/);
});

test("a leased reply joins its exact host issue without enabling retry or evidence", () => {
  const {b,c}=board();
  const text="本機暫存分析｜尚未驗證\n## 合成維護說明";
  c.sessions.standard={state:"blocked",turns:[],issue:{chat_message:12,text}};
  const m={number:12,title:"OpenCode · 本機暫存分析",sent:{cases:[c.id]},question:"查案",topics:[],text,evidence:[],advice:null,retry:null};
  b.agent.messages=[m];b.model.question_links={volatile:["agent-12"]};
  assert.equal(ticketIssueMessage(b,c),12);
  assert.equal(ticketReplies(b)(c,{chat_message:12}),undefined);
  for(const change of [
    x=>x.model.question_links.volatile=[],x=>x.agent.messages[0].sent.cases=["OTHER-42"],
    x=>x.agent.messages[0].text+=" changed",x=>x.agent.messages[0].evidence=["unverified"],
    x=>x.agent.messages[0].advice={next:"unverified"},x=>x.cases[c.id].sessions.standard.issue.chat_message=13,
  ]) {const changed=structuredClone(b);change(changed);assert.equal(ticketIssueMessage(changed,changed.cases[c.id]),undefined);}
});

test("restart joins only the fixed receipt, never a prefix or saved narrative", () => {
  const {b,c}=board();
  const text="本輪分析回覆僅本機暫存，尚未驗證；不保存原文、不列為證據或寫回。重開後不重播。";
  c.sessions.standard={state:"blocked",turns:[],issue:{chat_message:12,text}};
  const m={number:12,title:"OpenCode · 本機暫存分析",sent:{cases:[c.id]},question:"查案",topics:[],text,evidence:[],advice:null,retry:null};
  b.agent.messages=[m];assert.equal(ticketIssueMessage(b,c),12);
  m.text+=" extra";c.sessions.standard.issue.text=m.text;
  assert.equal(ticketIssueMessage(b,c),undefined);
});

test("manual AI dispatch only appears for open Tickets with a model and never selects a fallback", () => {
  const {b,c} = board();
  const action = () => ticketInvestigation(b,c,false);
  assert.deepEqual(action(), {label:"請 AI 調查", provider:"公司 OpenCode", reason:undefined});
  for (const patch of [{closed:true},{unlisted:true}])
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
  assert.equal(action().provider,"公司 OpenCode");
  b.model.cloud_chat = false;
  assert.equal(action(),undefined);
  b.model.company = false;
  b.model.cloud_chat = true;
  assert.equal(action().provider,"OpenCode");
  b.model.enabled = false;
  assert.equal(action(),undefined);
});

test("company OpenCode accepts new Tickets immediately and lets staff investigate during an automatic pause", () => {
  const {b,c} = board();
  const action = () => ticketInvestigation(b,c,false);
  assert.equal(action().provider, "公司 OpenCode");
  assert.match(ticketOpenCode(b).status, /自動初查開啟/);
  assert.match(ticketOpenCode(b).hint, /收到本人未結的 Jira Ticket/);
  assert.equal(ticketOpenCode(b).paused, undefined);
  assert.equal(action().reason, undefined);
  b.model.initial_paused = true;
  assert.match(ticketOpenCode(b).status, /初查暫停/);
  assert.match(ticketOpenCode(b).hint, /重查一張 Ticket/);
  assert.equal(action().reason, undefined);
  b.config.auto = false;
  assert.match(ticketOpenCode(b).status, /手動/);
  assert.equal(action().reason, undefined);
  b.model.cloud_chat = false;
  assert.match(ticketOpenCode(b).hint, /來源摘要/);
  assert.equal(action(), undefined);
  b.model.cloud_chat = true;
  b.model.analysis_engine = "gateway";
  assert.equal(ticketOpenCode(b), undefined);
  assert.match(action().reason, /OpenCode/);
});

test("personal chat and manual Tickets use OpenCode without demo auto-dispatch", () => {
  const {b,c} = board();
  b.model.company = false;
  const action = () => ticketInvestigation(b,c,false);
  assert.equal(ticketOpenCode(b).provider, "OpenCode");
  assert.match(ticketOpenCode(b).status, /手動/);
  assert.match(ticketOpenCode(b).hint, /手動請 OpenCode 調查/);
  assert.deepEqual(action(), {label:"請 AI 調查", provider:"OpenCode", reason:undefined});
  const alert = {...c,alert:true};
  assert.equal(ticketInvestigation(b,alert,false),undefined);
  b.model.initial_paused = true;
  assert.equal(ticketOpenCode(b).paused, undefined);
  b.kuma = {monitors:{}};
  assert.match(ticketOpenCode(b).paused, /告警自動調查已暫停/);
  b.model.initial_paused = false;
  assert.equal(ticketInvestigation(b,alert,false).provider,"OpenCode");
  assert.match(ticketOpenCode(b).status, /告警自動調查/);
  b.model.cloud_chat=false;
  assert.equal(action(),undefined);
  assert.match(ticketOpenCode(b).hint, /來源摘要/);
});

test("OpenCode alert investigations use their monitor session independently of Jira freshness", () => {
  const {b,c} = board();
  b.assignments.state = "partial";
  const alert = {...c, id:"KUMA-4", alert:true};
  const action = () => ticketInvestigation(b, alert, false);
  assert.match(action().reason, /監控/);
  b.kuma = {monitors:{}};
  b.unknown = true;
  assert.match(action().reason, /監控/);
  b.unknown = false;
  assert.equal(action().reason, undefined);
  assert.equal(action().provider, "公司 OpenCode");
  assert.match(ticketInvestigation(b,c,false).reason, /Jira/);
  assert.deepEqual(investigationRequest(c), ["investigate", c.id, ""]);
  assert.deepEqual(investigationRequest(alert), ["standard", alert.id, "重新查證"]);
  assert.deepEqual(investigationRequest(alert, " 查影響 "), ["standard", alert.id, "查影響"]);
  b.model.cloud_chat = false;
  assert.equal(action(), undefined);
});

test("only a host queue receipt marks a Ticket as awaiting initial AI analysis", () => {
  const {b,c} = board();
  const now = b.assignments.at;
  c.prompt = {kind:"start"};
  assert.equal(initialTicketLabel(b,c),undefined);
  b.model.initial_queue = [c.id];
  assert.equal(initialTicketLabel(b,c),"等待 AI 初查");
  assert.equal(workStage(b,c,now).label,"等待 AI 初查");
  assert.equal(actionable(b,c,now,false),undefined);
  for (const patch of [{closed:true},{unlisted:true},{alert:true},{sessions:{standard:{state:"blocked"}}}])
    assert.equal(initialTicketLabel(b,{...c,...patch}),undefined);
  b.model.initial_queue = [];
  assert.equal(initialTicketLabel(b,c),undefined);
});

test("daily and review evidence preserve OpenCode quotes only alongside their own Jira source", () => {
  const {b,c} = board();
  b.unified = true;
  c.updated = 5;
  const evidence = ["Jira QA-41 · 已取得摘要", "MCP OpenCode · 延遲 231ms"];
  const turn = {time:10,chat_message:3,automatic:true,evidence,advice:{gap:"待確認影響"}};
  c.sessions.standard = {state:"done", turns:[turn]};
  const day = {start:0,at:20,entries:[{id:c.id,rounds:[{session:"standard",index:0,time:10}]}]};
  const daily = () => dailyPage(b,day,0).rows[0].rounds[0].evidence;
  assert.deepEqual(daily(),evidence);
  assert.deepEqual(reviewHistory(b,c).evidence,evidence);
  assert.equal(reviewHistory(b,c).gap,"待確認影響");
  turn.evidence = [...evidence, "Jira QA-410 · 另一張 Ticket"];
  assert.deepEqual(daily(), [evidence[0]]);
  assert.deepEqual(reviewHistory(b,c).evidence,[evidence[0]]);
  turn.evidence = [evidence[1]];
  assert.deepEqual(daily(), []);
  assert.equal(reviewHistory(b,c),undefined);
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

test("preview setting explains which new assignments go to OpenCode", () => {
  const {b,c} = board();
  b.model.company = false;
  b.config.jira = "preview";
  assert.match(ticketOpenCode(b).hint, /新派單會交給個人 OpenCode/);
  assert.match(ticketOpenCode(b).hint, /不會送出既有範例/);
  b.model.initial_queue = [c.id];
  assert.match(ticketInvestigation(b,c,false).reason, /自動初查/);
  b.model.initial_paused = true;
  assert.match(ticketOpenCode(b).paused, /初查已暫停/);
  b.config.auto = false;
  assert.match(ticketOpenCode(b).status, /手動/);
  b.model.cloud_chat = false;
  assert.match(ticketOpenCode(b).hint, /來源摘要/);
});

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {shiftCard, shiftLabels, replyBrief} = require("../apps/desktop/src/shiftStatus.ts");

const now = 1_800_000_000;

test("the current receipt controls the summary, never error words in a draft", () => {
  const card = {system:"有回覆草稿了",finding:"登入頁有回應。",action:"請對方再登入看看"};
  const view = {parts:["HTTP 403 權限不足"], completion:"complete"};
  const brief = replyBrief(card,view);
  assert.deepEqual(brief, {fact:"登入頁有回應。",step:"請對方再登入看看。"});
  assert.match(replyBrief(card,{...view,progress:{reason:"PERMISSION_REQUIRED"}}).step,/有權限的同事/);
  for(const change of [{source_failed:true},{completion:"length"},{completion:"unconfirmed"},{completion:"content_filter"}])
    assert.equal(replyBrief(card,{...view,...change}).fact,"");
  const history = {history_labels:["OLD-7"]};
  assert.match(replyBrief({ ...card,needsReview:true },history).fact,/原因不一定一樣/);
  assert.deepEqual(replyBrief(card,history),brief);
});
function ticket(id = "RPT-305", kind = "review") {
  return {
    id, title:"報表匯出失敗", opened:now - 300, updated:now - 60, source_version:"v1",
    assignee:"demo", severity:2, closed:false, alert:kind === "alert", changed:false, unlisted:false,
    signal:{origin:kind === "alert" ? "Uptime Kuma" : "Jira", owner:id},
    observation:{since:0}, sessions:{},
    review:{revision:2, at:0, reason:"", draft:""},
    prompt:{kind, updated:now - 60, revision:2, severity:2, until:0},
  };
}
function board(...cases) {
  return {
    model:{enabled:true, company:true, cloud_chat:true, initial_queue:[], queued:[]},
    assignments:{state:"ready", at:now, count:cases.filter(c => !c.alert).length},
    cases:Object.fromEntries(cases.map(c => [c.id, c])),
  };
}
function result(c) {
  const turn = {
    time:now - 20, chat_message:4, answer:"## 匯出進度\n**排程已完成**，仍缺下載連結。",
    evidence:["Jira " + c.id + " · 報表狀態", "MCP OpenCode · 工作成功"],
    advice:{next:"1. 查看下載權限\n2. 核對帳號", gap:"尚無操作紀錄"},
  };
  c.sessions.standard = {state:"done", turns:[turn]};
  return turn;
}

test("classify by who acts next, never by the number of receipts or the auto preference", () => {
  assert.deepEqual(shiftLabels, {mine:"待我處理", ai:"AI 調查中", waiting:"等待回覆", done:"已完成"});
  const c = ticket("BILL-7","start"), b = board(c);
  const view = () => shiftCard(b,c,now);
  b.config = {auto:true};
  b.model.queued = [{question:"重新調查", sent:{cases:[c.id]}}];
  assert.equal(view().status,"mine");
  b.model.initial_queue = ["OTHER-10",c.id];
  assert.equal(view().status,"ai");
  assert.match(view().system,/排入初查/);
  c.sessions.standard = {state:"running", generation:2, turns:[]};
  b.model.executing = [c.id,1];
  assert.match(view().system,/排入調查/);
  b.model.executing = [c.id,2];
  assert.match(view().system,/正在調查/);
  for (const state of ["cancelled","blocked","interrupted","timeout"]) {
    c.sessions.standard.state = state;
    assert.equal(view().status,"mine");
    assert.match(view().action,/重新調查/);
  }
  c.unlisted = true;
  assert.match(view().action,/核對 Jira 指派/);
  c.unlisted = false;
  c.closed = true;
  assert.equal(view().status,"done");
});

test("only explicit visible incident membership can share a running investigation", () => {
  const root = ticket("SVC-51"), peer = ticket("SVC-52");
  const b = board(root,peer);
  b.unified = true;
  root.sessions.standard = {state:"running", generation:1, turns:[]};
  assert.equal(shiftCard(b,peer,now).status,"mine");
  peer.signal.owner = root.id;
  assert.equal(shiftCard(b,peer,now).status,"ai");
  peer.sessions.standard = {state:"blocked", turns:[]};
  assert.equal(shiftCard(b,peer,now).status,"mine");
  delete peer.sessions.standard;
  root.assignee = "other";
  assert.equal(shiftCard(b,peer,now).status,"mine");
});

test("critical alarms always need an operator, including during a running job or source gap", () => {
  const alarm = ticket("KUMA-7","alert"), b = board(alarm);
  alarm.sessions.standard = {state:"running", generation:3, turns:[]};
  assert.equal(shiftCard(b,alarm,now).status,"ai");
  alarm.severity = 3;
  const active = shiftCard(b,alarm,now);
  assert.equal(active.status,"mine");
  assert.equal(active.urgent,true);
  assert.match(active.action,/告警/);
  b.monitor_error = "unavailable";
  assert.equal(shiftCard(b,alarm,now).urgent,true);
  alarm.closed = true;
  assert.equal(shiftCard(b,alarm,now).urgent,false);
  assert.equal(shiftCard(b,alarm,now).status,"done");
});

test("source-only work, observation, scheduled comparisons and paused dispatch do not invent AI work", () => {
  const c = ticket("BILL-8","start"), a = ticket("ALERT-8","alert");
  const b = board(c,a);
  b.model.initial_paused = true;
  assert.match(shiftCard(b,c,now).system,/暫停/);
  b.model.cloud_chat = false;
  c.sessions.standard = {state:"running", generation:5};
  assert.equal(shiftCard(b,c,now).status,"mine");
  assert.match(shiftCard(b,c,now).system,/來源摘要/);
  a.observation.since = now - 1;
  assert.match(shiftCard(b,a,now).system,/巡檢/);
  a.observation.since = 0;
  a.source_check = "tracked";
  assert.match(shiftCard(b,a,now).system,/定時追蹤/);
  a.source_check = "retry";
  assert.match(shiftCard(b,a,now).action,/重新調查/);
  a.source_check = undefined;
  a.severity = 0;
  assert.match(shiftCard(b,a,now).action,/監控來源/);
  b.model.cloud_chat = true;
  a.severity = 3;
  a.kuma_id = 8;
  b.kuma = {interval:60};
  b.sample = now;
  const turn = result(a);
  turn.evidence = ["Uptime Kuma ALERT-8 · 報表狀態"];
  turn.answer = "監控回報逾時";
  const card = shiftCard(b,a,now);
  assert.match(card.action,/立即/);
  assert.match(card.system,/監控回報逾時/);
  b.sample = now - 126;
  assert.doesNotMatch(shiftCard(b,a,now).system,/監控回報逾時/);
});

test("only a current reviewed draft offers a reply, never a delivery receipt", () => {
  const c = ticket("DL-22","draft"), b = board(c);
  const view = () => shiftCard(b,c,now);
  c.review.at = now - 30;
  c.review.draft = "草稿內文";
  assert.equal(view().status,"mine");
  assert.match(view().action,/核對草稿/);
  assert.match(view().system,/尚未送出/);
  assert.doesNotMatch(JSON.stringify(view()),/草稿內文/);
  c.reply_base = "v0";
  assert.match(view().action,/是否已回覆/);
  delete c.reply_base;
  c.prompt.until = now + 60;
  assert.equal(view().status,"mine");
  assert.match(view().system,/提醒/);
  c.prompt.until = 0;
  c.review.revision++;
  assert.doesNotMatch(view().action,/核對草稿/);
  c.prompt.revision++;
  for (const snapshot of [{state:"ready",at:now-91},{state:"partial",at:now}]) {
    Object.assign(b.assignments,snapshot);
    assert.match(view().system,/來源/);
    assert.doesNotMatch(view().action,/回覆/);
  }
});

test("a future registration waits, a due reminder or a new comment returns to the operator", () => {
  const c = ticket("DL-23","follow_up"), b = board(c);
  const view = () => shiftCard(b,c,now);
  c.prompt.until = now + 60;
  c.contact = {at:now-30, next:c.prompt.until};
  assert.equal(view().status,"waiting");
  assert.match(view().action,/再確認/);
  assert.doesNotMatch(view().system,/已送達/);
  c.contact.next = c.prompt.until = now;
  assert.equal(view().status,"mine");
  c.contact.next = c.prompt.until = 0;
  assert.match(view().system,/已到/);
  c.contact.next = null;
  c.changed = true;
  c.prompt.kind = "retry";
  c.updated = now-10;
  c.source_version = "v2";
  c.reply_comment = {from:"v1",through:"v2",registered:c.contact.at,at:now-11};
  assert.match(view().action,/新留言/);
  assert.doesNotMatch(view().system,/User/);
  delete c.reply_comment;
  c.updated = now-5;
  c.source_version = String(c.updated);
  c.assignment_comment = {from:now-10,through:c.updated,at:now-6,received:now,prior_registration:c.contact.at};
  assert.match(view().action,/新留言/);
  c.assignment_comment.prior_registration--;
  assert.doesNotMatch(view().action,/新留言/);
  c.assignment_comment.prior_registration++;
  c.sessions.standard = {state:"running",generation:5,turns:[]};
  assert.equal(view().status,"ai");
  b.jira_error = "offline";
  assert.equal(view().status,"mine");
  assert.doesNotMatch(view().action,/新留言/);
});

test("preview only current single-ticket findings, no stale or mixed text, edits or SOP answers", () => {
  const c = ticket(), b = board(c);
  const turn = result(c);
  c.sessions.standard.turns.push({time:now-1,sop:true,answer:"手冊內容"});
  const before = structuredClone(b);
  const view = () => shiftCard(b,c,now);
  assert.equal(view().action,"查看下載權限");
  assert.match(view().system,/排程已完成，仍缺下載連結。/);
  assert.doesNotMatch(JSON.stringify(view()),/手冊內容|工作成功|尚無操作紀錄|\*\*|\\n/);
  assert.deepEqual(b,before);
  for (const evidence of [[],["MCP OpenCode · 外部狀態"],[...turn.evidence,"Jira OTHER-1 · 其他資料"]]) {
    const clone = structuredClone(c);
    clone.sessions.standard.turns[0].evidence = evidence;
    assert.doesNotMatch(JSON.stringify(shiftCard(board(clone),clone,now)),/排程已完成|查看下載權限/);
  }
  turn.time = c.updated - 1;
  assert.doesNotMatch(view().system,/排程已完成/);
  turn.time = now-20;
  c.changed = true;
  assert.doesNotMatch(view().action,/查看下載權限/);
  c.changed = false;
  turn.answer = "服務已恢復，" + "仍須核對".repeat(20);
  turn.advice.next = "公開回覆\n前先確認是否已修復。";
  assert.doesNotMatch(view().system,/已恢復/);
  assert.doesNotMatch(view().action,/公開回覆/);
});

test("complete automatic replies ask about service status, never about a model-suggested step", () => {
  const c = ticket(), b = board(c), turn = result(c);
  turn.automatic = true;
  const session = c.sessions.standard;
  session.agent_dispatch = true;
  const view = () => shiftCard(b,c,now);
  const expected = "有回覆草稿了";
  b.model.initial_replies = [c.id];
  assert.equal(view().system, expected);
  assert.equal(view().action, "先確認對方現在能不能正常使用");
  assert.equal(view().finding, "排程已完成，仍缺下載連結。");
  session.state = "received";
  session.turns = [];
  assert.equal(view().system, expected);
  assert.equal(view().finding, undefined);
  b.model.initial_replies = ["OTHER-12"];
  assert.notEqual(view().system, expected);
  b.model.initial_replies = [c.id];
  for (const state of ["running","cancelled","interrupted","blocked"]) {
    session.state = state;
    assert.notEqual(view().system, expected);
  }
  session.state = "received";
  c.changed = true;
  assert.notEqual(view().system, expected);
  c.changed = false;
  b.model.questions = {[c.id]:{queued:false}};
  assert.equal(view().system, "等待人工補充");
  delete b.model.questions;
  b.assignments.at = now - 100;
  assert.notEqual(view().system, expected);
});

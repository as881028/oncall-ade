const assert = require("node:assert/strict");
const {test} = require("node:test");
const {caseStatus, sameIncident} = require("../apps/desktop/src/caseStatus.ts");
const {statusQueries} = require("../apps/desktop/src/returnStatus.ts");

const item = (id, owner = id, alert = false) => ({
  id, title:"付款異常", signal:{owner, origin:alert ? "Kuma" : "Jira"}, service:"payment",
  alert, closed:false, assignee:"demo", severity:2, updated:12, observation:{since:0}, sessions:{},
  review:{reason:"查證來源仍有未解除告警。", revision:1, at:0, draft:""},
});
const board = (...items) => ({
  model:{enabled:true, reset_at:0}, unified:true, cases:Object.fromEntries(items.map(c => [c.id,c])),
});
const done = () => ({state:"done", turns:[
  {time:14, evidence:["限定原查證檢視"], answer:"不作為狀態"},
  {time:18, sop:true, evidence:["手冊"]},
]});

test("a shared check can finish while the alert is active and a recovered alert still needs ticket review", () => {
  const root = item("A","A",true), ticket = item("T","A");
  root.sessions.standard = done();
  const b = board(root,ticket,item("unrelated"));
  const old = structuredClone(b);
  const active = caseStatus(b,"T",20);
  assert.equal(active.main.progress,undefined);
  assert.equal(active.main.label,ticket.review.reason);
  assert.equal(active.related.length,1);
  assert.equal(active.related[0].label,"告警未解除");
  assert.equal(active.related[0].role,"共用調查");
  assert.deepEqual(active.related[0].progress,{label:"查證完成",at:14});
  assert.doesNotMatch(JSON.stringify(active),/限定原查證檢視|手冊|不作為狀態/);
  assert.deepEqual(b,old);
  root.closed = true;
  ticket.review.reason = "";
  ticket.prompt = {kind:"review", revision:1, updated:12, severity:2, until:0};
  const restored = caseStatus(b,"A",21);
  assert.equal(restored.main.label,"告警已解除");
  assert.deepEqual(restored.related.map(x => [x.id,x.label]),[["T","待人工覆核"]]);
  assert.equal(caseStatus(b,"T",21).main.label,"待人工覆核");
  ticket.closed = true;
  assert.deepEqual(caseStatus(b,"A",22).related,[]);
  assert.equal(caseStatus(b,"T",22).main.label,"工單已結束");
});

test("a ticket's own investigation stays separate from its alert and prior results", () => {
  const ticket = item("T","A"), root = item("A","A",true);
  const b = board(ticket,root);
  root.sessions.standard = done();
  for (const [state,label] of Object.entries({running:"查證中", blocked:"查證受阻",
      interrupted:"查證已中斷", cancelled:"查證已取消"})) {
    ticket.sessions.standard = {...done(), state};
    const status = caseStatus(b,"T",20);
    assert.deepEqual(status.main.progress,{label});
    assert.equal(status.related[0].role,"關聯告警");
    assert.equal(status.related[0].progress.label,"查證完成");
  }
  ticket.sessions.standard = done();
  ticket.changed = true;
  assert.match(caseStatus(b,"T",21).main.progress.label,/待核對/);
  ticket.sessions.standard.turns.push({time:21,evidence:[]});
  assert.equal(caseStatus(b,"T",22).main.progress.label,"尚無查證依據");
});

test("the root must be visible, listed and current even if two other members agree on the old ID", () => {
  const root = item("PRIVATE"), a = item("A","PRIVATE",true), t = item("T","PRIVATE");
  const b = board(root,a,t,item("OTHER"));
  assert.equal(sameIncident(b,["T","A","PRIVATE"]),true);
  for (const override of [{assignee:"other"}, {unlisted:true}, {signal:{owner:"OTHER"}}]) {
    b.cases.PRIVATE = {...root,...override};
    assert.equal(sameIncident(b,["T","PRIVATE"]),false);
    const status = caseStatus(b,"T",20);
    assert.equal(status.unavailable,true);
    assert.deepEqual(status.related,[]);
    assert.doesNotMatch(JSON.stringify(status),/PRIVATE|OTHER/);
  }
  delete b.cases.PRIVATE;
  assert.equal(sameIncident(b,["T","A"]),false);
  assert.equal(caseStatus(b,"T",21).unavailable,true);
  t.signal.owner = "OTHER";
  assert.deepEqual(caseStatus(b,"T",22).related.map(x=>x.id),["OTHER"]);
  b.unified = false;
  assert.deepEqual(caseStatus(b,"T",22).related,[]);
});

test("no implicit match by service, no hidden tickets and no reuse of a previous approval during a gap", () => {
  const root = item("A","A",true), t = item("T","A");
  root.closed = true;
  t.review = {at:25,reason:"",revision:2,draft:"private draft"};
  t.prompt = {kind:"draft",revision:2,updated:12,severity:2,until:0};
  const b = board(root,t,item("SAME"),{...item("H","A"),assignee:"other"},{...item("U","A"),unlisted:true});
  const list = () => caseStatus(b,"A",30).related;
  assert.deepEqual(list().map(x=>x.id),["T"]);
  assert.equal(list()[0].label,"核對轉回草稿");
  assert.doesNotMatch(JSON.stringify(list()),/private draft/);
  t.reply_base = "earlier";
  assert.match(list()[0].label,/是否已回覆/);
  b.jira_error = "internal";
  assert.equal(list()[0].label,"來源待確認");
  assert.equal(caseStatus(b,"T",30).gap,true);
  t.prompt.kind = "follow_up";
  t.contact = {at:29, next:120};
  assert.equal(list()[0].label,"等待更新");
  t.assignee = "other";
  assert.equal(caseStatus(b,"T",30),undefined);
  assert.deepEqual(list(),[]);
});

test("status and return queries have independent lifetimes and invalid references have no card", () => {
  const b = board(item("T"),item("A","A",true),{...item("H"),assignee:"other"});
  b.agent = {messages:[["T"],["A"],["T"],["A","T"],["MISSING"],["H"],[]]
    .map((topics,i)=>({number:i+1,topics,case_status:true}))};
  b.agent.messages.push({number:8,topics:["T"],return_status:true});
  const index = () => statusQueries(b,"case_status");
  assert.deepEqual([...index().visible.keys()],[1,2,3]);
  assert.deepEqual([...index().latest],[["T",3],["A",2]]);
  assert.deepEqual([...statusQueries(b).latest],[["T",8]]);
  b.model.reset_at = 2;
  assert.deepEqual([...index().latest],[["T",3]]);
  b.model.enabled = false;
  assert.equal(index().latest.size,0);
  assert.equal(caseStatus(b,"T",30),undefined);
});

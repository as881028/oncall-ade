const assert = require("node:assert/strict");
const {test} = require("node:test");
const {caseStatus, sameIncident, investigations} = require("../apps/desktop/src/caseStatus.ts");
const {statusQueries} = require("../apps/desktop/src/returnStatus.ts");

const item = (id, owner = id, alert = false) => ({
  id, title:"付款異常", signal:{owner, origin:alert ? "Kuma" : "Jira"}, service:"payment",
  alert, closed:false, assignee:"demo", severity:2, updated:12, observation:{since:0}, sessions:{},
  review:{reason:"查證來源仍有未解除告警。", revision:1, at:0, draft:""},
});
const board = (...items) => ({
  model:{enabled:true, reset_at:0}, unified:true, cases:Object.fromEntries(items.map(c => [c.id,c])),
});
const running = (started, generation) => ({state:"running", started, generation,
  question:"不帶入追問", draft:"不帶入草稿", turns:[{answer:"不帶入結論"}]});

test("one live worker, an older queued case, and two linked tickets never count as four jobs", () => {
  const alert = item("ALERT","ALERT",true), own = item("OWN","ALERT");
  const b = board(own, item("T2","ALERT"), alert, item("T1","ALERT"), item("IDLE"));
  alert.sessions.standard = running(10,3);
  own.sessions.standard = running(9,2);
  b.model.executing = ["ALERT",3];
  b.model.question = "正在查其他內容";
  b.model.follows = {IDLE:{next:12}};
  b.cases.IDLE.sessions.personal = running(8,1);
  const original = structuredClone(b);
  const rows = investigations(b);
  assert.deepEqual(rows.map(r => [r.id, r.executing, r.shared.map(c => c.id)]),
    [["ALERT", true, ["T1","T2"]], ["OWN", false, []]]);
  assert.doesNotMatch(JSON.stringify(rows), /不帶入|IDLE|正在查其他內容/);
  assert.deepEqual(b, original);
  for (const worker of [["ALERT",2],["OWN",3],undefined]) {
    b.model.executing = worker;
    assert.deepEqual(investigations(b).map(r => [r.id,r.executing]), [["OWN",false],["ALERT",false]]);
  }
  b.unified = false;
  assert.ok(investigations(b).every(r => !r.shared.length));
  b.model.enabled = false;
  assert.deepEqual(investigations(b), []);
});

test("the selected ticket alone can answer a follow-up from its current registration", () => {
  const root = item("MON","MON",true), c = item("PAY","MON"), b = board(root,c);
  const progress = () => caseStatus(b,"PAY",30).reply;
  c.reply_base = "own-comment";
  assert.equal(progress().state,"missing");
  delete c.reply_base;
  c.contact = {at:11, next:100};
  c.prompt = {kind:"follow_up", until:100};
  assert.equal(progress().state,"waiting");
  assert.match(progress().text,/無法確認/);
  c.contact.next = c.prompt.until = 0;
  assert.equal(progress().state,"due");
  assert.match(progress().text,/無法確認/);
  c.contact.next = null;
  c.prompt = {kind:"retry",until:0};
  c.updated = 25;
  c.changed = true;
  c.source_version = "latest";
  assert.equal(progress().state,"changed");
  assert.match(progress().text,/無法確認/);
  c.reply_comment = {registered:11,at:18,from:"previous",through:c.source_version};
  const before = structuredClone(b);
  assert.equal(progress().state,"comment");
  assert.equal(progress().at,18);
  assert.match(progress().text,/其他人新增公開留言/);
  assert.doesNotMatch(progress().text,/報單人|已解決|沒有人/);
  assert.equal(caseStatus(b,"MON",30).reply,undefined);
  assert.doesNotMatch(JSON.stringify(caseStatus(b,"MON",30).related),/公開留言|previous|latest/);
  assert.deepEqual(b,before);
});

test("no stale comment, registration, or negative inference after a gap, replay or reassignment", () => {
  const c = {...item("T"),changed:true,source_version:"r2",updated:26,
    contact:{at:10,next:null},reply_comment:{from:"r1",through:"r2",registered:10,at:20}};
  const b = board(c);
  const current = () => caseStatus(b,"T",25)?.reply;
  assert.equal(current().state,"comment");
  b.jira_error = "gap";
  assert.equal(current().state,"gap");
  assert.equal(current().at,undefined);
  b.jira_error = "";
  c.unlisted = true;
  assert.equal(current().state,"unlisted");
  c.unlisted = false;
  c.reply_comment.at = 26;
  assert.equal(current().state,"changed");
  c.reply_comment.at = 20;
  c.contact.at++;
  assert.equal(current().state,"changed");
  c.changed = false;
  assert.equal(current().state,"unknown");
  c.closed = true;
  assert.equal(current(),undefined);
  c.closed = false;
  c.contact.at = 28;
  assert.equal(current().state,"missing");
  c.contact.at = 10;
  b.cases.alias = c;
  b.agent = {messages:[{case_status:true,topics:["alias"],number:1}]};
  assert.equal(caseStatus(b,"alias",30),undefined);
  assert.equal(statusQueries(b,"case_status").visible.size,0);
  c.assignee = "other";
  assert.equal(caseStatus(b,"T",30),undefined);
});

test("a status card distinguishes a shared queue entry from the actual executing generation", () => {
  const alert = item("A","A",true), ticket = item("B","A"), other = item("C");
  const b = board(alert,ticket,other);
  alert.sessions.standard = running(10,2);
  other.sessions.standard = running(11,3);
  for (const worker of [undefined, ["C",3], ["A",1], ["A",2]]) {
    b.model.executing = worker;
    const status = caseStatus(b,"B",20);
    const label = worker?.[0] === "A" && worker[1] === 2 ? "查證執行中" : "等待執行";
    assert.equal(status.main.progress,undefined);
    assert.equal(status.related[0].role,"共用調查");
    assert.equal(status.related[0].progress.label,label);
    assert.equal(status.related[0].label,label);
    assert.equal(caseStatus(b,"C",20).main.progress.label,worker?.[0] === "C" ? "查證執行中" : "等待執行");
  }
});

test("cancelled, complete, blocked and interrupted cases never reappear as shared work", () => {
  const root = item("ROOT"), child = item("CHILD","ROOT");
  const b = board(root, child);
  root.sessions.standard = running(20,4);
  child.sessions.standard = running(25,5);
  for (const state of ["cancelled","done","blocked","interrupted"]) {
    child.sessions.standard.state = state;
    assert.deepEqual(investigations(b).map(r => [r.id, r.shared]), [["ROOT",[]]]);
    root.sessions.standard.state = state;
    assert.deepEqual(investigations(b), []);
    root.sessions.standard.state = "running";
  }
});

test("a reassigned or missing root cannot expose its number through a live related case", () => {
  const root = item("PRIVATE"), child = item("CHILD","PRIVATE"), other = item("OTHER","PRIVATE");
  root.title = "隱藏標題";
  root.sessions.standard = running(10,2);
  other.sessions.standard = running(12,3);
  const b = board(root, child, other);
  for (const change of [{assignee:"other"}, {unlisted:true}, {closed:true}, null]) {
    if (change) b.cases.PRIVATE = {...root, ...change};
    else delete b.cases.PRIVATE;
    const rows = investigations(b);
    assert.deepEqual(rows.map(r => r.id), ["OTHER"]);
    assert.doesNotMatch(JSON.stringify(rows), /PRIVATE|隱藏標題|CHILD/);
  }
  b.cases.PRIVATE = root;
  for (const change of [{assignee:"other"}, {closed:true}, {unlisted:true}, {signal:{owner:"NEW"}}]) {
    b.cases.CHILD = {...child, ...change};
    assert.ok(investigations(b).every(r => !r.shared.length));
  }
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


test("an assignment comment is neither a reply receipt nor proof of who sent it", () => {
  const {taskTitle} = require("../apps/desktop/src/dailyReplies.ts");
  const c = item("PAY"), b = board(c);
  b.model.company = true;
  b.assignments = {state:"ready",count:1,at:30};
  Object.assign(c, {opened:2, updated:18, source_version:"18", changed:true,
    assignment_comment:{from:12, through:18, at:15, received:29, prior_turns:0}});
  const progress = () => caseStatus(b,"PAY",30).reply;
  assert.equal(progress().at, 15);
  assert.match(progress().text,/其他人新增公開留言/);
  assert.doesNotMatch(progress().text,/User|登記回覆後/);
  assert.match(taskTitle(c,false),/其他人新增公開留言/);
  assert.equal(taskTitle(c,true),c.title);
  for (const fields of [{source_version:"19"},{closed:true},{unlisted:true},{alert:true},
    {contact:{at:14,next:null}},{signal:{origin:"GitLab"}},{assignee:"hidden"}]) {
    assert.equal(taskTitle({...c,...fields},false),c.title);
  }
  for (const at of [12,19,15.5]) {
    assert.equal(taskTitle({...c,assignment_comment:{...c.assignment_comment,at}},false),c.title);
  }
  b.jira_error = "offline";
  assert.equal(progress().state, "gap");
});

test("a second public comment retains the event time after an earlier reply wait ends", () => {
  const {taskTitle} = require("../apps/desktop/src/dailyReplies.ts");
  const c = item("PAY"), b = board(c);
  b.model.company = true;
  b.assignments = {state:"ready",count:1,at:30};
  Object.assign(c, {opened:2, updated:18, source_version:"18", changed:true,
    contact:{at:10,next:null},
    assignment_comment:{from:12, through:18, at:15, received:29, prior_turns:1, prior_registration:10}});
  const progress = () => caseStatus(b,c.id,30).reply;
  assert.equal(progress().at,15);
  assert.equal(progress().state,"assignment");
  assert.match(progress().text,/其他人新增公開留言/);
  assert.doesNotMatch(progress().text,/User|登記回覆後/);
  assert.match(taskTitle(c,false),/其他人新增公開留言/);
  for (const contact of [undefined,{at:9,next:null},{at:10,next:0},{at:10,next:35}]) {
    assert.equal(taskTitle({...c,contact},false),c.title);
  }
});

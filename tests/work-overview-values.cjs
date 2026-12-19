const assert = require("node:assert/strict");
const {test} = require("node:test");
const {overviewPage, overviewCounts, isOverview, numberedPage, numberedDraft, numberedPreview, nextOverviewTask} = require("../apps/desktop/src/workOverview.ts");

const ticket = (id, kind="review", until=0) => ({
  id, title:"服務回報", assignee:"demo", closed:false, changed:false, unlisted:false, alert:kind==="alert",
  severity:2, updated:80, observation:{since:0}, sessions:{},
  review:{revision:3, reason:"", draft:kind==="draft" ? "確認內容" : "", at:kind==="draft" ? 84 : 0},
  prompt:{kind, updated:80, revision:3, severity:2, until},
  contact:kind==="follow_up" ? {at:81, next:until} : undefined,
});
const board = (...items) => ({model:{enabled:true}, cases:Object.fromEntries(items.map(c => [c.id, c]))});
const snapshot = (ids, kind="review") => ({
  page:["open",1], pages:2, topics:ids, text:"建議轉回，尚未送出 · 15 分鐘後提醒",
  page_state:{total:10+ids.length, gap:false, restarted:false, opening:false, rows:ids.map(id => ({
    id, kind, revision:3, updated:kind==="alert" ? 0 : 80, state:"", severity:2, until:0,
    observing:false, own:false, unlisted:false, changed:false,
  }))},
});

test("continue in the original page order, wrap once and skip work already visited until a new event", () => {
  const b = board(ticket("B"), ticket("A"), ticket("C"), ticket("NEW","retry"));
  const m = snapshot(["C","B","A"]);
  b.cases.A.severity = 5;
  b.cases.A.prompt.severity = 5;
  b.cases.B.update = {seq:7};
  const original = structuredClone({b,m});
  const seen = new Map();
  const next = id => nextOverviewTask(b,m,id,seen,90);
  assert.equal(next("C").id, "B");
  assert.equal(next("B").id, "A");
  seen.set("B", 7);
  assert.equal(next("A").id, "C");
  seen.set("A", 0);
  assert.equal(next("C"), undefined);
  assert.deepEqual({b,m}, original);
  delete b.cases.B.update;
  assert.equal(next("C"), undefined);
  b.cases.B.update = {seq:8};
  b.cases.B.changed = true;
  b.cases.B.prompt.kind = "retry";
  assert.equal(next("C").id, "B");
  assert.equal(next("C").label, "需要重新查證");
  assert.ok(next("C").reopened);
  assert.deepEqual([...seen], [["B",7],["A",0]]);
});

test("only active work on a visible overview can be offered", () => {
  const b = board(ticket("A"), ticket("B"), ticket("C"), ticket("D"));
  const m = snapshot(["A","B","C"]);
  const next = (msg=m, id="A") => nextOverviewTask(b,msg,id,new Map(),90);
  assert.equal(next({...m,page_state:undefined}).id, "B");
  assert.equal(next({...m,daily_start:8}).id, "B");
  assert.equal(next({...m,page:["changes",0],through:3}), undefined);
  assert.equal(next({...m,topics:["C","B","A"]}), undefined);
  assert.equal(next({...m,page_owners:["X"]}), undefined);
  assert.equal(next({...m,sent:{cases:["X"]}}), undefined);
  assert.equal(next(m,"D"), undefined);
  b.cases.C.assignee = "other";
  assert.equal(next(), undefined);
  b.cases.C.assignee = "demo";
  for (const change of [
    {closed:true}, {prompt:undefined}, {observation:{since:1}}, {sessions:{standard:{state:"running"}}},
    {source_check:"tracked"}, {source_check:"running"}, {changed:true},
    {prompt:{...b.cases.B.prompt,revision:4}}, {prompt:{...b.cases.B.prompt,until:900}},
  ]) {
    b.cases.B = {...ticket("B"), ...change};
    assert.equal(next().id, "C", JSON.stringify(change));
  }
  b.cases.C = ticket("C","follow_up",500);
  assert.equal(next(), undefined);
  b.cases.B = ticket("B","alert");
  assert.equal(next().id, "B");
  b.cases.B.source_check = "retry";
  assert.equal(next().label, "待補查");
});

test("approval, own comment, missing source and follow-up follow the host's live work", () => {
  const b = board(ticket("A"), ticket("B","draft"), ticket("C","follow_up",500));
  const m = snapshot(["A","B","C"]);
  const next = () => nextOverviewTask(b,m,"A",new Map(),90);
  assert.equal(next().label, "核對轉回草稿");
  b.cases.B.reply_base = "before";
  assert.equal(next().label, "請先確認是否已回覆");
  b.jira_error = true;
  assert.equal(next(), undefined);
  b.cases.C = ticket("C","follow_up");
  assert.equal(next().id, "C");
  assert.equal(next().label, "跟進時間已到");
  b.jira_error = false;
  b.cases.B = ticket("B","review");
  assert.equal(next().label, "待人工覆核");
  b.cases.B = ticket("B","check");
  b.cases.B.unlisted = true;
  assert.equal(next().label, "請先核對工單狀態");
});

test("an incomplete, hidden or removed latest page never falls back to an older list", () => {
  const b = board(ticket("A"), ticket("B"), {...ticket("C"), assignee:"other"});
  b.model.reset_at = 0;
  const earlier = {...snapshot(["B","A"]), number:3};
  const page = {...snapshot(["A","B"]), number:5};
  b.agent = {messages:[earlier, page, {number:6, topics:["C"]}]};
  assert.equal(numberedPage(b), page);
  for (const shape of [{page_owners:["C"]}, {sent:{cases:["C"]}}, {topics:["B","A"]}, {topics:["B"]}]) {
    b.agent.messages[1] = {...page,...shape};
    assert.equal(numberedPage(b), undefined);
  }
  b.agent.messages[1] = {...page, page_state:undefined};
  assert.equal(numberedPage(b).number, 5);
  b.cases.B.assignee = "other";
  assert.equal(numberedPage(b), undefined);
  b.cases.B.assignee = "demo";
  b.agent.messages.splice(1,1);
  b.agent.removed_page = 5;
  assert.equal(numberedPage(b), undefined);
  b.agent.messages.push({...page, number:7});
  assert.equal(numberedPage(b).number, 7);
  b.model.reset_at = 7;
  assert.equal(numberedPage(b), undefined);
});

test("the operator can check the single row number and ID before sending or changing lists", () => {
  const page = snapshot(["A","B"]);
  for (const text of ["第二張可以轉回嗎？", "查狀態 第２筆", "第 2 件查轉回狀態"]) {
    assert.equal(numberedPreview(text, page), "第 2 張 · B");
    assert.equal(numberedPreview(text, snapshot(["B","A"])), "第 2 張 · A");
    assert.equal(numberedPreview(text), undefined);
  }
  for (const text of ["第 0 張查狀態", "第十一張查狀態", "第一張及第二張", "查狀態 JOB-1"]) {
    assert.equal(numberedPreview(text, page), undefined);
  }
});

test("numbered drafts stay on their source page until explicit confirmation or removal of the reference", () => {
  const old = {number:7}, current = {number:8};
  for (const text of ["第 ２ 張查狀態", "第二張可以轉回嗎？", "查轉回狀態 第1件", "第十筆查狀態"]) {
    const blocked = numberedDraft(text, undefined);
    assert.equal(numberedDraft(text, current, blocked).page, 0);
    const draft = numberedDraft(text, old);
    assert.equal(numberedDraft(text + "？", current, draft).page, 7);
    assert.equal(numberedDraft(text, current).page, 8);
    assert.deepEqual(numberedDraft("查狀態 JOB-12", current, draft), {text:"查狀態 JOB-12"});
  }
});

test("the original page keeps its positions while the live board gains, closes or reorders work", () => {
  const a = ticket("A"), b = ticket("B"), m = snapshot(["B","A"]);
  const live = board(a,b,ticket("C","start"));
  b.closed = true;
  a.severity = 1;
  const before = structuredClone({live,m});
  const page = overviewPage(live, m, 90);
  assert.deepEqual(page.rows.map(r => r.c.id), ["B","A"]);
  assert.equal(page.original.total, 12);
  assert.equal(page.index, 1);
  assert.equal(page.total, 2);
  assert.equal(page.changed, 2);
  assert.equal(page.rows[0].label,"工單已結束");
  assert.deepEqual(before, {live,m});
});

test("filters use the full visible board while navigation keeps the original IDs", () => {
  const observing = ticket("A","alert");
  observing.observation.since = 5;
  const other = ticket("A2","alert");
  delete other.prompt;
  const b = board(observing,other,ticket("B"),ticket("C","review",150),
    ticket("D","follow_up",190),ticket("E","follow_up",0),ticket("F","retry"),
    {...ticket("H"), assignee:"other"}, {...ticket("X"), closed:true});
  const totals = overviewCounts(b);
  assert.deepEqual(totals.counts, {open:7, alerts:2, tickets:5, attention:3, observing:1, waiting:2, review:2});
  assert.equal(totals.openSummary, "待處理 3 件 · 稍後提醒 1 件 · 等待更新 1 件 · 觀察中 1 件 · 其他未結 1 件");
  assert.equal(totals.followSummary, "等待更新 1 件 · 已到期 1 件");
  const m = snapshot(["B"]);
  for (const [query, command] of Object.entries({open:"工作總覽", alerts:"未結告警", tickets:"未結工單",
      attention:"優先處理", observing:"助手觀察中", waiting:"等待更新", review:"待覆核"})) {
    const p = overviewPage(b, {...m, page:[query, 0]}, 100);
    assert.equal(p.total, totals.counts[query]);
    assert.equal(p.command, command);
  }
  assert.equal(overviewPage(b, {...m, daily_start:0}, 100).command,"每日總結");
  assert.equal(isOverview({...m, page:["changes",0], through:7}),false);
  assert.equal(isOverview({...m, page:["unrecognized",0]}),false);
  assert.equal(isOverview({}),false);
});

test("the displayed draft, own comment, gap, deadline and follow-up all use current authority", () => {
  const c = ticket("A","draft"), m = snapshot(["A"], "draft"), b = board(c);
  const entry = () => overviewPage(b, m, 100).rows[0];
  assert.equal(entry().label,"核對轉回草稿");
  assert.equal(entry().changed, false);
  c.reply_base = "before";
  assert.ok(entry().changed);
  assert.match(entry().label,/是否已回覆/);
  b.kuma = {interval:10};
  b.sample = 74;
  assert.equal(entry().label,"來源待確認");
  b.sample = 75;
  c.review.revision++;
  assert.doesNotMatch(entry().label,/轉回草稿|是否已回覆/);
  b.cases.A = ticket("A","follow_up",140);
  assert.equal(entry().until,140);
  assert.equal(entry().label,"等待更新");
  b.jira_error = "offline";
  assert.equal(entry().until,140);
  assert.equal(overviewPage(b, m, 100).gap,true);
  b.cases.A = ticket("A","follow_up",0);
  assert.equal(entry().label,"跟進時間已到");
  assert.equal(entry().until,0);
});

test("receipt comparison ignores read state and monitor heartbeats, but not a handback or owner change", () => {
  const a = ticket("A","alert"), m = snapshot(["A"],"alert"), b = board(a,ticket("B"));
  a.updated = 98;
  a.update = {seq:8,events:["Assigned"]};
  const entry = () => overviewPage(b, m, 100).rows[0];
  assert.equal(entry().changed, false);
  delete a.update;
  assert.equal(entry().changed, false);
  a.observation.since = 99;
  assert.equal(entry().changed,true);
  assert.equal(entry().label,"助手觀察中");
  m.page_state.rows[0].observing = true;
  a.observation.since = 0;
  assert.ok(entry().changed);
  m.page_state.rows[0].observing = false;
  a.signal = {owner:"B"};
  assert.equal(entry().owner,"B");
  assert.ok(entry().changed);
  b.cases.B.assignee = "other";
  assert.equal(entry().owner,undefined);
  m.page_owners = ["B"];
  assert.equal(overviewPage(b, m, 100),undefined);
});

test("a legacy or inconsistent snapshot cannot claim a change, authorize a draft or expose a hidden page", () => {
  const c = ticket("A","start"), b = board(c);
  for (const page_state of [undefined,snapshot([]).page_state,snapshot(["B"]).page_state]) {
    const p = overviewPage(b,{...snapshot(["A"]),page_state},100);
    assert.equal(p.original,undefined);
    assert.equal(p.changed,0);
    assert.equal(p.rows[0].label,"尚待查證");
    assert.doesNotMatch(JSON.stringify(p), /建議轉回|分鐘後提醒/);
  }
  assert.equal(overviewPage(b,snapshot(["A","MISSING"]),100),undefined);
  c.assignee = "other";
  assert.equal(overviewPage(b,snapshot(["A"]),100),undefined);
});

test("an old empty page reports new work without changing its own number list", () => {
  const m = snapshot([]);
  m.page_state.total = 0;
  const p = overviewPage(board(ticket("NEW")),m,100);
  assert.equal(p.rows.length,0);
  assert.equal(p.total,1);
  assert.equal(p.original.total,0);
});

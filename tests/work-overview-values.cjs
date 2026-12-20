const assert = require("node:assert/strict");
const {test} = require("node:test");
const {overviewPage, overviewCounts, isOverview, numberedPage, numberedDraft, numberedPreview, nextOverviewTask, taskPriority, priorityContext} = require("../apps/desktop/src/workOverview.ts");
const {currentReviewEdits, editReviewText, unfinishedEdits} = require("../apps/desktop/src/reviewEdits.ts");
const {replyDays, taskTitle} = require("../apps/desktop/src/dailyReplies.ts");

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

test("the all-task suggestion ranks only actionable work and explains its actual tie-break", () => {
  const a = ticket("A"), b = ticket("B","retry"), c = ticket("C","review",120);
  a.opened = b.opened = 30;
  b.update = {seq:8};
  c.prompt.severity = c.severity = 4;
  const live = board(c,b,a);
  const first = () => taskPriority(live, 100).pick;
  assert.equal(first().item.id, "B");
  assert.equal(first().reason,"同級優先重查");
  a.prompt.severity = a.severity = 3;
  assert.equal(first().item.id,"A");
  assert.equal(first().reason,"嚴重度較高");
  b.prompt.severity = b.severity = 3;
  b.prompt.kind = "review";
  b.opened = 20;
  assert.equal(first().item.id, "B");
  assert.equal(first().reason, "同順位較早開單");
  a.opened = 20;
  assert.equal(first().reason, "同順位依單號");
  assert.equal(first().item.id, "A");
  b.assignee = "other";
  assert.match(first().reason,/唯一/);
  a.prompt.until = 105;
  assert.equal(first(),undefined);
  assert.equal(taskPriority(live,130).pick,undefined);
  c.prompt.until = 0;
  assert.equal(first().item.id,"C");
  live.model.enabled = false;
  assert.equal(first(),undefined);
});

test("the recommendation, visible unread work and interrupted edits share one row per ticket across pages", () => {
  const rows = Array.from({length: 19}, (_, i) => {
    const c = ticket("U-" + (100 + i), i === 10 ? "draft" : "review");
    c.opened = i;
    if (i > 1) c.update = {seq:20-i};
    return c;
  });
  const b = board(...rows.toReversed());
  b.unified = true;
  rows[8].signal = rows[10].signal = {owner:rows[0].id};
  rows[14].assignee = "other";
  rows[15].closed = true;
  rows[16].sessions.standard = {state:"running"};
  rows[17].observation.since = 70;
  rows[18].prompt.until = 150;
  let edits = new Map();
  for (const i of [0, 1, 10]) edits = editReviewText(edits, rows[i], "暫存文字 " + i);
  const current = () => {
    const priority = taskPriority(b, 100);
    const groups = unfinishedEdits(b, currentReviewEdits(b, edits, 100));
    return {priority, ...priorityContext(priority, groups)};
  };
  const before = structuredClone(b);
  const info = current();
  assert.equal(info.priority.pick.item.id, "U-100");
  assert.equal(info.primaryEdit, "review");
  assert.deepEqual(info.related.map(r => r.item.id), rows.slice(1,14).map(c => c.id));
  assert.equal(info.related.filter(row => row.unread).length, 12);
  assert.equal(info.related[0].edit, "review");
  assert.equal(info.related[0].unread, false);
  assert.equal(info.related[9].edit, "draft");
  assert.equal(info.related[9].unread, true);
  assert.doesNotMatch(JSON.stringify(info), /暫存文字/);
  assert.deepEqual(b, before);
  delete rows[10].update;
  assert.equal(current().related[9].unread, false);
  assert.equal(current().related[9].edit, "draft");
  rows[10].review.revision++;
  assert.ok(!current().related.some(r => r.item.id === "U-110"));
  rows[0].assignee = "other";
  assert.equal(current().priority.pick.item.id,"U-101");
  assert.equal(current().related[0].item.id,"U-102");
});

test("a delayed edit can be resumed without displacing due work, including after an own comment", () => {
  const c = ticket("D","draft",140), a = ticket("A","follow_up"), other = ticket("C","follow_up");
  const live = board(c,a,other);
  c.source_version = "original";
  c.update = {seq:1};
  other.update = {seq:2};
  let edits = editReviewText(new Map(), c, "私人改寫");
  const list = () => {
    edits = currentReviewEdits(live, edits, 100);
    const p = taskPriority(live, 100);
    const {related} = priorityContext(p, unfinishedEdits(live, edits));
    return [p.pick?.item.id,...related.map(r => [r.item.id, r.edit, r.unread])];
  };
  assert.deepEqual(list(), ["A",["C",undefined,true],["D","draft",false]]);
  c.reply_base = "original";
  c.source_version = "comment";
  assert.deepEqual(list(), ["A",["C",undefined,true],["D","check",false]]);
  live.jira_error = "offline";
  assert.deepEqual(list(), ["A",["C",undefined,true]]);
  live.jira_error = "";
  assert.deepEqual(list(), ["A",["C",undefined,true]]);
  c.prompt.until = 0;
  assert.deepEqual(list(), ["A",["C",undefined,true],["D",undefined,true]]);
});

test("stale approvals, hidden aliases, observation and in-flight checks never win", () => {
  const a = ticket("A","draft");
  const live = board(a);
  const first = () => taskPriority(live, 100).pick;
  for (const change of [
    {closed:true}, {assignee:"other"}, {observation:{since:60}}, {source_check:"tracked"},
    {source_check:"running"}, {sessions:{standard:{state:"running"}}},
    {prompt:{...a.prompt, revision:4}}, {review:{...a.review,draft:""}}, {id:"X"},
  ]) {
    live.cases.A = {...a,...change};
    assert.equal(first(),undefined,JSON.stringify(change));
  }
  live.cases.A = {...a, reply_base:"before"};
  const before = structuredClone(live);
  assert.match(first().label, /確認是否已回覆/);
  assert.deepEqual(live, before);
});

test("live priority follows new work and running checks without changing the original page", () => {
  const a = ticket("A"), b = ticket("B");
  a.opened = 30;
  b.opened = 40;
  const live = board(a, b);
  const page = snapshot(["A", "B"]);
  const first = () => taskPriority(live, 100).pick?.item.id;
  assert.equal(first(), "A");
  const urgent = live.cases.NEW = ticket("NEW", "retry");
  urgent.severity = urgent.prompt.severity = 4;
  urgent.opened = 90;
  assert.equal(first(), "NEW");
  assert.equal(nextOverviewTask(live, page, "A", new Map(), 100).id, "B");
  urgent.sessions.standard = {state:"running"};
  assert.equal(first(), "A");
  a.prompt.until = 150;
  assert.equal(first(), "B");
  live.jira_error = "unavailable";
  assert.equal(first(), undefined);
  live.jira_error = "";
  b.assignee = "other";
  assert.equal(first(), undefined);
  urgent.sessions.standard.state = "done";
  assert.equal(first(), "NEW");
});

test("a missed heartbeat suspends priority except for a local due follow-up", () => {
  const a = ticket("A","alert"), due = ticket("B","follow_up");
  const live = {...board(a),kuma:{interval:10},sample:70};
  assert.equal(taskPriority(live,95).pick.item.id, "A");
  assert.equal(taskPriority(live,96).pick, undefined);
  live.cases.B = due;
  const priority = taskPriority(live,96);
  assert.equal(priority.gap,true);
  assert.equal(priority.pick.item.id,"B");
  assert.match(priority.pick.label,/跟進時間已到/);
  due.contact.next = due.prompt.until = 120;
  assert.equal(taskPriority(live,96).pick,undefined);
});

test("an explicit shared investigation does not hide a sibling's own manual review", () => {
  const root = ticket("A","alert"), peer = ticket("T","retry");
  const live = {...board(root,peer),unified:true};
  root.signal = peer.signal = {owner:"A"};
  root.sessions.standard = {state:"running"};
  root.update = {seq:1};
  peer.update = {seq:2};
  assert.equal(taskPriority(live,100).pick,undefined);
  assert.equal(taskPriority(live,100).unread.size,0);
  peer.prompt.kind = "review";
  assert.equal(taskPriority(live,100).pick.item.id,"T");
  assert.deepEqual([...taskPriority(live,100).unread.keys()],["T"]);
  peer.prompt.kind = "retry";
  peer.signal = {owner:"T"};
  assert.equal(taskPriority(live,100).pick.item.id,"T");
});

test("a pending member of a shared recheck is not the next investigation", () => {
  const b = board(ticket("FIRST"), ticket("T","retry"), ticket("A","alert"), ticket("I","retry"));
  b.unified = true;
  b.cases.A.signal = b.cases.T.signal = {owner:"A"};
  b.cases.A.source_check = "running";
  b.cases.A.sessions.standard = {state:"running"};
  b.cases.T.source_check = "pending";
  b.cases.T.changed = true;
  const m = snapshot(["FIRST","T","A","I"]);
  const next = () => nextOverviewTask(b,m,"FIRST",new Map(),100);
  assert.equal(taskPriority(b,100).pick.item.id,"I");
  assert.equal(next()?.id, "I");
  b.cases.A.source_check = "retry";
  b.cases.A.sessions.standard.state = "blocked";
  assert.equal(next()?.id, "A");
  b.cases.A.closed = true;
  b.cases.T.source_check = "retry";
  assert.equal(next()?.id, "T");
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
  assert.deepEqual(totals.counts, {open:7, alerts:2, tickets:5, attention:3, observing:1, waiting:2, review:2, reply_tasks:1});
  assert.equal(totals.openSummary, "待處理 3 件 · 稍後提醒 1 件 · 等待更新 1 件 · 觀察中 1 件 · 其他未結 1 件");
  assert.equal(totals.followSummary, "等待更新 1 件 · 已到期 1 件");
  const m = snapshot(["B"]);
  for (const [query, command] of Object.entries({open:"工作總覽", alerts:"未結告警", tickets:"未結工單",
      attention:"優先處理", observing:"助手觀察中", waiting:"等待更新", review:"待覆核", reply_tasks:"回覆後待辦"})) {
    const p = overviewPage(b, {...m, page:[query, 0]}, 100);
    assert.equal(p.total, totals.counts[query]);
    assert.equal(p.command, command);
  }
  assert.equal(overviewPage(b, {...m, daily_start:0}, 100).command,"每日總結");
  assert.equal(isOverview({...m, page:["changes",0], through:7}),false);
  assert.equal(isOverview({...m, page:["unrecognized",0]}),false);
  assert.equal(isOverview({}),false);
});

test("reply tasks span registration dates, count read work and never add to the task total", () => {
  const start = new Date(2026, 11, 20).getTime() / 1000;
  const due = ticket("DUE", "follow_up");
  due.contact.at = start - 1;
  const changed = {...ticket("EDIT", "retry"), changed:true, contact:{at:start, next:null}};
  const b = board(due, changed, ticket("NEW"));
  const m = {...snapshot(["DUE","EDIT"]), page:["reply_tasks",0]};
  const initial = structuredClone(b);
  const page = overviewPage(b, m, start);
  assert.equal(page.summary, "今天以前登記 1 件 · 今天登記 1 件");
  assert.deepEqual(page.rows.map(r => r.registered), [start - 1, start]);
  assert.deepEqual(page.rows.map(r => r.label), ["跟進時間已到","需要重新查證"]);
  assert.equal(overviewCounts(b, start).counts.attention, 3);
  assert.equal(overviewCounts(b, start).counts.waiting, 1);
  assert.equal(overviewCounts(b, start).counts.reply_tasks, 2);
  assert.deepEqual(b, initial);
  const tomorrow = new Date(2026, 11, 21).getTime() / 1000;
  assert.equal(overviewPage(b, m, tomorrow).summary, "今天以前登記 2 件 · 今天登記 0 件");
  changed.source_check = "retry";
  assert.equal(overviewPage(b, m, tomorrow).rows[1].label, "待補查");
  b.jira_error = "gap";
  assert.equal(overviewPage(b, m, tomorrow).rows[1].label, "來源待確認");
  assert.equal(nextOverviewTask(b, m, "DUE", new Map(), tomorrow), undefined);
  assert.equal(nextOverviewTask(b, m, "EDIT", new Map(), tomorrow).id, "DUE");
});

test("a public comment today reopens yesterday's reply without moving its registration", () => {
  const midnight = new Date(2026, 11, 20).getTime() / 1000;
  const previous = midnight - 300, now = midnight + 60;
  const reply = {...ticket("LAB-9", "retry"), title:"建置異常", changed:true, updated:now,
    signal:{origin:"Jira", owner:"LAB-9"}, source_version:"current", contact:{at:previous, next:null},
    reply_comment:{from:"old", through:"current", registered:previous, at:now}};
  const b = board(reply);
  const before = structuredClone(b);
  assert.equal(replyDays(b, now).has(midnight), false);
  assert.equal(overviewCounts(b, now).earlierReplyTasks, 1);
  const page = overviewPage(b, {...snapshot([reply.id]), page:["reply_tasks",0]}, now);
  assert.equal(page.total, 1);
  assert.equal(page.rows[0].registered, previous);
  assert.equal(taskTitle(page.rows[0].c, page.gap), "其他人新增公開留言 · 建置異常");
  assert.deepEqual(b, before);
  for (const fields of [{assignee:"other"}, {closed:true}, {contact:undefined},
      {contact:{at:now, next:null}}, {source_check:"running"}, {prompt:{kind:"retry",until:now+60}}]) {
    assert.equal(overviewCounts(board({...reply, ...fields}), now).earlierReplyTasks, 0, JSON.stringify(fields));
  }
});

const recheck = id => ({...ticket(id, "retry"), changed:true,
  source_check:"retry", contact:{at:80, next:null}});

test("match the same reply and recovery ticket, including read tasks below the top two", () => {
  const a = recheck("A"), b = recheck("B"), c = recheck("C"), d = recheck("D");
  a.contact = undefined;
  b.source_check = undefined;
  c.update = {seq:3};
  const live = board(a,b,c,d);
  const before = structuredClone(live);
  const p = taskPriority(live,90);
  assert.deepEqual([...p.replyChecks],["C","D"]);
  assert.equal(overviewCounts(live,90).counts.reply_tasks,3);
  assert.equal(p.pick.item.id,"A");
  assert.equal(p.pick.label,"待補查");
  assert.equal(p.unread.get("C"),"回覆後待補查");
  assert.deepEqual(live,before);
  c.severity = 5;
  const promoted = taskPriority(live,90);
  assert.equal(promoted.pick.item.id,"C");
  assert.equal(promoted.pick.label,"回覆後待補查");
  assert.equal(promoted.pick.reason,"嚴重度較高");
});

test("equal counts, similar IDs or a shared owner alone do not imply the same work", () => {
  const one = recheck("TEAM-1"), two = recheck("team-1");
  one.contact = undefined;
  two.source_check = "pending";
  one.signal = two.signal = {owner:one.id};
  const live = {...board(one,two), unified:true};
  assert.equal(overviewCounts(live,90).counts.reply_tasks,1);
  assert.equal(taskPriority(live,90).replyChecks.size,0);
  one.source_check = "pending";
  two.source_check = "retry";
  assert.deepEqual([...taskPriority(live,90).replyChecks],[two.id]);
  one.sessions.standard = {state:"running"};
  assert.equal(taskPriority(live,90).replyChecks.size,0);
});

test("drop an overlap as soon as the task, registration, schedule or source changes", () => {
  const c = recheck("D");
  const live = board(c);
  const matches = () => [...taskPriority(live,90).replyChecks];
  for (const change of [
    {alert:true}, {id:"wrong"}, {closed:true}, {unlisted:true}, {assignee:"other"},
    {source_check:"running"}, {source_check:"tracked"}, {source_check:"pending"}, {source_check:null},
    {sessions:{standard:{state:"running"}}}, {observation:{since:2}}, {contact:null},
    {contact:{at:95, next:null}}, {contact:{at:80, next:150}}, {prompt:{...c.prompt, until:120}},
    {prompt:{...c.prompt, kind:"follow_up"}, contact:{at:80, next:0}},
  ]) {
    live.cases.D = {...c,...change};
    assert.deepEqual(matches(),[],JSON.stringify(change));
  }
  live.cases.D = c;
  assert.deepEqual(matches(),["D"]);
  live.jira_error = "gap";
  assert.deepEqual(matches(),[]);
  delete live.jira_error;
  live.kuma = {interval:5};
  live.sample = 74;
  assert.deepEqual(matches(),[]);
  live.sample = 75;
  c.prompt.kind = "start";
  assert.deepEqual(matches(),["D"]);
  live.model.enabled = false;
  assert.deepEqual(matches(),[]);
});

test("a removed registration cannot re-enter a reply pass as an ordinary draft", () => {
  const b = board(ticket("A","follow_up"), ticket("B","follow_up"));
  const m = {...snapshot(["A","B"],"follow_up"), page:["reply_tasks",0]};
  const next = () => nextOverviewTask(b, m, "A", new Map(), 100);
  assert.equal(next().id, "B");
  b.cases.B = ticket("B","draft");
  assert.equal(next(), undefined);
  const page = overviewPage(b, m, 100);
  assert.equal(page.total, 1);
  assert.ok(page.rows[1].inactive && page.rows[1].changed);
  assert.equal(page.rows[1].registered, undefined);
  assert.equal(page.rows[1].label, "核對轉回草稿");
  assert.equal(nextOverviewTask(b, snapshot(["A","B"]), "A", new Map(), 100).id, "B");
  b.cases.B.contact = {at:100, next:null};
  assert.equal(next().id, "B");
  b.cases.B.assignee = "other";
  assert.equal(next(), undefined);
  assert.equal(overviewPage(b, m, 100), undefined);
});

test("the shortcut excludes ineligible contacts even when an old action is still present", () => {
  const c = {...ticket("A","review"), contact:{at:50, next:null}};
  for (const change of [
    {alert:true}, {closed:true}, {assignee:"other"}, {contact:null}, {contact:{at:0, next:null}},
    {contact:{at:101, next:null}}, {sessions:{standard:{state:"running"}}}, {observation:{since:2}},
    {source_check:"tracked"}, {source_check:"running"}, {prompt:undefined}, {contact:{at:50, next:99}},
    {prompt:{...c.prompt, until:120}}, {prompt:{...c.prompt, kind:"follow_up"}},
  ]) {
    const b = board({...c, ...change});
    assert.equal(overviewCounts(b, 100).counts.reply_tasks, 0, JSON.stringify(change));
  }
  const b = board(c);
  b.cases.alias = c;
  assert.equal(overviewCounts(b,100).counts.reply_tasks, 1);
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

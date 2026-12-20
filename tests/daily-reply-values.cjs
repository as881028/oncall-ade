const {test} = require("node:test");
const assert = require("node:assert/strict");
const {assignmentComment, replyDays, replyPage, replyComment, taskTitle} = require("../apps/desktop/src/dailyReplies.ts");

const start = new Date(2026, 11, 19).getTime() / 1000;
const now = start + 7200;
const ticket = (id, next, at = now, fields = {}) => ({
  id, assignee:"demo", contact:{at, next}, ...fields,
});
const board = (...cases) => ({
  model:{enabled:true}, cases:Object.fromEntries(cases.map(c => [c.id, c])),
});
const ids = day => day.rows.map(r => r.c.id);

test("only a live Jira reason bound to this registration and revision explains an update", () => {
  const proof = {registered:now-10, from:"before", through:"after", at:now-3};
  const current = ticket("T-9", null, proof.registered, {signal:{origin:"Jira"}, changed:true,
    title:"新版本", source_version:"after", updated:now, reply_comment:proof});
  assert.equal(replyComment(current,false),"其他人新增公開留言");
  assert.equal(taskTitle(current,false),"其他人新增公開留言 · 新版本");
  assert.equal(taskTitle(current,true),current.title);
  for (const fields of [
    {assignee:"other"}, {unlisted:true}, {closed:true}, {alert:true}, {changed:false},
    {source_version:"older"}, {signal:{origin:"GitLab"}}, {contact:undefined},
    {contact:{at:now-9,next:null}}, {contact:{at:proof.registered,next:0}},
    {reply_comment:undefined}, {reply_comment:{...proof,at:now+1}},
    {reply_comment:{...proof,at:proof.registered}}, {reply_comment:{...proof,from:"after"}},
  ]) {
    assert.equal(taskTitle({...current,...fields},false),current.title, JSON.stringify(fields));
  }
});

test("a later comment neither moves the registration day nor renews the old reminder", () => {
  const prior = start - 1;
  const proof = {prior_registration:prior, from:prior-10, through:now, at:now-3, received:now};
  const c = ticket("T-9",null,prior,{opened:prior-100, title:"延遲", signal:{origin:"Jira"},
    changed:true, updated:now, source_version:String(now), assignment_comment:proof});
  const days = replyDays(board(c),now);
  assert.equal(days.size,1);
  assert.deepEqual([...days.values()][0].counts,{all:1,due:0,changed:1,waiting:0,closed:0});
  assert.equal(assignmentComment(c,false,now).at,proof.at);
  assert.equal(replyComment(c,false),undefined);
  for (const event of [{at:prior}, {at:prior-1}, {prior_registration:prior-1}, {prior_registration:undefined}]) {
    assert.equal(assignmentComment({...c, assignment_comment:{...proof,...event}},false,now),undefined);
  }
  assert.equal(assignmentComment(c,true,now),undefined);
});

test("only the latest retained registration counts, even with the same owner and title", () => {
  const own = {title:"服務異常", signal:{owner:"K-1"}, reply_base:"comment"};
  const b = board(ticket("T-1", now + 60, start, own), ticket("T-2", null, now, own),
    ticket("T-3", null, now, {...own, contact:undefined, review:{draft:"草稿"}}),
    ticket("T-4", 0, now, {alert:true}), ticket("T-5", 0, now, {assignee:"other"}),
    ticket("T-6", 0, now + 1), ticket("T-7", 0, 0));
  b.cases["T-8"] = ticket("T-9", 0);
  assert.deepEqual(ids(replyDays(b, now).get(start)), ["T-2", "T-1"]);
  b.cases["T-1"].contact = null;
  b.cases["T-2"].assignee = "other";
  assert.equal(replyDays(b, now).size, 0);
  b.model.enabled = false;
  assert.equal(replyDays(b, now + 1).size, 0);
});

test("extending and advancing do not move the original day, re-registering replaces it", () => {
  const c = ticket("T", now + 60, start - 1);
  const b = board(c);
  const old = new Date(2026, 11, 18).getTime() / 1000;
  for (const next of [now + 600, 0, null]) {
    c.contact.next = next;
    const days = replyDays(b, now);
    assert.equal(days.has(start), false);
    assert.equal(days.get(old).rows[0].next, next);
  }
  c.contact = {at:start, next:now + 60};
  const days = replyDays(b, now);
  assert.equal(days.has(old), false);
  assert.deepEqual(ids(days.get(start)), ["T"]);
});

test("the host marks due, a source gap preserves follow-up, and closure overrides the deadline", () => {
  const b = board(ticket("LATE", now + 500), ticket("SOON", now + 300), ticket("POLL", now - 1, start),
    ticket("DUE", 0), ticket("CHECK", null), ticket("CLOSED", 0, start, {closed:true}));
  b.jira_error = "gap";
  const day = replyDays(b, now).get(start);
  assert.deepEqual(day.counts, {all:6, due:1, changed:1, waiting:3, closed:1});
  assert.deepEqual(ids(day), ["DUE", "CHECK", "POLL", "SOON", "LATE", "CLOSED"]);
  assert.deepEqual(ids(replyPage(day, "waiting", 0)), ["POLL", "SOON", "LATE"]);
});

test("filters and page bounds follow changes without mutating the original ticket order", () => {
  const b = board(...Array.from({length:11}, (_, i) => ticket("T-" + i, now + 60 + i)));
  const before = JSON.stringify(b);
  const day = replyDays(b, now).get(start);
  assert.deepEqual(ids(replyPage(day, "waiting", 1)), ["T-10"]);
  assert.deepEqual(replyPage(day, "due", 1), {rows:[], pages:1, index:0});
  assert.equal(JSON.stringify(b), before);
  delete b.cases["T-2"];
  const last = replyPage(replyDays(b, now).get(start), "all", 1);
  assert.equal(last.index, 0);
  assert.equal(last.rows.length, 10);
});

test("local midnight partitions both the 23-hour and the 25-hour day", () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    for (const [month, date, hours] of [[2, 8, 23], [10, 1, 25]]) {
      const first = new Date(2026, month, date).getTime() / 1000;
      const end = new Date(2026, month, date + 1).getTime() / 1000;
      assert.equal(end - first, hours * 3600);
      const b = board(ticket("before", 0, first - 1), ticket("first", 0, first),
        ticket("last", 0, end - 1), ticket("after", 0, end));
      const days = replyDays(b, end);
      assert.deepEqual(ids(days.get(first)), ["last", "first"]);
      assert.deepEqual(ids(days.get(end)), ["after"]);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

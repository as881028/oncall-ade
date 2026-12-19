const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dailyPage } = require("../apps/desktop/src/dailyActivity.ts");

const item = (id, fields = {}) => ({
  id, assignee: "demo", opened: 10, updated: 20, sessions: {},
  title: "相同標題", service: "shared", ...fields,
});
const board = (...items) => ({
  unified: true, cases: Object.fromEntries(items.map(c => [c.id, c])),
});
const day = (...entries) => ({ start: 10, at: 20, entries });
const ref = (index, time = 20, session = "standard") => ({ session, index, time });
const ticket = (id, extra) => item(id, { signal: { origin: "Jira", owner: "AL-1" }, ...extra });
const alert = () => item("AL-1", {
  alert: true, closed: true, signal: { origin: "Uptime Kuma", owner: "AL-1" },
});
const recovery = { id: "AL-1", rounds: [], recovered_at: 20 };

test("the original round survives an SOP lookup and a new investigation in the same second", () => {
  const c = ticket("REV-1", { closed: true, sessions: {
    standard: {turns: [
      {time: 10, sop: true, evidence: ["手冊"]},
      {time: 20, evidence: ["Jira REV-1 · 原始內容 · 完整保留"]},
      {time: 20, evidence: ["Jira REV-1 · 較新內容"]},
    ]},
    personal: {turns: [{time: 10, evidence: []}]},
  }});
  const d = day({id: c.id, rounds: [ref(1), ref(0, 10, "personal")]});
  const [r, p] = dailyPage(board(c), d, 0).rows[0].rounds;
  assert.deepEqual(r.evidence, ["Jira REV-1 · 原始內容 · 完整保留"]);
  assert.deepEqual(p.evidence, []);
  assert.match(p.note, /沒有留存/);
});

test("missing, mismatched, out-of-day and SOP references cannot borrow another round", () => {
  const c = item("REV-1", {sessions: {standard: {turns: [9, 10, 20, 21].map(time =>
    ({time, sop: time === 10, evidence: ["不可顯示"]}))}}});
  const d = day({id: c.id, rounds: [ref(0, 9), ref(1, 10), ref(2, 19), ref(3, 21), ref(4), ref(0, 10, "personal")]});
  const b = { ...board(c), unified: false };
  for (const row of dailyPage(b, d, 0).rows[0].rounds) {
    assert.deepEqual(row.evidence, []);
    assert.match(row.note, /無法核對/);
  }
  d.entries[0].rounds = [ref(2)];
  assert.deepEqual(dailyPage(b, d, 0).rows[0].rounds[0].evidence, ["不可顯示"]);
});

test("source keys require exact visible membership even when the owner or assignment changes", () => {
  const c = alert();
  c.sessions.standard = {turns: [{time: 20, evidence: [
    "Uptime Kuma AL-1 · 當時異常", "Jira REV-1 · 已指派", "Jira REV-10 · 私有",
    "Jira REV-2 · 其他案件", "非來源 · Jira REV-1 · 描述",
  ]}]};
  const hidden = ticket("REV-10", {assignee: "other"});
  const b = board(c, ticket("REV-1"), hidden, ticket("REV-2", {signal: {origin: "Jira", owner: "REV-2"}}));
  const d = day({...recovery, rounds: [ref(0)]}, {id: hidden.id, rounds: []});
  const {rows} = dailyPage(b, d, 0);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].rounds[0].evidence, ["Uptime Kuma AL-1 · 當時異常", "Jira REV-1 · 已指派"]);
  assert.match(rows[0].rounds[0].note, /部分/);
  b.cases["REV-1"].assignee = "another";
  assert.deepEqual(dailyPage(b, d, 0).rows[0].rounds[0].evidence, ["Uptime Kuma AL-1 · 當時異常"]);
});

test("recoveries use explicit links and live ticket status, independent of the original investigation count", () => {
  const c = alert();
  const b = board(c, ticket("OPEN"), ticket("CHECK", {unlisted: true}), ticket("CLOSED", {closed: true}),
    item("DIRECT", {related: "AL-1"}), item("SAME-TITLE"), ticket("OTHER", {assignee: "other"}));
  const row = () => dailyPage(b, day(recovery), 0).rows[0];
  assert.equal(row().recovered, true);
  assert.equal(row().rounds.length, 0);
  assert.deepEqual(row().related.map(t => t.id), ["OPEN", "CHECK", "DIRECT"]);
  assert.equal(row().related[1].unlisted, true);
  b.unified = false;
  assert.deepEqual(row().related.map(t => t.id), ["DIRECT"]);
  c.updated++;
  assert.equal(row().recovered, false);
  assert.deepEqual(row().related, []);
});

test("pagination clamps after a visibility change and an empty snapshot stays empty", () => {
  const items = Array.from({length: 11}, (_, i) => ticket("ID-" + i));
  const d = day(...items.map(c => ({id: c.id, rounds: [ref(0)]})));
  const b = board(...items);
  assert.equal(dailyPage(b, d, 1).rows[0].c.id, "ID-10");
  delete b.cases["ID-0"];
  assert.equal(dailyPage(b, d, 1).index, 0);
  assert.equal(dailyPage(b, d, 1).rows.length, 10);
  assert.deepEqual(dailyPage(b, day(), 0).rows, []);
});

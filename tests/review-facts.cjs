// Synthetic board snapshots. No desktop, profile, worker or external source.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { reviewHistory } = require("../apps/desktop/src/reviewFacts.ts");

const id = "LAB-1", owner = "KUMA-7", other = "LAB-10";
const ticketRow = "Jira LAB-1 · build 1700012345 · stage";
const alertRow = "Uptime Kuma KUMA-7 · probe down";
const privateRow = "Jira LAB-10 · private";
function record(time, evidence, extra = {}) {
  return { time, evidence, question: "請查 LAB-1", answer: "result", ...extra };
}
function chat(extra = {}) {
  return { number: 12, title: "平台", text: "result", topics: [id],
    ...record(102, [ticketRow]), ...extra };
}
function board({ turns = [], alerts = [], messages = [], unified = true, patch = {} } = {}) {
  const item = (key, alert, history) => ({
    id: key, alert, closed: alert, opened: 90, updated: alert ? 104 : 95, assignee: "demo",
    prompt: alert ? undefined : { kind: "review" }, review: { at: 0, reason: "" },
    signal: unified ? { origin: alert ? "Uptime Kuma" : "Jira", owner } : null,
    sessions: history.length ? { standard: { state: "done", turns: history } } : {},
  });
  const c = { ...item(id, false, turns), ...patch };
  const cases = { [id]: c, [other]: item(other, false, []), [owner]: item(owner, true, alerts) };
  return { unified, cases, model: { enabled: true, reset_at: 10 }, agent: { messages } };
}
const read = b => reviewHistory(b, b.cases[id]);

test("last standard investigation skips SOP, preserves exact source data and the worker gap", () => {
  const advice = { gap: "still missing client result", next: "inspect" };
  const facts = read(board({ turns: [record(99, ["old"]), record(100, [ticketRow], { advice }),
    record(101, ["sop.read · text"], { sop: true })] }));
  assert.equal(facts.scope, "ticket");
  assert.equal(facts.id, id);
  assert.equal(facts.time, 100);
  assert.deepEqual(facts.evidence, [ticketRow]);
  assert.equal(facts.gap, advice.gap);
});

test("mixed case session keeps only exact ticket and linked alert keys, drops mixed advice", () => {
  const evidence = [ticketRow, privateRow, alertRow, "Jira LAB-1-old · hidden",
    "Uptime Kuma KUMA-70 · hidden", "Unknown · Jira LAB-1 · hidden"];
  const facts = read(board({ turns: [record(101, evidence, { advice: { gap: "private", next: "x" } })] }));
  assert.deepEqual(facts.evidence, [ticketRow, alertRow]);
  assert.ok(!facts.gap);
  assert.equal(read(board({ turns: [record(101, [privateRow])] })), undefined);
});

test("linked chat needs explicit case scope, visible members and matching evidence", () => {
  const m = chat({ topics: [id, owner], evidence: [ticketRow, alertRow], question: "請查lab-1？" });
  const facts = read(board({ messages: [m] }));
  assert.equal(facts.scope, "linked");
  assert.equal(read(board({ messages: [{ ...m, question: "查ＬＡＢ－１" }] })).scope, "linked");
  assert.deepEqual(facts.evidence, m.evidence);
  for (const change of [{ question: "請查 LAB-10" }, { question: "LAB-1-B" }, { question: "目前呢" },
    { sop: true }, { page: ["open", 1] }, { number: 10 }, { topics: [] }, { evidence: [] },
    { topics: [id, other], evidence: [ticketRow, privateRow] }, { topics: [id, "MISSING"] }]) {
    assert.equal(read(board({ messages: [{ ...m, ...change }] })), undefined, JSON.stringify(change));
  }
  const b = board({ messages: [m] });
  b.cases[owner].signal.owner = "KUMA-8";
  assert.equal(read(b), undefined);
});

test("fallback labels the alert's historical evidence without implying a ticket investigation", () => {
  const b = board({ alerts: [record(97, [alertRow])] });
  const facts = read(b);
  assert.equal(facts.scope, "alert");
  assert.equal(facts.id, owner);
  assert.equal(facts.time, 97);
  assert.deepEqual(facts.evidence, [alertRow]);
  delete b.cases[owner];
  assert.equal(read(b), undefined);
});

test("standalone compares timestamps, favours the case on ties and does not revive obsolete evidence", () => {
  const options = { unified: false, turns: [record(102, ["Harbor · 200"])] };
  const message = chat({ evidence: ["Harbor · 403"] });
  for (const time of [101, 102])
    assert.deepEqual(read(board({ ...options, messages: [{ ...message, time }] })).evidence, ["Harbor · 200"]);
  assert.deepEqual(read(board({ ...options, messages: [{ ...message, time: 103 }] })).evidence, message.evidence);
  assert.equal(read(board({ ...options, turns: [...options.turns, record(104, [])] })), undefined);
  assert.equal(read(board({ unified: false, messages: [{ ...message, topics: [id, other] }] })), undefined);
});

test("current ticket visibility and version override all older evidence", () => {
  for (const patch of [{ changed: true }, { unlisted: true }, { assignee: "other" }])
    assert.equal(read(board({ patch, turns: [record(100, [ticketRow])], messages: [chat()],
      alerts: [record(98, [alertRow])] })), undefined);
});

test("stale or unscoped history never supplies a new confirmation", () => {
  const b = board({ patch: { updated: 105 }, turns: [record(100, [ticketRow])], messages: [chat()] });
  assert.equal(read(b), undefined);
  const old = board({ alerts: [record(91, [alertRow, privateRow], { advice: { gap: "private" } })] });
  assert.equal(read(old).scope, "alert");
  assert.deepEqual(read(old).evidence, [alertRow]);
  assert.ok(!read(old).gap);
  const replaced = board({ turns: [record(99, [ticketRow])],
    messages: [chat({ evidence: [ticketRow, privateRow] })] });
  assert.equal(read(replaced).time, 99);
});

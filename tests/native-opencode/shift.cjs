// One synthetic source timeline, replayed against two isolated OpenCode routes.
// The source timestamps represent the interruption. No human time is measured.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {DatabaseSync} = require("node:sqlite");
const company = require("./company.cjs");

const start = Math.floor(Date.now() / 1000) - 600;
const first = "OPS-401", second = "OPS-402", alarm = "KUMA-1";
const ticket = (id, service, title, at) => ({
  id, service, title, opened: at, updated: at, severity: id === first ? 3 : 4,
  open: true, assigned_to_me: true,
});
const a = ticket(first, "payments", "付款延遲", start);
const b = ticket(second, "orders", "訂單延遲", start + 120);
const update = {...a, updated: start + 600, activity: {
  from: start, through: start + 600, complete: true,
  events: [{kind: "comment_added", actor: "other", verified_actor: true, public: true, created: start + 540}],
}};
const pages = [[a], [a, b], [update, b], [update, b]];
const monitor = [1, 0, 0, 1];
const minimumSamples = [1, 3, 1, 2];
const reading = "checkout 目前狀態異常 (0)";
const question = "請核對最新資料，說明影響範圍與下一步";
const evidence = row => ({
  ticket: row.id + " " + row.title + (row.activity ? "，補件指出付款頁受影響" : ""),
  monitor: row.id + " 監控 " + (row.id === first ? 231 : 608) + "ms",
});

let stateFile, phase, snapshots, samples, calls;
function publish(step) {
  phase = step;
  const rows = Object.fromEntries(pages[phase].map(row => [row.id, evidence(row)]));
  fs.writeFileSync(stateFile + ".tmp", JSON.stringify(rows), {mode: 0o600});
  fs.renameSync(stateFile + ".tmp", stateFile);
}
function begin() {
  snapshots = new Set();
  samples = pages.map(() => 0);
  calls = [];
  publish(0);
}
exports.advance = step => {
  // Each transition needs a receipt. Polls keep returning the same page until then.
  assert.equal(step, 91 + phase, "Unexpected desktop checkpoint");
  assert(snapshots.has(phase), "Missing assignment poll before moving on");
  assert(samples[phase] >= minimumSamples[phase], "Missing monitor samples");
  publish(phase + 1);
};
exports.assignments = (req, res) => company.assignments(req, res, () => {
  snapshots.add(phase);
  return pages[phase];
});
exports.metrics = async (req, res) => {
  assert.equal(req.method, "GET");
  assert.equal(req.headers.authorization, "Bearer fixture-kuma");
  samples[phase]++;
  res.writeHead(200, {"Content-Type": "text/plain"});
  res.end('monitor_status{monitor_id="71",monitor_name="checkout"} ' + monitor[phase] + "\n");
};

// Both routes use the same provider. The completion depends on the current
// MCP reads, never on which application submitted the question.
exports.ticket = (id, [item, metric]) => {
  const row = pages[phase].find(r => r.id === id);
  assert(row, "Not assigned to this operator");
  assert.deepEqual({ticket: item, monitor: metric}, evidence(row));
  calls.push([phase, id]);
  // The synthetic provider supplies the verdict. Neither route should
  // recreate it or turn a changed recommendation into another submission.
  const verdict = row.activity ? "Reject，付款頁仍受影響，暫緩結案"
    : id === first ? "Modify，尚需確認影響時段" : "Adopt，延遲數據與初判相符";
  return {conclusion: item + "，" + metric + "。第一代建議 " + verdict, evidence: [item, metric],
    gaps: ["尚無完整影響人數"], next: row.activity ? "核對付款頁紀錄" : "請確認發生時段"};
};
exports.analysis = (messages, index, tools) => {
  const content = messages[index].content;
  const text = typeof content === "string" ? content : content.map(c => c.text).join("\n");
  if (!text.includes(alarm)) return;
  assert.equal(messages.filter(m => m.role === "user").length, 1);
  assert(!/OPS-40[12]/.test(JSON.stringify(messages)), "Ticket data in monitor session");
  assert(phase === 1 && text.includes(reading), "Missing actual down reading");
  if (!tools) calls.push([phase, alarm]);
  return {conclusion: "結帳探測異常", evidence: [reading], gaps: ["無根因資料"], next: "確認服務狀態"};
};

exports.run = async ({home, port, cli, desktop, started, completed, resumed, key, pids}) => {
  stateFile = pids + ".shift";
  const url = "http://127.0.0.1:" + port;
  // The direct route gets the same event feed. The script acts as the operator
  // and asks once per event, not once per repeated reading.
  async function feed() {
    const res = await fetch(url + "/mcp", {
      method: "POST", headers: {authorization: "Bearer fixture-mcp", "Content-Type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call",
        params: {name: "my_open_tickets", arguments: {}}}),
    });
    const {issues} = (await res.json()).result.structuredContent;
    assert.deepEqual(issues, pages[phase]);
    for (let n = 0; n < minimumSamples[phase]; n++) {
      const result = await fetch(url + "/metrics", {headers: {authorization: "Bearer fixture-kuma"}});
      assert.equal(await result.text(), 'monitor_status{monitor_id="71",monitor_name="checkout"} ' + monitor[phase] + "\n");
    }
  }
  const direct = [];
  async function ask(id, prompt) {
    const output = await cli("run", "--format", "json", id + " " + prompt);
    const events = output.trim().split("\n").map(JSON.parse);
    const last = events.findLast(e => e.type === "text");
    assert(last, "No direct OpenCode result");
    direct.push({id, answer: JSON.parse(last.part.text), session: last.part.sessionID});
  }
  function receipts() {
    assert.deepEqual([...snapshots], [0, 1, 2, 3]);
    assert(minimumSamples.every((min, i) => samples[i] >= min));
    assert.deepEqual(calls.slice().sort(), [[0, first], [1, second], [1, alarm], [3, first]].sort());
    return {calls: calls.slice(), repeatedDownSamples: samples[1], recoverySamples: samples[3]};
  }
  begin();
  await feed();
  await ask(first, "請查此案的現況、限制與下一步");
  exports.advance(91);
  await feed();
  await ask(second, "請查此案的現況、限制與下一步");
  await ask(alarm, "請查監控異常，" + reading);
  exports.advance(92);
  await feed();
  exports.advance(93);
  await feed();
  await ask(first, question);
  const baseline = receipts();
  assert.equal(new Set(direct.map(r => r.session)).size, 4, "Direct session scope changed");
  const original = await cli("export", direct[0].session);

  begin();
  const profile = home + "/profile.json";
  fs.writeFileSync(profile, JSON.stringify({company: {mcp_port: port,
    assigned: {tool: "my_open_tickets", workspace: "native-lab"}}}), {mode: 0o600});
  const output = await desktop({
    ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1", ADE_COMPANY_TEST: "1", ADE_NATIVE_UI: "1",
    ADE_COMPANY_MCP_TOKEN: "fixture-mcp", ADE_PROFILE: profile, ADE_TEST_HOME: home + "/state",
    ADE_KUMA_PORT: String(port), ADE_KUMA_INTERVAL: "1", ADE_KUMA_AUTH: "Bearer fixture-kuma",
  });
  assert.match(output, /ADE smoke passed \(hidden\)/);
  const ade = receipts();
  for (const ids of [started, completed]) assert.deepEqual(ids, [first, second, first, first, second, first]);
  assert.deepEqual(resumed, [], "Changed Ticket reused old model context");
  assert.deepEqual(JSON.parse(await cli("export", direct[0].session)), JSON.parse(original),
    "ADE altered the original OpenCode session");
  const file = home + "/state/company/assigned-native-lab/kuma-" + port + ".sqlite";
  assert(fs.statSync(file).isFile());
  const db = new DatabaseSync(file);
  db.exec("PRAGMA query_only = ON");
  try {
    const rows = db.prepare("SELECT body FROM cases").all();
    assert.equal(rows.length, 3);
    const cases = new Map(rows.map(({body}) => {
      assert(!body.includes(key), "Credential persisted in Ticket");
      const item = JSON.parse(body);
      return [item.id, item];
    }));
    assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n, 0);
    for (const [id, count] of [[first, 2], [second, 1], [alarm, 1]]) {
      const item = cases.get(id);
      assert.equal(!!item.closed, id === alarm);
      assert(!item.contact && !item.assignment_comment);
      const session = item.sessions.standard;
      assert.equal(session.model, "fixture/analyst");
      assert.equal(session.runtime, "OpenCode · watcher");
      assert.equal(session.turns.length, count);
      const peers = direct.filter(t => t.id === id);
      for (const [n, turn] of session.turns.entries()) {
        const {answer} = peers[n];
        assert.equal(turn.answer, answer.conclusion);
        assert.equal(turn.advice.next, answer.next);
        assert.equal(turn.advice.gap, answer.gaps.join("\n"));
        if (id === alarm) {
          assert.deepEqual(answer.evidence, [reading]);
          assert(turn.evidence.some(line => line.includes(reading)));
        } else {
          // ADE stores full-width ASCII in its half-width form. Match every
          // complete MCP line, including order and all measurement digits.
          const expected = answer.evidence.map(quote => "MCP OpenCode · " +
            quote.replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)));
          assert.deepEqual(turn.evidence.filter(line => line.startsWith("MCP OpenCode · ")), expected);
        }
        for (const other of cases.keys()) if (id !== other)
          assert(!JSON.stringify(turn).includes(other), "Mixed evidence in " + id);
        if (id !== alarm) assert.equal(!!turn.automatic, n === 0);
      }
    }
  } finally { db.close(); }
  console.log("PASS same OpenCode / watcher / fixture/analyst / review-evidence / desk, same four answers and readings");
  console.log("10 分鐘中斷由來源時間模擬。直接路徑由腳本逐件提問，未測量真人操作時間或偏好。");
  console.log(JSON.stringify({direct: baseline, ade}));
};

// The company MCP lists assignments. Only the operator's existing OpenCode
// profile has access to the evidence tools. Both use the isolated test HOME.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {DatabaseSync} = require("node:sqlite");

const workspace = "native-lab", tool = "my_open_tickets", protocolVersion = "2025-06-18";
const now = Math.floor(Date.now() / 1000);
const issues = ["OPS-401", "OPS-402"].map((id, i) => ({
  id, service: ["payments", "orders"][i], title: ["付款異常", "訂單異常"][i],
  severity: i + 2, opened: now - 600, updated: now - 60, assigned_to_me: true, open: true,
}));
let polls = 0, monitoring = false, readings = 0;
let denyModel = false, denied = 0;
exports.rejectModel = res => {
  if (!denyModel) return false;
  denied++;
  res.writeHead(401, {"Content-Type": "application/json"});
  res.end(JSON.stringify({error: {message: "Synthetic login expired", type: "invalid_api_key"}}));
  return true;
};
const analyses = [];

exports.metrics = async (req, res) => {
  assert(monitoring);
  assert.equal(req.method, "GET");
  assert.equal(req.headers.authorization, "Bearer fixture-kuma");
  readings++;
  res.writeHead(200, {"Content-Type": "text/plain"});
  const name=process.env.ADE_ENTRY_ACCEPTANCE?JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE).term:"checkout";
  res.end('monitor_status{monitor_id="71",monitor_name="'+name+'"} 0\n');
};

// Single-Ticket prompts use the dedicated evidence path in fixture.cjs.
// A separate analysis must see only its selected sources, in a new session.
exports.analysis = (messages, index, tools) => {
  const {content} = messages[index];
  const text = typeof content === "string" ? content : content.map(p => p.text).join("\n");
  const line = text.split("\n").find(s => s.startsWith("{") && s.includes('"worker":'));
  if (!line) return;
  const {kind, worker, question, sources, context} = JSON.parse(line);
  if(process.env.ADE_RUN_ISOLATION) {
    assert.equal(worker,"correlation");assert.equal(question,"比較 OPS-401 和 OPS-402 的延遲原因及影響");
    assert.deepEqual(Object.keys(sources).sort(),["Jira OPS-401","Jira OPS-402"]);
    if(!tools)exports.isolationComparisons=(exports.isolationComparisons||0)+1;
    return {conclusion:"合成比較完成",evidence:Object.values(sources).map(String),gaps:[],next:"核對部署時間"};
  }
  if(process.env.ADE_ENTRY_ACCEPTANCE) {
    const entry=JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE);
    if(!tools)exports.entryGenerations=(exports.entryGenerations||0)+1;
    if(question==="請建立重試對照")return {entryFail:true};
    const expected={general:"investigation",personal:"investigation",retry:"investigation",sop:"manual",comparison:"correlation",monitor:"monitor"}[entry.route];
    assert.equal(worker,expected,"wrong analysis worker");
    const suffix=entry.term;
    if(entry.gap?.kind.startsWith('retry') && question==='比較 OPS-401 和 OPS-402 的延遲原因')return {entryFail:true};
    if(entry.gap)assert.equal(question,entry.question,'literal gap question changed');
    else if(entry.audit && entry.route==="general") {
      assert.equal(question,"如何判斷服務延遲的影響範圍？；"+suffix,"question changed on its way to OpenCode");
      assert.deepEqual(sources,{});
    }
    else if(worker!=="monitor")assert(question.endsWith("；"+suffix),"entry question lost terminology");
    const evidence=Object.values(sources).map(v=>String(v));
    if(worker==="monitor")exports.entrySourcePresent=JSON.stringify(sources).includes(suffix);
    if(process.env.ADE_JOURNEY_BOUNDARY && worker==='monitor') {
      const payload=JSON.stringify({question,sources,context});
      for(const marker of ['SYNTHETIC_MONITOR_VALUE','user@example.invalid','機密短語'])assert(!payload.includes(marker),'rejected monitor value reached model');
    }
    const action=entry.independent?(worker!=="monitor"||exports.entrySourcePresent?"核對「"+entry.term+"」的變更時序":"需要核對服務版本"):entry.gap?.kind.includes("trusted")?"核對維護作業與影響範圍":["需要核對服務版本","先核對更新作業的失敗時間","先核對輪替作業的生效時間","先核對授權設定的最近變更","先核對叢集設定的到期時間"][worker==="monitor" && !exports.entrySourcePresent?0:entry.index];
    return {conclusion:"ENTRY分析："+action,evidence,gaps:[],next:"核對部署時間"};
  }
  assert.equal(messages.filter(m => m.role === "user").length, 1);
  const evidence = [];
  let conclusion;
  switch (worker) {
    case "correlation":
      assert.equal(kind, "chat");
      assert.equal(question, "比較 OPS-401 和 OPS-402 的延遲原因及影響");
      assert.deepEqual(Object.keys(sources).sort(), ["Jira OPS-401", "Jira OPS-402"]);
      for (const {id, title} of issues) {
        assert(sources["Jira " + id].includes(title));
        evidence.push(title);
      }
      conclusion = "尚無證據顯示兩起異常具有相同根因";
      break;
    case "monitor":
      assert(monitoring);
      assert.equal(kind, "alert");
      assert.deepEqual(Object.keys(sources), ["Uptime Kuma KUMA-1"]);
      assert(sources["Uptime Kuma KUMA-1"].includes("checkout 目前狀態異常 (0)"));
      evidence.push("checkout 目前狀態異常 (0)");
      conclusion = "結帳探測異常，請核對服務狀態";
      break;
    default:
      assert(["investigation", "manual"].includes(worker), "Unexpected worker " + worker);
      assert.deepEqual(sources, {});
      assert.equal(context, "");
      assert.doesNotMatch(JSON.stringify(messages), /OPS-40[12]|付款異常|訂單異常|CI-3142|REL-4827|HARBOR-403|SOP-STAGE-7/);
      if (worker === "manual") {
        assert.equal(kind, "sop");
        assert.equal(question, "查 SOP");
        conclusion = "手冊建議先確認資料來源";
      } else {
        assert.equal(kind, "chat");
        assert.equal(question, "如何判斷服務延遲的影響範圍？");
        conclusion = "先確認受影響的服務與時間區間";
      }
  }
  if (!tools) analyses.push(worker);
  if (worker === "manual" || worker === "investigation") {
    const manual = worker === "manual";
    return {conclusion, evidence, gaps: [manual ? "尚未核對手冊版本" : "缺少受影響的時段"],
      next: "1. 核對資料\n2. 確認 **" + (manual ? "適用版本" : "影響範圍") + "**"};
  }
  return {conclusion, evidence, gaps: [], next: "核對資料"};
};

exports.assignments = async (req, res, list = () => monitoring ? [] : issues) => {
  assert.equal(req.method, "POST");
  assert.equal(req.headers.authorization, "Bearer fixture-mcp");
  let body = "";
  for await (const chunk of req) body += chunk;
  const {jsonrpc, id, method, params} = JSON.parse(body);
  assert.equal(jsonrpc, "2.0");
  let result;
  switch (method) {
    case "initialize":
      assert.equal(params.protocolVersion, protocolVersion);
      result = {protocolVersion, capabilities: {tools: {}}};
      break;
    case "notifications/initialized":
      return res.writeHead(202).end();
    case "tools/list":
      result = {tools: [{
        name: tool, annotations: {readOnlyHint: true, destructiveHint: false},
        inputSchema: {type: "object", properties: {}, additionalProperties: false},
      }]};
      break;
    case "tools/call":
      assert.deepEqual(params, {name: tool, arguments: {}});
      polls++;
      const rows = process.env.ADE_TEST_QUESTIONS ? require("./questions.cjs").assignments(list()) : list();
      result = {isError: false, structuredContent: {
        workspace, complete: true, total: rows.length, issues: rows,
      }};
      break;
    default: throw Error("Unexpected assignment method " + method);
  }
  res.writeHead(200, {"Content-Type": "application/json"});
  res.end(JSON.stringify({jsonrpc, id, result}));
};

exports.check = async (home, port, run, {started, completed, resumed, key, picker, previewOnly}) => {
  const profile = home + "/profile.json", state = home + "/state";
  // Keep the old gateway settings on disk. A direct request to this port
  // fails the OpenCode login, default Agent and model assertions in model().
  const legacy = {
    model: "investigation-fixture", model_port: port, mcp_port: port,
    assigned: {tool, workspace, jira_browse_url:"https://jira.example.invalid/jira/browse"},
    analysis_engine: "gateway",
  };
  fs.writeFileSync(profile, JSON.stringify({chatgpt: false, company: legacy}), {mode: 0o600});
  const env = {
    ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1", ADE_COMPANY_TEST: "1", ADE_NATIVE_UI: "1",
    ADE_COMPANY_MODEL_TOKEN: "fixture-model", ADE_COMPANY_MCP_TOKEN: "fixture-mcp",
    ADE_PROFILE: profile,
  };
  const database = dir => {
    const file = dir + "/company/assigned-" + workspace + "/investigations.sqlite";
    assert(fs.statSync(file).isFile());
    // The hidden app can exit during its final background poll. SQLite
    // needs a writable handle to recover a hot journal on this test DB.
    const db = new DatabaseSync(file);
    db.exec("PRAGMA query_only = ON");
    return db;
  };
  if (process.env.ADE_TEST_QUESTIONS) {
    issues[0].severity=3; issues[1].severity=2; // Ask on the higher priority ticket first.
    return require("./questions.cjs").run({state,workspace,env,run,database});
  }
  if (process.env.ADE_INSPECT_PARITY) {
    return require("../operational-acceptance/inspect-parity.cjs").run({home,state,workspace,env,run,started,completed,company:exports});
  }
  if (process.env.ADE_ENTRY_ACCEPTANCE) {
    return require("../operational-acceptance/entry-host.cjs").run({home,port,run,env,state,workspace,tool,exports,issues,setMonitoring:v=>{monitoring=v;},started,completed});
  }

  const sample = require("../../apps/desktop/src/testVerbatimFinal.json");

  const {assertReferenceEvidence} = require("../operational-acceptance/entry-host.cjs");
  // Check the independent, durable side of the live WebView assertions.
  function expectReceipt(item, data) {
    const session = item.sessions.standard;
    assert.equal(session.state, "received");
    assert(!session.turns.length && !session.draft && session.issue?.text === sample.receipt,
      "Unverified investigation retained a result instead of the fixed receipt");
    const messages = JSON.parse(data).agent.messages.filter(m => m.sent?.cases?.includes(item.id));
    assert(messages.some(m => m.number === session.issue.chat_message), "Missing linked receipt");
    for (const m of messages) {
      assert(m.text === sample.receipt && !m.advice && !m.retry && !m.evidence.length,
        "Unverified message retained analysis, evidence or retry");
    }
  }

  function expectRendered(output, id, kind) {
    const step = sample.companySteps[kind] + (id === "OPS-402" ? 10 : 0);
    assert(output.includes("ADE rendered " + step), "Missing " + kind + " WebView check for " + id);
  }

  if (process.env.ADE_TERMINOLOGY_ACCEPTANCE) {
    const term = process.env.ADE_TERMINOLOGY_ACCEPTANCE;
    assert(process.env.ADE_REFERENCE_MAINTENANCE === "1"
      ? term.length > 0 && Buffer.byteLength(term) <= 1024
      : ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"].includes(term));
    exports.references = true;
    fs.writeFileSync(home+"/workers.terminology",JSON.stringify(term));
    const target=home+"/terminology";
    const completionOffset=completed.length;
    let uiError, uiOutput="";
    try {
      uiOutput=await run({...env,ADE_TEST_HOME:target,ADE_OPENCODE_REFERENCE_TOOLS:JSON.stringify({desk_search:"history",desk_manual:"sop"})});
      assert.match(uiOutput,/ADE smoke passed \(hidden\)/);
    } catch(error) {
      uiError=error;
      const stage=/ADE smoke failed: ([^\n]*)/.exec(String(error));
      console.error("SOURCE_UI_FAILURE="+(stage?.[1] ?? "fixture command failed"));
    }
    const db=database(target);
    let failed=0;
    try {
      assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n,0);
      const rows=db.prepare("SELECT body FROM cases ORDER BY id").all();
      assert.equal(rows.length,2);
      for(const {body} of rows) {
        const item=JSON.parse(body);
        const role=item.id==="OPS-401"?(process.env.ADE_REFERENCE_FEEDBACK === "1" ? "feedback" : "history"):"sop";
        const action={"Azure token 更新失敗":"先核對更新作業的失敗時間", "API key 輪替":"先核對輪替作業的生效時間", "authorization 設定錯誤":"先核對授權設定的最近變更", "Kubernetes Secret 已過期":"先核對叢集設定的到期時間"}[term] ?? "核對維護作業的變更時間";
        const memoryHistory = item.id==="OPS-401";
        const actionIndex=sample.actions.indexOf(action);
        const {data}=db.prepare("SELECT data FROM workspace").get();
        assertReferenceEvidence(db, item.id, memoryHistory ? 2 : 1);
        assert(![body,data].some(row => row.includes(action) || row.includes("回覆草稿（未送出）請提供影響時段")), "Reference analysis persisted");
        const rendered = step => uiOutput.includes("ADE rendered " + step);
        const offset = item.id==="OPS-402" ? 10 : 0;
        const pass = !uiError && completed.slice(completionOffset).filter(id=>id===item.id).length===(memoryHistory ? 2 : 1)
          && (memoryHistory ? rendered(220) && rendered(230+actionIndex)
            : rendered(sample.companySteps.references+offset) && rendered(240+actionIndex));
        console.log((pass?"PASS":"FAIL")+" desktop/assigned-initial/"+role+" ["+term+"] "
          +(memoryHistory ? "automatic and explicit checks; only current observations persisted" : "original analysis and next step visible; only current observations persisted"));
        if(!pass) failed++;
      }
    } finally {db.close();}
    assert.equal(failed,0,"ordinary terminology desktop acceptance failed");
    return;
  }
  async function checkPreview() {
  const originalTitles=issues.map(i=>i.title);
  issues[0].title="Azure token 更新失敗";
  issues[1].title="OAuth authorization %2F 與 ARCH-901 相關";
  require("node:fs").writeFileSync(home+"/workers.slow","synthetic delay");
  exports.preview = new Map(issues.map(({id,title})=>[id,title]));
  exports.references = true;
  exports.unsupported = true;
  const previewHome=home+"/local-preview";
  const previewOffset=started.length;
  exports.previewOffset=previewOffset;
  for(const phase of ["local-preview","local-preview-restart"]) {
    const output=await run({...env,ADE_TEST_HOME:previewHome,ADE_OPENCODE_BIN:home+"/preview/opencode",ADE_OPENCODE_REFERENCE_TOOLS:JSON.stringify({desk_search:"history",desk_manual:"sop"})});
    assert.match(output,/ADE smoke passed \(hidden\)/);
    assert.equal(started.length-previewOffset,10,"Preview triggered an automatic or duplicate request");
    if (process.env.ADE_RECEIPT_FAULTS === "1") {
      assert.deepEqual(fs.readFileSync(home+"/preview/faults","utf8").trim().split("\n"),
        ["accepted, ack 502","messages 502","empty snapshot","partial snapshot","text visible","session 502","session confirmed",
          "next preflight 502","preflight confirmed"],
        "Receipt faults did not exercise the original session");
    }
    const db=database(previewHome);
    try {
      const persisted=db.prepare("SELECT body FROM cases").all().map(r=>r.body).join(" ")+db.prepare("SELECT data FROM workspace").get().data+db.prepare("SELECT data FROM investigations").get().data;
      assert.doesNotMatch(persisted,/SYNTHETIC_LOCAL_PREVIEW|SYNTHETIC_FOREIGN_PREVIEW|INERT_PREVIEW|long final text|SYNTHETIC_PREVIEW_ERROR|SYNTHETIC_INCOMPLETE/);
      const replies=db.prepare("SELECT k,body FROM opencode_replies WHERE k LIKE 'ticket-%'").all();
      assert.deepEqual(replies.map(r=>r.k),["ticket-"+issues[1].id],"Old answer retained after an empty round");
      const saved=JSON.parse(replies[0].body);
      assert(saved.reply.text.includes(issues[1].id) && saved.initial && saved.progress.finished);
      assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n,0);
    } finally {db.close();}
    console.log("PASS",phase,"exact multipart final text, only current reply saved separately, no automatic redispatch");
  }
  issues.forEach((item,i)=>{item.title=originalTitles[i];});
  require("node:fs").unlinkSync(home+"/workers.slow");
  exports.preview=false;exports.references=false;exports.unsupported=false;
  }
  if(previewOnly) {await checkPreview();return;}
  if (picker) {
    // Seed only the workspace preference. Both fresh Tickets must arrive
    // through the company MCP; no seeded results, timers or mock UI calls.
    const dir = state + "/company/assigned-" + workspace;
    fs.mkdirSync(dir, {recursive:true});
    const seed = new DatabaseSync(dir + "/investigations.sqlite");
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config:{ai:true, logs:true, auto:false, scenario:"shift-picker", jira:"company",
          skill:"oncall", onboarded:true, team:"平台", feedback:false},
      }));
    } finally { seed.close(); }
    const output = await run({...env, ADE_TEST_HOME:state});
    assert.match(output, /ADE smoke passed \(hidden\)/);
    assert(polls > 0);
    // The first call is the separate CLI conversation, the second is ADE.
    for (const seen of [started, completed]) assert.deepEqual(seen, ["OPS-401", "OPS-401"]);
    assert.deepEqual(resumed, []);
    assert.deepEqual(analyses, []);
    const db = database(state);
    try {
      const cases = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(cases.map(c => c.id), ["OPS-401","OPS-402"]);
      assert.equal(cases[0].sessions.standard.turns.length, 1);
      assert(!cases[1].sessions.standard && !JSON.stringify(cases).includes(key));
      assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n, 0);
    } finally { db.close(); }
    console.log("PASS company picker, 2 assignments, 1 OpenCode investigation, second pick reused the result, 0 writes to outbox");
    return;
  }
  // A disconnected provider must not receive questions. An apparently
  // connected provider may still reject a login when the first request arrives.
  for (const phase of ["disconnected", "expired", "expired-restart"]) {
    const before = polls;
    const disconnected = phase === "disconnected";
    const dir = home + (disconnected ? "/offline" : "/expired");
    denyModel = !disconnected;
    const output = await run({...env, ADE_TEST_HOME: dir, ...(disconnected
      ? {OPENCODE_CONFIG_CONTENT: JSON.stringify({disabled_providers: ["fixture"]})} : {})});
    assert.match(output, /ADE smoke passed \(hidden\)/);
    assert.ok(polls >= before + 2, "Missing assignment replay during " + phase);
    assert.equal(denied, disconnected ? 0 : 1, "Unexpected model calls during " + phase);
    assert.deepEqual(started, ["OPS-401"], "A Ticket reached the model during " + phase);
    assert.deepEqual(analyses, []);
    const blocked = database(dir);
    try {
      assert.equal(JSON.parse(blocked.prepare("SELECT data FROM workspace").get().data).model.initial_paused, true);
      const rows = blocked.prepare("SELECT body FROM cases").all();
      assert.equal(rows.length, 2);
      assert.deepEqual(rows.map(r => JSON.parse(r.body).sessions.standard?.state).filter(Boolean), ["blocked"]);
    } finally { blocked.close(); }
    console.log("PASS", phase, "assignments replayed, paused,", denied, "total 401 responses, no fallback");
  }
  denyModel = false;

  // No manual probe or fixed model before the first automatic investigation.
  for (const phase of ["initial", "restart"]) {
    exports.fieldDiagnostics = phase === "initial";
    const before = polls;
    const output = await run({...env, ADE_TEST_HOME: state});
    assert.match(output, /ADE smoke passed \(hidden\)/);
    assert.ok(polls >= before + 2, "Missing assignment replay during " + phase);
    // The first OPS-401 belongs to the independent CLI session. The first
    // two ADE investigations may run in either order. The remaining calls
    // are one explicit recheck and one single-Ticket chat follow-up.
    for (const seen of [started, completed]) {
      assert.deepEqual(seen.slice(1, 3).sort(), ["OPS-401", "OPS-402"]);
      assert.deepEqual(seen.slice(3), ["OPS-401", "OPS-401"]);
    }
    assert.deepEqual(resumed, ["OPS-401"], "The follow-up alone should reuse its Ticket session");
    assert.deepEqual(analyses, ["correlation", "investigation", "manual"]);
    assert(!fs.existsSync(state + "/investigations.sqlite"), "Personal workspace was opened");
    const db = database(state);
    try {
      const {data} = db.prepare("SELECT data FROM workspace").get();
      const messages = JSON.parse(data).agent.messages;
      const direct = messages.filter(m => m.question === sample.questionReceipts.direct);
      assert.equal(direct.length, 2, "Missing or duplicate direct answer on " + phase);
      assert.equal(direct.filter(m => m.sop).length, 1, "Missing distinct SOP receipt");
      for (const m of direct) {
        assert(m.text === sample.receipt, "Direct answer leaked into conversation metadata");
        const row=db.prepare("SELECT body FROM opencode_replies WHERE k=?").get("agent-"+m.number);
        assert(row && JSON.parse(row.body).reply.text.length, "Direct answer missing from local reply storage");
        assert(!m.advice && !m.evidence.length && !m.topics.length && !m.retry);
      }
      const comparison = messages.find(m => m.question === sample.questionReceipts.comparison);
      assert(messages.some(m => m.question === sample.questionReceipts.follow), "Missing follow-up receipt");
      assert(![sample.questions.general,sample.questions.comparison,"請分析 OPS-401 延遲原因及影響"].some(q=>data.includes(q)),
        "Unredacted question persisted in workspace");
      assert(comparison?.text.includes("尚無證據顯示兩起異常具有相同根因") &&
        issues.every(({id, title}) => comparison.evidence.some(row => row.includes(id) && row.includes(title))),
        "Verified comparison lost its answer or evidence");
      assert(!/先確認受影響的服務與時間區間|手冊建議先確認資料來源|缺少受影響的時段|尚未核對手冊版本/.test(data),
        "Unverified direct answer leaked outside the receipt");
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all();
      const book = db.prepare("SELECT data FROM investigations").get().data;
      for (const secret of [key, "fixture-mcp", "fixture-model"])
        assert(![data, book, ...rows.map(r => r.body)].some(s => s.includes(secret)), "Persisted a synthetic credential");
      assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n, 0);
      const [registered, unrelated] = rows.map(r => JSON.parse(r.body));
      assert(registered.contact?.next > registered.contact?.at && !registered.closed);
      assert(!unrelated.contact && !unrelated.closed);
      const sessions = rows.map(r => JSON.parse(r.body).sessions.standard);
      assert.deepEqual(sessions.map(s => s.turns.length), [3, 1]);
      const answer = sessions[1].turns[0].answer;
      assert(answer.includes("OPS-402 服務延遲，GitLab token 已過期，請參考 https://example.invalid/help"), "Verified conclusion changed");
      assert.deepEqual(sessions.map(s => s.model), ["fixture/analyst", "fixture/analyst"]);
      assert.deepEqual(Object.keys(JSON.parse(book).records ?? {}), [], "Created separate manual records");
    } finally { db.close(); }
    const summary = phase === "initial" ? "2 automatic investigations, 1 recheck, 1 chat follow-up" :
      "4 persisted results, 0 new investigations";
    console.log("PASS", phase, polls - before, "polls,", summary, "and no duplicates or gateway calls");
  }
  console.log("PASS company review, manual registration, daily summary and restart without writeback or new dispatch");
  console.log("PASS OpenCode selected analyst and verified comparison retained; general and SOP replies stored separately from receipts");

  exports.unverified = true;
  const unverified = home + "/unverified";
  for (const phase of ["unmatched", "unmatched-restart"]) {
    const output = await run({...env, ADE_TEST_HOME: unverified});
    assert.match(output, /ADE smoke passed \(hidden\)/);
    assert.equal(started.length, 7, "Unverified result triggered a retry");
    const db = database(unverified);
    try {
      const {data} = db.prepare("SELECT data FROM workspace").get();
      const rows = db.prepare("SELECT body FROM cases").all();
      assert.equal(rows.length, 2);
      for (const {body} of rows) {
        const item = JSON.parse(body);
        expectRendered(output, item.id, phase.endsWith("-restart") ? "restart" : "unmatched");
        expectReceipt(item, data);
        assert(!/未取得的量測|6 則引用|OPS-40[12] 服務延遲/.test(body + data), "Unmatched answer persisted");
      }
      assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n, 0);
    } finally { db.close(); }
    console.log("PASS", phase, phase.endsWith("-restart") ? "saved originals, no redispatch" : "two visible provisional answers, no reviewable evidence, no retries");
  }
  exports.unverified = false;

  // These tools return only previous cases, without the current Ticket ID
  // in the query or the envelope. Neither may supply current case proof.
  exports.references = true;
  for (const variant of ["references", "natural", "quarantine", "mcp-error", "unsupported"]) {
    exports.unsupported = variant === "unsupported";
    exports.freeText = variant === "natural";
    exports.quarantine = variant === "quarantine";
    exports.mcpError = variant === "mcp-error";
    const references = home + "/" + variant;
    const offset = started.length;
    for (const phase of [variant, variant + "-restart"]) {
      const output = await run({...env, ADE_TEST_HOME: references,
        ADE_OPENCODE_REFERENCE_TOOLS: JSON.stringify({desk_search: "history", desk_manual: "sop"})});
      assert.match(output, /ADE smoke passed \(hidden\)/);
      for (const seen of [started, completed]) {
        const expected = ["OPS-401", "OPS-402"];
        if(variant==="references" || variant==="natural")expected.unshift("OPS-401");
        assert.deepEqual(seen.slice(offset).sort(), expected, "Missing, duplicate or non-explicit reference investigation");
      }
      assert.deepEqual(resumed, ["OPS-401"], "Reference result allowed continuation");
      const db = database(references);
      try {
        const rows = db.prepare("SELECT body FROM cases ORDER BY id").all();
        const book = db.prepare("SELECT data FROM investigations").get().data;
        const {data} = db.prepare("SELECT data FROM workspace").get();
        assert.doesNotMatch([book, data, ...rows.map(r => r.body)].join(" "), /ARCH-90[12]|前例曾調整節點|手冊範例曾重啟節點|https:\/\/example.com|%76%32|SYNTHETIC_SOP_SOURCE|Review current service status/);
        assert.deepEqual(Object.keys(JSON.parse(book).continuations ?? {}).sort(), []);
        assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n, 0);
        assert.equal(rows.length, 2);
        for (const {body} of rows) {
          const item = JSON.parse(body), session = item.sessions.standard;
          if (variant === "natural") {
            assert.equal(session.state, "received");
            assert.equal(session.turns.length, 0);
            // Every case has review state, including the reason approval is blocked.
            assert(item.review.reason && !item.contact && !item.closed);
            assert.equal(item.review.at, 0);
            assert.equal(item.review.draft, "");
            assert.notEqual(item.prompt?.kind, "review");
            expectReceipt(item, data);
          } else {
            assertReferenceEvidence(db, item.id, variant === "references" && item.id === "OPS-401" ? 2 : 1);
          }
          if (phase.endsWith("-restart")) expectRendered(output, item.id, "restart");
          else if (item.id === "OPS-401" && (variant === "references" || variant === "natural"))
            assert(output.includes("ADE rendered 220"), "Missing explicit history recheck");
          else expectRendered(output, item.id, variant==="quarantine" && item.id==="OPS-401" ? "unsupported" : variant);
          assert(!/OPS-40[12] 服務延遲|回覆草稿（未送出）請提供影響時段|Modify，尚未核對尖峰時間|REWRITTEN_MEASUREMENT|SYNTHETIC_RESTRICTED_SENTINEL|合成來源暫停|合成來源格式尚未支援|合成 SOP 尚未分類|未確認影響人數/.test(body + data + book),
            "Reference text, provisional answer or draft persisted");
        }
      } finally { db.close(); }
      console.log("PASS", phase, phase.endsWith("-restart") ? "saved originals, no reference evidence or dispatch"
        : exports.unsupported ? "unknown flat reference rejected on format only; current quotes visible, no draft" : exports.mcpError
        ? "failed references isolated, both current readings retained, no model draft, continuation, writeback or duplicate dispatch"
        : exports.quarantine
        ? "history/SOP format isolation keeps current readings and precise status; no draft, reference leak, retry or continuation"
        : "original analysis and next step visible; no reference proof or retry");
    }
  }
  exports.unsupported = false;
  exports.references = false;
  exports.quarantine = false;
  exports.mcpError = false;
  const variants=["empty", "sensitive", "foreign", "foreign-tool", "model-failure"];
  const repeats=Number(process.env.ADE_FOREIGN_REPEATS||1);
  assert(Number.isInteger(repeats) && repeats>=1 && repeats<=5);
  variants.push(...Array(repeats-1).fill("foreign"));
  const occurrences=new Map();
  for (const variant of variants) {
    exports.outcome = variant;
    const occurrence=(occurrences.get(variant)||0)+1;occurrences.set(variant,occurrence);
    const target = home + "/outcome-" + variant+(occurrence>1?"-"+occurrence:"");
    const before = started.length;
    let firstCount;
    for (const phase of [variant, variant + "-restart"]) {
      const output = await run({...env, ADE_TEST_HOME:target});
      assert.match(output, /ADE smoke passed \(hidden\)/);
      if (firstCount === undefined) firstCount = started.length;
      assert.equal(started.length, firstCount, "Terminal result auto-dispatched");
      const db = database(target);
      try {
        const rows = db.prepare("SELECT body FROM cases").all();
        const items = rows.map(r => JSON.parse(r.body));
        const book = JSON.parse(db.prepare("SELECT data FROM investigations").get().data);
        const workspace = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
        const stored = JSON.stringify([items,book,workspace]);
        assert.doesNotMatch(stored, /SYNTHETIC_ERROR_SENTINEL|未取得的量測|ARCH-901|history_labels/);
        const expected = {sensitive:"token=SYNTHETIC_OUTPUT_SENTINEL", foreign:"OPS-499 SYNTHETIC_FOREIGN_SENTINEL"}[variant];
        const authorizedFields = new Map();
        if (expected) {
          assert.deepEqual(started.slice(before).sort(), ["OPS-401","OPS-402"]);
          assert.deepEqual(items.map(item=>item.id).sort(), ["OPS-401","OPS-402"]);
          for (const item of items) {
            const {id,sessions:{standard:session}} = item;
            assert.equal(session.state, "done");
            assert.equal(session.turns.length, 1);
            assert(!session.issue && !session.draft && !item.contact && !item.closed);
            assert.equal(item.prompt?.kind, "review");
            assert(!item.review.reason && !item.review.at && !item.review.draft);
            const [turn] = session.turns;
            const msg = workspace.agent.messages.find(m=>m.number===turn.chat_message);
            assert.equal(turn.answer, expected);
            assert.equal(msg.text, expected);
            assert.deepEqual(msg.sent.cases,[id]);
            assert.deepEqual(msg.topics,[id]);
            assert(!msg.retry && msg.sent.automatic && turn.automatic);
            assert.equal(turn.advice.next,"確認影響範圍");
            assert.deepEqual(msg.advice,turn.advice);
            assert.deepEqual(msg.evidence,turn.evidence);
            const quotes = [id+" 工單延遲",id+" 監控 "+(id==="OPS-401"?"231":"608")+"ms"];
            assert.deepEqual(turn.evidence.filter(q=>!q.startsWith("Jira "+id+" · ")),quotes.map(q=>"MCP OpenCode · "+q));
            assert.deepEqual(turn.provenance.map(p=>p.quote),quotes);
            for (const p of turn.provenance) assert(p.case_id===id && p.generation===session.generation &&
              p.observed_at===turn.time && /^[a-f0-9]{64}$/.test(p.source_hash));
            authorizedFields.set(turn, "answer");
            authorizedFields.set(msg, "text");
            assert(output.includes("ADE rendered " + (id==="OPS-401" ? 250 : 251)),
              "Original final missing before or after restart");
          }
        }
        // The model's conclusion belongs only in the linked answer and message.
        // Neither it nor its unregistered labels may create a source or target.
        const remainder = JSON.stringify([items,book,workspace], function(field,value) {
          return authorizedFields.get(this) === field ? undefined : value;
        });
        assert.doesNotMatch(remainder, /SYNTHETIC_FOREIGN_SENTINEL|SYNTHETIC_OUTPUT_SENTINEL|OPS-499/);
        const issues = items.map(item=>item.sessions.standard?.issue).filter(Boolean);
        if (expected) assert.equal(issues.length, 0);
        else assert(issues.length > 0);
        if (variant === "foreign-tool") {
          assert.deepEqual(started.slice(before).sort(), ["OPS-401","OPS-402"]);
          assert.equal(issues.length, 2);
          assert.deepEqual(Object.keys(book.continuations ?? {}), []);
          for (const item of items) {
            const session = item.sessions.standard;
            assert.equal(session.state,"received");
            assert(session.issue.received && !session.draft && !session.turns.length);
            const msg = workspace.agent.messages.find(m=>m.number===session.issue.chat_message);
            assert.equal(msg.text,session.issue.text);
            assert(!msg.advice && !msg.retry && !msg.evidence.length && !msg.topics.length);
            assert(item.review.reason && !item.review.at && !item.review.draft && !item.contact && !item.closed);
            assert.notEqual(item.prompt?.kind,"review");
          }
        }
        if (variant === "empty") {
          const {data} = db.prepare("SELECT data FROM workspace").get();
          assert.equal(rows.length, 2);
          for (const {body} of rows) {
            const item = JSON.parse(body);
            expectReceipt(item, data);
            expectRendered(output, item.id, phase.endsWith("-restart") ? "restart" : "empty");
          }
          assert(!stored.includes("服務延遲，請人工確認"), "Unverified answer persisted");
        } else for (const issue of issues) {
          assert(issue.text.includes(variant === "model-failure" ? "調查未完成｜" : "回覆已收到｜"), JSON.stringify({variant,phase,occurrence,codes:["UNAVAILABLE","TIMEOUT","CANCELLED","SCOPE_REJECTED","PRIVACY_REJECTED","REJECTED","E001"].filter(code=>issue.text.includes(code)),received:issue.text.includes("回覆已收到｜"),incomplete:issue.text.includes("調查未完成｜")}));
          const code = {"foreign-tool":"來源待核對", "model-failure":"UNAVAILABLE"}[variant];
          if (code) assert(issue.text.includes(code), "wrong fixed outcome code");
        }
        assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n,0);
      } finally { db.close(); }
      console.log("PASS", phase, "visible current outcome, safe persistence, no automatic dispatch/writeback");
    }
    assert(started.length > before);
  }
  exports.outcome = undefined;
  await checkPreview();
  const beforeMonitor = started.length;
  monitoring = true;
  // This separate desk has only an inventory endpoint, no model gateway.
  const monitorProfile = home + "/monitor.json";
  fs.writeFileSync(monitorProfile, JSON.stringify({company: {mcp_port: port, assigned: {tool, workspace}}}), {mode: 0o600});
  const alert = await run({...env, ADE_PROFILE: monitorProfile, ADE_COMPANY_MODEL_TOKEN: undefined,
    ADE_TEST_HOME: home + "/monitor",
    ADE_KUMA_PORT: String(port), ADE_KUMA_INTERVAL: "1", ADE_KUMA_AUTH: "Bearer fixture-kuma"});
  assert.match(alert, /ADE smoke passed \(hidden\)/);
  assert(readings >= 2, "Missing repeated Kuma readings");
  assert.deepEqual(analyses, ["correlation", "investigation", "manual", "monitor"]);
  assert.equal(started.length, beforeMonitor, "Alert also dispatched a Ticket");
  console.log("PASS", readings, "Kuma metrics polls, one project Agent investigation via watcher-model, no duplicate calls");
};

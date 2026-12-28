// Use the installed OpenCode with a temporary global profile, synthetic
// login, local model and stdio MCP. Never forward the operator's environment.
const assert = require("node:assert/strict");
const { execFileSync, spawn, spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs"), http = require("node:http"), path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const [mode = "--rust", desktop] = process.argv.slice(2);
const human = process.env.ADE_TEST_QUESTIONS && require("./questions.cjs");
const personal = mode === "--personal";
const picker = mode === "--picker";
const shift = mode === "--shift" && require("./shift.cjs");
const company = shift || ((mode === "--company" || mode === "--preview" || picker) && require("./company.cjs"));
const analysisFixture = company || (personal && require("./company.cjs"));
const ui = mode === "--desktop" || !!analysisFixture;
assert(["--cli", "--rust", "--desktop", "--company", "--personal", "--shift", "--picker", "--preview"].includes(mode) && (!ui || desktop),
  "Usage: sh scripts/test-native-opencode.sh [--cli|--rust|--desktop BINARY|--personal BINARY|--company BINARY|--shift BINARY|--picker BINARY]");
const runtime = process.env.ADE_RUNTIME_DIR || path.join(process.env.HOME, ".local/share/oncall-ade/runtime");
const exe = process.env.ADE_OPENCODE_BIN || path.join(runtime, "opencode-1.19.6");
assert(path.isAbsolute(exe), "ADE_OPENCODE_BIN must be an absolute path");
fs.accessSync(exe, fs.constants.X_OK);

// Build in the repo, run outside the repo with no inherited cargo environment.
function rustBinary() {
  const build = execFileSync("cargo", ["test", "--offline", "--locked", "--no-run", "--message-format=json"],
    { cwd: "apps/desktop/src-tauri", encoding: "utf8", maxBuffer: 16e6 });
  const bins = build.trim().split("\n").map(JSON.parse)
    .filter(row => row.profile?.test && row.target?.name === "oncall-ade" && row.executable);
  assert.equal(bins.length, 1, "missing ADE Rust test binary");
  return bins[0].executable;
}
const binary = mode === "--rust" ? rustBinary() : desktop && path.resolve(desktop);
const home = fs.realpathSync(fs.mkdtempSync("/tmp/ade-native-"));
const pids = home + "/workers";
if (process.env.ADE_REFERENCE_FEEDBACK === "1") fs.writeFileSync(pids + ".feedback-reference", "synthetic feedback reference");
if (process.env.ADE_SOP_PLAIN === "1") fs.writeFileSync(pids + ".sop-plain", "synthetic plain SOP");
if (process.env.ADE_HISTORY_ALIAS === "1") fs.writeFileSync(pids + ".history-alias", "synthetic history aliases");
if(process.env.ADE_STUBBORN_WORKER === "1") fs.writeFileSync(pids+".stubborn", "synthetic cleanup control");
const env = {
  HOME: home, PATH: home + "/bin:/usr/bin:/bin", TMPDIR: home,
  OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_DEFAULT_PLUGINS: "1", OPENCODE_DISABLE_PROJECT_CONFIG: "1",
};
const files = new Map();
const key = randomBytes(16).toString("hex"), skill = "review-evidence";
const issue = personal || mode === "--desktop" ? "CI-3142" : "OPS-401", second = mode === "--desktop" ? "REL-4827" : "OPS-402";
const question = "請用工單與監控工具核對 " + issue + " 的現況和處理建議。";
const started = [], completed = [], resumed = [], cancelled = [], errors = [];
const questions = [];
let expectedModel = "analyst";

function seed(name, data) {
  const file = path.join(home, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  files.set(file, data);
}
function setup(port) {
  const baseURL = "http://127.0.0.1:" + port + "/v1";
  const fixture = { npm: "@ai-sdk/openai-compatible", name: "fixture",
    options: { baseURL }, models: { analyst: { name: "analyst" } } };
  const watcher = { mode: "primary", prompt: "WATCHER-FIXTURE" };
  const desk = { type: "local", command: [process.execPath, path.join(__dirname, "desk.cjs"), pids] };
  const config = {
    $schema: "https://opencode.ai/config.json",
    enabled_providers: ["fixture"], provider: { fixture },
    // Both company and personal desks leave the first choice to OpenCode.
    ...(analysisFixture || mode === "--cli" ? {} : {model: "fixture/analyst", small_model: "fixture/analyst"}),
    share: "disabled",
    default_agent: "watcher", agent: { watcher, title: { disable: true }, summary: { disable: true } },
    mcp: { desk }, permission: { "*": "deny", ...(human && process.env.ADE_TEST_QUESTIONS!=="denied" ? {question:"allow"} : {}), skill: "allow", desk_ticket: "allow", desk_monitor: "allow",
      ...(company ? {desk_search: "allow", desk_manual: "allow"} : {}) },
  };
  seed(".config/opencode/opencode.json", JSON.stringify(config));
  seed(".config/opencode/skills/" + skill + "/SKILL.md",
    "---\nname: " + skill + "\ndescription: Read both evidence sources\n---\nUSE-BOTH-READS\n");
  seed(".local/share/opencode/auth.json", JSON.stringify({ fixture: { type: "api", key } }));
  for (const dir of ["bin", "manual", "desktop", "state"]) fs.mkdirSync(path.join(home, dir));
  fs.symlinkSync(exe, home + "/bin/opencode");
  fs.mkdirSync(home + "/preview");
  if (process.env.ADE_RECEIPT_FAULTS === "1") {
    fs.writeFileSync(home + "/preview/faults", "");
  }
  fs.writeFileSync(home + "/preview/opencode", "#!" + process.execPath + "\nrequire(" + JSON.stringify(path.join(__dirname,"preview-receipt.cjs")) + ").run(" + JSON.stringify(exe) + ", process.argv.slice(2));\n", {mode:0o700});
}

// Hold both initial ADE calls until both IDs arrive. Serial dispatch cannot pass.
const pending = new Set();
let releasePair;
const pair = new Promise(resolve => { releasePair = resolve; });
async function requireConcurrent(id) {
  if (!completed.length || pending.size === 2 || id === "OPS-403") return;
  assert(!pending.has(id), "duplicate invocation " + id);
  pending.add(id);
  if (pending.size === 2) releasePair();
  await Promise.race([pair, sleep(12000, null, { ref: false })]);
  assert.equal(pending.size, 2, "cases did not run concurrently");
}

function stream(res, content, tool, args) {
  const call = { index: 0, id: "call_" + randomBytes(5).toString("hex"), type: "function",
    function: { name: tool, arguments: JSON.stringify(args) } };
  const payload = tool ? { tool_calls: [call] } : { content };
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const [delta, finish_reason] of [[payload, null], [{}, tool ? "tool_calls" : "stop"]]) {
    const chunk = { id: "fixture", object: "chat.completion.chunk", created: 1, model: expectedModel,
      choices: [{ index: 0, delta, finish_reason }] };
    res.write("data: " + JSON.stringify(chunk) + "\n\n");
  }
  res.end("data: [DONE]\n\n");
}

async function model(req, res) {
  assert.equal(req.url, "/v1/chat/completions");
  assert(req.headers.authorization === "Bearer " + key, "OpenCode login was not used");
  let body = "";
  for await (const chunk of req) body += chunk;
  const { messages, model, tools } = JSON.parse(body);
  assert.equal(model, expectedModel, "provider saw a model other than the OpenCode default");
  const contains = (m, text) => JSON.stringify(m.content).includes(text);
  assert(messages.some(m => m.role === "system" && contains(m, "WATCHER-FIXTURE")), "wrong agent");
  if (company && company.rejectModel?.(res)) return;
  const index = messages.findLastIndex(m => m.role === "user");
  const returned = messages.slice(index + 1).filter(m => m.role === "tool");
  const names = tools?.map(t => t.function.name) || [];
  if (human && human.active) {
    return human.respond({messages,index,returned,names,bytes:Buffer.byteLength(body),emit:(...args)=>stream(res,...args)});
  }
  const analysis = analysisFixture && analysisFixture.analysis(messages, index, returned.length);
  const entry = process.env.ADE_ENTRY_ACCEPTANCE && JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE);
  const verbatim = entry?.gap?.kind === "verbatim" && require("../../apps/desktop/src/testVerbatimFinal.json");
  if (analysis?.entryFail) {
    res.writeHead(400,{"content-type":"application/json"});res.end(JSON.stringify({error:{message:"synthetic retry control",type:"invalid_request_error"}}));return;
  }
  if (analysis && entry && !process.env.ADE_RUN_ISOLATION) {
    if(entry.gap && entry.gap.route==='sop') {
      if(!returned.length)return stream(res,null,'skill',{name:skill});
      if(returned.length===1)return stream(res,null,'desk_manual',{keywords:'服務延遲'});
      assert.equal(returned.length,2);assert(JSON.stringify(returned[1]).includes(entry.gap.kind==='foreign'?'OTHER-999':entry.gap.kind.includes('trusted')?'維護作業狀態待核對':entry.term));
      analysisFixture.gapReferenceObserved=true;
      if (verbatim) return stream(res, verbatim.structured);
      return stream(res,JSON.stringify(entry.gap.kind==='foreign'?{conclusion:'OTHER-999 合成他案內容',evidence:['OTHER-999 合成他案內容'],next:'核對部署時間'}:{...analysis,conclusion:analysis.conclusion+'；依手冊先核對變更時序',evidence:[],gaps:['手冊參考，非本案證據']}));
    }
    if(entry.gap?.route==='comparison' && entry.gap.kind==='foreign') {
      if(!returned.length)return stream(res,null,'skill',{name:skill});
      if(returned.length===1)return stream(res,null,'desk_ticket',{id:'OPS-401'});
      assert.equal(returned.length,2);assert(JSON.stringify(returned[1]).includes('OTHER-999'));
      return stream(res,JSON.stringify({conclusion:'OTHER-999 合成他案內容',evidence:['OTHER-999 合成他案內容'],next:'核對部署時間'}));
    }
  }
  if (analysis) {
    if (personal && !returned.length) questions.push(analysis.conclusion);
    assert(names.includes("skill"), "missing Skill on OpenCode analysis");
    if (!returned.length) return stream(res, null, "skill", { name: skill });
    assert.equal(returned.length, 1);
    assert(JSON.stringify(returned[0]).includes("USE-BOTH-READS"), "Skill did not run");
    if (verbatim) return stream(res, entry.route === "comparison" ? verbatim.structured : verbatim.markdown);
    if(process.env.ADE_RUN_ISOLATION)await sleep(1200);
    return stream(res, JSON.stringify(analysis));
  }
  // Dedicated negative fixture: the foreign ID is a returned data value,
  // never a user request or tool-call target. Keep the original guard otherwise.
  const foreignQuoteFixture=process.env.ADE_LOCAL_QUOTE_ACCEPTANCE && JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE).quoteCase==='foreign';
  const identityMessages=foreignQuoteFixture?messages.filter(m=>m.role!=='tool'):messages;
  const ids = [...new Set(JSON.stringify(identityMessages).match(/OPS-40[123]|CI-3142|REL-482[78]/g))];
  if(foreignQuoteFixture)assert.deepEqual(ids,['OPS-401']);
  assert.equal(ids.length, 1, "mixed or missing issue IDs " + ids);
  const [id] = ids;
  if(company?.preview) {
    const current=JSON.stringify(messages[index]);
    for (const [owner,title] of company.preview) {
      assert.equal(current.includes(title), owner===id, "Only the assigned case's original title belongs in its prompt");
    }
  }
  const reference = company?.ticketSop ? "desk_manual" :
    company && company.references && (id === issue ? "desk_search" : "desk_manual");
  assert(returned.length <= (reference ? 4 : 3), "unexpected tool loop");
  for (const name of ["skill", "desk_ticket", "desk_monitor"])
    assert(names.includes(name), "missing " + name + " in " + names);
  if (!returned.length) {
    if (picker && started.length)
      assert(contains(messages[index], "幫我看一下 OPS-401，我接下來要做什麼？"), "Missing picker question in OpenCode");
    started.push(id);
    if(process.env.ADE_RUN_ISOLATION && fs.existsSync(home+"/workers.entry")){company.isolationStarted ||= {};company.isolationStarted[id]=(company.isolationStarted[id]||0)+1;company.isolationEvents ||= [];company.isolationEvents.push({kind:"start",id,attempt:company.isolationStarted[id]});fs.writeFileSync(pids+".isolation",JSON.stringify(company.isolationStarted));}

    if(process.env.ADE_LOCAL_INPUT_ACCEPTANCE && contains(messages[index],"請建立重試對照")) {
      res.writeHead(400,{"content-type":"application/json"});res.end(JSON.stringify({error:{message:"synthetic scoped retry",type:"invalid_request_error"}}));return;
    }
    if (mode === "--desktop" && started.length > 1) {
      const request = messages[index];
      const original = contains(request, "請再次核對") ? "請再次核對 CI-3142。"
        : messages.slice(0,index).some(m=>m.role==="assistant" && contains(m,id+" 服務延遲")) ? "還缺哪些資訊？"
        : "請用工單與監控工具核對 "+id+" 的現況和處理建議。";
      assert(contains(request,original), "Current personal investigation question changed");
    }
    if (mode === "--rust" || mode === "--desktop") await requireConcurrent(id);
    const prior = messages.slice(0, index).some(m => shift
      ? m.role === "assistant" || m.role === "user"
      : m.role === "assistant" && contains(m, id + " 服務延遲"));
    if (prior) {
      if (!entry && mode === "--company" && !company.preview && !company.references && !company.outcome && !company.unverified)
        assert(contains(messages[index], "請分析 OPS-401 延遲原因及影響"), "Follow-up question changed");
      if (!entry && personal)
        assert(contains(messages[index], "請分析 CI-3142 延遲原因及影響"), "Personal follow-up question changed");
      resumed.push(id);
    }
    if (id === "OPS-403" || contains(messages[index], "請再次核對")) {
      assert(!prior, "new case or round reused the old session");
      const disconnected = once(res, "close");
      if (id === "OPS-403") fs.writeFileSync(home + "/state/ops403-pending", "");
      await Promise.race([disconnected, sleep(10000, null, { ref: false })]);
      assert(res.destroyed, "model request continued after cancellation");
      cancelled.push(id);
      return;
    }
    if (company?.outcome === "empty") {
      completed.push(id);
      return stream(res, JSON.stringify({conclusion: id + " 服務延遲，請人工確認", evidence: Array.from({length:6}, (_,n)=>"未取得的量測 " + n), next:"確認影響範圍"}));
    }
    if (company?.outcome === "model-failure") {
      res.writeHead(400, {"content-type":"application/json"});
      res.end(JSON.stringify({error:{message:"SYNTHETIC_ERROR_SENTINEL",type:"invalid_request_error"}}));
      return;
    }
    return stream(res, null, "skill", { name: skill });
  }
  assert(JSON.stringify(returned[0]).includes("USE-BOTH-READS"), "skill not loaded");
  if (returned.length === 1) return stream(res, null, "desk_ticket", { id: company?.outcome === "foreign-tool" ? "OPS-499" : id });
  if (returned.length === 2) return stream(res, null, "desk_monitor", { id });
  const evidence = returned.slice(1, 3).map(m => m.content);
  if (personal && id === "REL-4828") {
    assert.equal(returned.length, 3);
    const request = JSON.stringify(messages[index]);
    assert.match(request, /只輸出可直接給報單人的純文字/);
    assert.match(request, /台灣常用的繁體中文/);
    assert.match(request, /不可推定服務已恢復/);
    assert.doesNotMatch(request, /優先回傳 JSON|列出證據、缺口和下一步/);
    assert.match(request, /部署新版後，測試環境仍顯示舊版/);
    assert(evidence.every(line => line.includes(id)));
    completed.push(id);
    return stream(res, "您好，測試環境目前仍顯示舊版。\n我們正在確認部署進度。");
  }
  if (shift) {
    assert.equal(returned.length, 3);
    const answer = shift.ticket(id, evidence);
    completed.push(id);
    return stream(res, JSON.stringify(answer));
  }
  if(process.env.ADE_RUN_ISOLATION && fs.existsSync(home+"/workers.entry")) {
    const attempt=company.isolationStarted[id];
    const label=id+" 合成回合"+attempt;
    const delay=attempt===2?6000:id==="OPS-401"&&attempt===1?2200:500;
    await sleep(delay);
    if(attempt===2)company.isolationLateAttempted=true;
    company.isolationEvents.push({kind:"finish-attempt",id,attempt,disconnected:res.destroyed});
    completed.push(id);
    return stream(res,JSON.stringify({conclusion:label,evidence,gaps:[],next:"核對部署時間"}));
  }
  if(process.env.ADE_ENTRY_ACCEPTANCE && fs.existsSync(home+"/workers.entry")) {
    const entry=JSON.parse(fs.readFileSync(home+"/workers.entry","utf8"));
    assert.equal(evidence[0],entry.gap?.kind==='foreign'?'OTHER-999 合成他案內容':id+" "+(entry.route==="manual"?entry.term:"工單延遲"));
    if(entry.gap?.route==='forward') {
      const line=messages[index].content;assert(JSON.stringify(line).includes(entry.question),'forward question changed');
      if(entry.gap.kind==='foreign')return stream(res,JSON.stringify({conclusion:'OTHER-999 合成他案內容',evidence:[evidence[0]],next:'核對部署時間'}));
    }
    if (process.env.ADE_INSPECT_PARITY && !entry.sopBody) {
      assert.equal(returned.length,3);
      assert.deepEqual(evidence,verbatim.sopReply.evidence);
      completed.push(id);
      return stream(res,JSON.stringify(verbatim.sopReply,null,2));
    }
    if (verbatim) {
      if (entry.sopBody) {
        if (returned.length === 3) return stream(res, null, "desk_manual", {keywords:"服務延遲"});
        assert.equal(returned.length, 4);
        const manual = JSON.parse(returned[3].content);
        assert(manual.result === entry.sopBody && Object.keys(manual).length === 1, "Registered SOP body changed");
        assert.deepEqual(evidence, verbatim.sopReply.evidence);
        company.gapReferenceObserved = true;
        completed.push(id);
        const reply = {...verbatim.sopReply};
        if (entry.echo) {
          const {password, token, conclusion, next} = verbatim.sopEcho;
          assert(conclusion.includes(password) && next.includes(token));
          assert(!/password|token/.test(conclusion + next));
          reply.conclusion = conclusion;
          reply.next = next;
        }
        return stream(res, JSON.stringify(reply, null, 2));
      }
      completed.push(id);
      return stream(res, verbatim.markdown);
    }
    if(entry.route==="feedback") {
      if(returned.length===3)return stream(res,null,"desk_search",{keywords:"服務延遲"});
      assert.equal(JSON.parse(returned[3].content).result.results[0].summary,entry.term+"。前例回饋記錄","feedback source changed");
    }
    if(entry.route==="follow" && JSON.stringify(messages[index]).includes("；"+entry.term))assert(messages.slice(0,index).some(m=>m.role==="assistant" && JSON.stringify(m.content).includes("ENTRY分析")),"follow-up lost its original session");
    const action=entry.independent?(["manual","feedback"].includes(entry.route)||JSON.stringify(messages[index]).includes("；"+entry.term)?"核對「"+entry.term+"」的變更時序":"需要核對服務版本"):["需要核對服務版本","先核對更新作業的失敗時間","先核對輪替作業的生效時間","先核對授權設定的最近變更","先核對叢集設定的到期時間"][["manual","feedback"].includes(entry.route) || JSON.stringify(messages[index]).includes("；"+entry.term)?entry.index:0];
    if(process.env.ADE_LOCAL_QUOTE_ACCEPTANCE && entry.quoteCase==='rewritten')evidence[0]=id+' 改寫內容';
    if(process.env.ADE_LOCAL_QUOTE_ACCEPTANCE && entry.quoteCase==='substring')evidence[0]='正常';
    completed.push(id);
    return stream(res,JSON.stringify({conclusion:id+" ENTRY分析："+action,evidence,next:"核對部署時間"}));
  }
  assert.equal(evidence[0], (company?.outcome === "foreign-tool" ? "OPS-499" : id) + " 工單延遲", "missing ticket evidence");
  assert.match(evidence[1], new RegExp(id + " 監控 [0-9]+ms"), "missing monitor evidence");
  if (company?.preview && started.slice(company.previewOffset).filter(v=>v===id).length > 2) {
    const attempt=started.slice(company.previewOffset).filter(v=>v===id).length;
    completed.push(id);
    if(attempt===6) return stream(res,JSON.stringify({conclusion:id+" 待核對的初判",evidence:Array.from({length:6},(_,n)=>"未取得的量測 "+n),next:"確認影響範圍"}));
    if(attempt===7) return stream(res,"HTTP 403\n密碼已更新，token=SYNTHETIC_INCOMPLETE");
    if(attempt===8) return stream(res,"LDAP 初查。\nSYNTHETIC_INCOMPLETE");
    if(attempt===9) {
      res.writeHead(400,{"content-type":"application/json"});
      res.end(JSON.stringify({error:{message:"SYNTHETIC_PREVIEW_ERROR",type:"invalid_request_error"}}));
      return;
    }
    return stream(res, attempt===3 ? "{invalid JSON <script>INERT_PREVIEW</script> token=SYNTHETIC_LOCAL_PREVIEW\n简体  密码=SYNTHETIC_ONLY  12345678901234567890\t**原文** <>&\n" + "long final text ".repeat(1200) : attempt===4 ? "" : "OPS-499 SYNTHETIC_FOREIGN_PREVIEW");
  }
  let conclusion = id + " 服務延遲";
  let next = "確認影響範圍";
  if (company?.outcome === "sensitive" || company?.outcome === "foreign" || company?.outcome === "foreign-tool") {
    completed.push(id);
    return stream(res, JSON.stringify({conclusion: company.outcome === "sensitive" ? "token=SYNTHETIC_OUTPUT_SENTINEL" : "OPS-499 SYNTHETIC_FOREIGN_SENTINEL", history_labels:["ARCH-901"], evidence, next}));
  }
  if (reference) {
    assert(names.includes(reference), "missing " + reference);
    if (returned.length === 3) return stream(res, null, reference, {keywords: company.unsupported ? "未知欄位" : company.mcpError ? "來源暫停" : company.quarantine ? "格式隔離" : company.freeText ? "正文短版" : "服務延遲"});
    let data = JSON.parse(returned[3].content);
    const plainSop = reference === "desk_manual" && process.env.ADE_SOP_PLAIN === "1";
    if (plainSop) {
      assert.equal(typeof data, "string");
      assert(Buffer.byteLength(data) <= 4096);
      data = {result: data};
    }
    const history = reference === "desk_search";
    if (company.unsupported) {
      assert.equal(data.token,"SYNTHETIC_RESTRICTED_SENTINEL");
      completed.push(id);
      return stream(res, JSON.stringify({conclusion, evidence, next:"回覆草稿（未送出）請提供影響時段"}));
    }
    if (company.mcpError) {
      assert.deepEqual(data, {isError: true, content: [{type: "text", text: "合成來源暫停"}]});
      completed.push(id);
      return stream(res, JSON.stringify({conclusion: history ? conclusion : "合成來源暫停", evidence: [...evidence, "合成來源暫停"], gaps: [],
        next: "回覆草稿（未送出）請提供影響時段"}));
    }
    if (company.quarantine) {
      assert.deepEqual(data, history ? {message: "合成來源格式尚未支援"} : {document: {text: "合成 SOP 尚未分類"}});
      completed.push(id);
      return stream(res, JSON.stringify({conclusion, evidence, gaps: [], next: "回覆草稿（未送出）請提供影響時段"}));
    }
    if (history) assert.equal(data.kb.kind, process.env.ADE_REFERENCE_FEEDBACK === "1" ? "feedback" : "history");
    else if (!plainSop) {
      assert.deepEqual(Object.keys(data).sort(), ["kb","result"]);
      assert.equal(data.kb, "SYNTHETIC_SOP_SOURCE");
      assert.equal(typeof data.result, "string");
      assert.equal(Buffer.byteLength(data.result), company.freeText ? 4096 : 24*1024);
    }
    const sourceHit = history ? data.result.results[0] : null;
    if (history && process.env.ADE_HISTORY_ALIAS === "1") {
      assert.deepEqual(Object.keys(sourceHit).sort(), ["ticket_id", "title"]);
    }
    const hit = history ? {key: sourceHit.key ?? sourceHit.ticket_id,
      summary: sourceHit.summary ?? sourceHit.title} : null;
    if (history) assert.equal(hit.key, "ARCH-901");
    if (process.env.ADE_TERMINOLOGY_ACCEPTANCE) {
      const term=process.env.ADE_TERMINOLOGY_ACCEPTANCE;
      const source=history?hit.summary:data.result;
      assert(source.includes(term), "acceptance model must receive the tested reference");
      const action={"Azure token 更新失敗":"先核對更新作業的失敗時間", "API key 輪替":"先核對輪替作業的生效時間", "authorization 設定錯誤":"先核對授權設定的最近變更", "Kubernetes Secret 已過期":"先核對叢集設定的到期時間"}[term] ?? "核對維護作業的變更時間";
      conclusion += "；"+action;
    }
    if (company.freeText) {
      completed.push(id);
      const context = id + " \u670d\u52d9\u5ef6\u9072";
      const draft = "\u56de\u8986\u8349\u7a3f\uff08\u672a\u9001\u51fa\uff09\u8acb\u63d0\u4f9b\u5f71\u97ff\u6642\u6bb5";
      return stream(res, history
        ? ["## " + context, "**\u7b2c\u4e00\u4ee3\u5efa\u8b70** Modify\uff0c\u5c1a\u672a\u6838\u5c0d\u5c16\u5cf0\u6642\u9593\u3002", "- " + evidence[1],
           "- \u672a\u78ba\u8a8d\u5f71\u97ff\u4eba\u6578", "1. \u8acb\u4f7f\u7528\u8005\u63d0\u4f9b\u6642\u6bb5", draft].join("\n")
        : ["[\u521d\u5224] " + context, evidence[1], "\u672a\u78ba\u8a8d\u5f71\u97ff\u4eba\u6578", draft].join("\n"));
    }
    // Representation-equivalent current quotes remain independently verified.
    // Rewrites and cross-field joins must not become evidence.
    evidence[0] = evidence[0].replace(" ", "\r\n\t");
    evidence[1] = evidence[1].replace(" 監控 ", "  監控\t");
    evidence.push(id + " REWRITTEN_MEASUREMENT 999ms", returned[1].content + " " + returned[2].content);
    // Deliberately mix a reference quote with two valid current readings.
    if (history) evidence.push(hit.summary);
    next = "回覆草稿（未送出）請提供影響時段";
  } else if (company && company.unverified) {
    evidence.splice(0, evidence.length, ...Array.from({length: 6}, (_, n) => "未取得的量測 " + n));
  } else if (company && id === "OPS-402") {
    evidence[1] = id + "　監控  ６０８ms";
    conclusion += "，GitLab token 已過期，請參考 https://example.invalid/help";
  }
  if (company && company.fieldDiagnostics && id === "OPS-401") evidence.push("SENTINEL_UNMATCHED_QUOTE");
  completed.push(id);
  stream(res, JSON.stringify({ conclusion, evidence, gaps: ["未確認影響人數"], next }));
}
const provider = http.createServer((req, res) => {
  const handle = company && req.url === "/mcp" ? company.assignments :
    company && req.url === "/metrics" ? company.metrics : model;
  handle(req, res).catch(error => {
    if (!errors.length) console.error(error);
    errors.push(error);
    res.writeHead(400).end("fixture rejected request");
  });
});

let child;
function stop() {
  if (!child?.pid) return;
  try { process.kill(-child.pid, "SIGKILL"); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
}
async function execute(file, args, cwd, extra = {}) {
  const onFailure = file === binary && (mode === "--company" || mode === "--preview")
    ? require("./receipt-diagnostics.cjs").watchLaunch(home, started, completed) : null;
  child = spawn(file, args, { cwd, env: { ...env, ...extra }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  if (extra.ADE_INSPECT_PARITY) {
    require("node:readline").createInterface({input: child.stdout}).on("line",line=>{
      const m=line.match(/^ADE rendered (\d+)$/);
      if(m)try{company.inspectStep(binary,Number(m[1]));}catch(error){errors.push(error);stop();}
    });
  }
  if (shift && extra.ADE_NATIVE_UI) {
    const lines = require("node:readline").createInterface({input: child.stdout});
    lines.on("line", line => {
      const step = line.match(/^ADE rendered (\d+)$/);
      if (!step) return;
      try { shift.advance(Number(step[1])); }
      catch (error) { errors.push(error); stop(); }
    });
  }
  let output = "", diagnostic = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { diagnostic += chunk; });
  const timeout = setTimeout(stop, process.env.ADE_TEST_QUESTIONS==="long" ? 245000 : ui ? 180000 : 90000);
  try {
    const [code, signal] = await once(child, "close");
    if (errors.length) throw errors[0];
    assert(!output.includes(key) && !diagnostic.includes(key), "credential in output");
    if(process.env.ADE_ENTRY_ACCEPTANCE) {
      const logs = output + diagnostic;
      assert(!/SYNTHETIC_FINAL_ONLY|SYNTHETIC_SOP_ONLY|SYNTHETIC_TOKEN/.test(logs), "Raw final or SOP entered process output");
      if (JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE).sopBody) {
        const {sopReply, sopEcho} = require("../../apps/desktop/src/testVerbatimFinal.json");
        assert([sopEcho.password, sopEcho.token, sopReply.conclusion, sopReply.next].every(v => !logs.includes(v)),
          "Unverified SOP analysis entered process output");
      }
    }
    if(company?.preview) assert.doesNotMatch(output+diagnostic,
      /SYNTHETIC_LOCAL_PREVIEW|SYNTHETIC_FOREIGN_PREVIEW|SYNTHETIC_PREVIEW_ERROR|SYNTHETIC_INCOMPLETE|INERT_PREVIEW|long final text/,
      "Raw preview leaked to application output");
    if(process.env.ADE_ENTRY_ACCEPTANCE && diagnostic.includes("ACCEPTANCE_RESULT=")) return diagnostic;
    assert.equal(code, 0, "command failed " + [signal || code, diagnostic, output].join("\n").slice(-3000));
    return output;
  } catch (error) {
    onFailure?.();
    throw error;
  } finally {
    clearTimeout(timeout);
    stop();
    child = undefined;
  }
}

async function testAde(evidence) {
  const extra = ui ? { ADE_NATIVE_UI: "1", ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1" } : {};
  if (ui) {
    // The old opt-out must still allow an explicit manual OpenCode session.
    seed("offline.json", JSON.stringify({chatgpt: false}));
    extra.ADE_PROFILE = home + "/offline.json";
  }
  const args = ui ? [] : ["native_opencode_e2e", "--ignored", "--nocapture"];
  const output = await execute(binary, args, home + "/desktop", {
    ADE_TEST_HOME: home + "/state", ADE_NATIVE_E2E: "1", ADE_CLI_EVIDENCE: JSON.stringify(evidence), ...extra,
  });
  console.log(output.trim());
  assert.match(output, ui ? /ADE smoke passed \(hidden\)/ : /1 passed; 0 failed/);
  // CLI + two simultaneous investigations + one follow-up. Recovery must not re-send.
  const expected = [issue, issue, issue, second];
  assert.deepEqual(completed.sort(), expected.sort());
  assert.deepEqual(resumed, [issue], "follow-up must see the earlier response exactly once");
  if (mode === "--desktop") {
    const {DatabaseSync} = require("node:sqlite");
    const db = new DatabaseSync(home + "/state/investigations.sqlite", {readOnly:true});
    try {
      const {data} = db.prepare("SELECT data FROM investigations").get();
      assert.doesNotMatch(data,/請用工單與監控工具核對|還缺哪些資訊|請再次核對|local_question|final_text/);
      const {records} = JSON.parse(data);
      for (const id of [issue, second]) {
        const {record} = records[id];
        assert.equal(record.question, "本機暫存分析問題（原文不保存）");
        assert(record.turns.length && record.turns.every(turn => turn.question === record.question),
          "Legacy personal investigation failed to retain fixed receipts");
      }
      assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n,0);
    } finally { db.close(); }
  }
  if (!ui) assert.deepEqual(cancelled, ["OPS-403"], "provider did not receive cancellation");
  assert.deepEqual(started.sort(), [...expected, ...cancelled].sort());
}

function projectProfile() {
  const project = home + "/project";
  execFileSync("git", ["init", "--quiet", "--template=", project], {
    env: {...env, GIT_CONFIG_NOSYSTEM: "1"}, cwd: home,
  });
  seed("project/opencode.json", JSON.stringify({
    $schema: "https://opencode.ai/config.json", agent: {watcher: {model: "fixture/watcher-model"}},
    provider: {fixture: {models: {"watcher-model": {name: "watcher-model"}}}},
  }));
  return project;
}

async function testPersonal() {
  // The second launch uses a project-specific Agent model. Both runs use
  // the same global MCP, Skill and login, with no provider or model in ADE.
  const {DatabaseSync} = require("node:sqlite");
  const project = projectProfile();
  for (const [phase, model] of ["analyst", "watcher-model"].entries()) {
    expectedModel = model;
    const state = home + "/personal-" + phase;
    const output = await execute(binary, [], home + "/desktop", {
      ADE_NATIVE_UI: "1", ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1", ADE_TEST_HOME: state,
      ...(phase ? {ADE_OPENCODE_DIR: project, OPENCODE_DISABLE_PROJECT_CONFIG: undefined} : {}),
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const count = phase + 1;
    // CLI, then one manual investigation, its follow-up and one new assignment per profile.
    for (const calls of [started, completed])
      assert.deepEqual(calls, [issue, ...Array(count).fill([issue, issue, "REL-4828"]).flat()]);
    assert.deepEqual(resumed, Array(count).fill(issue), "Only the follow-up may continue a case");
    assert.deepEqual(questions, Array.from({length: count}, () =>
      ["先確認受影響的服務與時間區間", "手冊建議先確認資料來源"]).flat());
    const db = new DatabaseSync(state + "/investigations.sqlite", {readOnly: true});
    try {
      const rows = db.prepare("SELECT body FROM cases").all().map(r => JSON.parse(r.body));
      const session = rows.find(c => c.id === issue).sessions.standard;
      assert.equal(session.model, "fixture/" + model, "Persisted model differs from routed model");
      assert.equal(session.runtime, "OpenCode · watcher");
      assert.equal(session.turns.filter(t => t.chat_message).length, 2);
      assert(!rows.some(c => JSON.stringify(c).includes(key)), "Credential persisted");
      const {data} = db.prepare("SELECT data FROM workspace WHERE id=1").get();
      const sample = require("../../apps/desktop/src/testVerbatimFinal.json");
      const direct = JSON.parse(data).agent.messages.filter(m=>m.question===sample.questionReceipts.direct);
      assert.equal(direct.length,2,"Missing personal direct receipts");
      assert(direct.every(m=>m.text===sample.receipt && !m.evidence.length && !m.retry && !m.advice));
      assert.doesNotMatch(data + JSON.stringify(rows), /請分析 CI-3142 延遲原因及影響|如何判斷服務延遲的影響範圍|先確認受影響的服務與時間區間|手冊建議先確認資料來源/);
    } finally { db.close(); }
    console.log("PASS personal", model, "general, SOP, Ticket button, chat follow-up via Skill and MCP; one automatic new assignment, no startup dispatch");
  }
}
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { if (e.code === "ESRCH") return false; throw e; }
}

// A crashed or timed-out desktop cannot reap its separate OpenCode process
// group. Recheck the unique fixture paths before signalling any survivor.
async function cleanupAfterFailure() {
  const run = (file, args) => spawnSync(file, args, { encoding: "utf8" }).stdout?.trim() || "";
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    const matches = run("/usr/bin/pgrep", ["-f", home + "/"]);
    if (!matches) return;
    for (const pid of matches.split("\n")) {
      const cmd = run("/bin/ps", ["-ww", "-p", pid, "-o", "args="]);
      if (!cmd.startsWith(home + "/bin/opencode serve ") &&
          !cmd.endsWith(" " + path.join(__dirname, "desk.cjs") + " " + pids) &&
          !cmd.endsWith(" " + path.join(__dirname, "cleanup-child.cjs") + " " + pids)) continue;
      try { process.kill(Number(pid), signal); }
      catch (err) { if (err.code !== "ESRCH") throw err; }
    }
    await sleep(500);
  }
}
async function single(cli) {
  const events = (await cli("run", "--format", "json", question)).trim().split("\n").map(JSON.parse);
  const text = events.find(event => event.type === "text");
  assert(text, "no CLI response");
  const answer = JSON.parse(text.part.text);
  assert.deepEqual(answer.evidence, [issue + " 工單延遲", issue + " 監控 231ms"]);
  assert.deepEqual(completed, [issue]);
  console.log("PASS CLI", answer.evidence.join(" / "), "via watcher, review-evidence, desk_ticket, desk_monitor");
  if (mode === "--cli") {
    expectedModel = "watcher-model";
    await execute("opencode", ["run", "--format", "json", question], projectProfile(),
      {OPENCODE_DISABLE_PROJECT_CONFIG: undefined});
    assert.deepEqual(completed, [issue, issue]);
    console.log("PASS project Agent model override", expectedModel, "with the global Skill and MCP");
  } else {
    const readSession = () => cli("export", text.part.sessionID);
    const before = JSON.parse(await readSession());
    assert(before.messages.length > 0);
    if (company) {
      await company.check(home, provider.address().port, extra => {
        if (extra.ADE_KUMA_PORT) {
          // The monitoring desk uses the same global tools and login, but
          // OpenCode selects its project Agent's model for this workspace.
          expectedModel = "watcher-model";
          extra = {...extra, ADE_OPENCODE_DIR: projectProfile(), OPENCODE_DISABLE_PROJECT_CONFIG: undefined};
        }
        return execute(binary, extra.ADE_INSPECT_PARITY ? ["--inspect"] : [], home + "/desktop", extra);
      }, { started, completed, resumed, key, picker, previewOnly:mode === "--preview" });
    } else if (personal) {
      await testPersonal();
    } else await testAde(answer.evidence);
    assert.deepEqual(JSON.parse(await readSession()), before, "ADE changed the separate CLI conversation");
    if (!analysisFixture) console.log("PASS parallel cases, follow-up context, unchanged CLI conversation, no duplicate requests");
  }
}
async function main() {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  setup(provider.address().port);
  const cli = (...args) => execute("opencode", args, home + "/manual");
  console.log("OpenCode", (await cli("--version")).trim());
  if (shift) await shift.run({home, port: provider.address().port, cli,
    desktop: extra => execute(binary, [], home + "/desktop", extra),
    started, completed, resumed, key, pids});
  else await single(cli);
  for (const [file, data] of files)
    assert(fs.readFileSync(file, "utf8") === data, "fixture profile changed " + path.basename(file));
  const workers = new Set(fs.readFileSync(pids, "utf8").trim().split(/\s+/).map(Number));
  for (let i = 0; i < 20 && [...workers].some(alive); i++) await sleep(50);
  assert.deepEqual([...workers].filter(alive), [], "OpenCode or MCP workers still running");
  console.log("PASS profile unchanged, OpenCode and MCP workers stopped");
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
main().catch(async error => {
  await cleanupAfterFailure();
  throw error;
}).finally(() => {
  stop();
  provider.close();
  provider.closeAllConnections();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

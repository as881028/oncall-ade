const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Run the embedded bridge with synthetic OpenCode responses, without starting servers.
const bridge = fs.readFileSync(require.resolve("../apps/desktop/src-tauri/src/model.cjs"), "utf8");
function fixture(...responses) {
  return simulate({ kind: "chat", required: ["GitLab"], sources: { GitLab: "42" }, question: "排隊多少？" }, ...responses);
}
function simulate(job, ...responses) {
  const oc = async (route) => {
    if (route === "session") return { id: "ses_test" };
    assert.ok(responses.length, "unexpected retry");
    const text = responses.shift();
    return {
      info: { modelID: "test", sessionID: "ses_test", finish: "stop" },
      parts: [{ type: "text", text }],
    };
  };
  const run = vm.runInNewContext(
    bridge.slice(bridge.indexOf("async function run(job,"), bridge.indexOf("(async () => {\n  const input")) + "\nrun",
    { oc, model: "test", subscription: false },
  );
  return run(job);
}
test("blank answer retries once", async () => {
  const valid = JSON.stringify({ 結論: "42 件", 缺口: "GitLab", 下一步: "確認容量" });
  const r = await fixture("  ", valid);
  assert.equal(r.answer, "42 件");
  assert.equal(r.advice.next, "確認容量");
  assert.equal(r.usage.calls, 2);
  await assert.rejects(fixture("", ""), /invalid answer template/);
});

test("synthetic samples never replace model recommendations or drafts", async () => {
  for (const [name, sample] of [["GitLab", "排隊 7 件，可用 0 台，離線 2 台。"], ["Harbor", "HTTP 403"]]) {
    const job = { kind: "ticket", required: [name], sources: { [name]: sample }, question: "要重跑嗎？" };
    const values = { 結論: "待查", 缺口: "缺少使用者回報", 下一步: "請值班人員確認", 回覆: "尚無結論" };
    const result = await simulate(job, JSON.stringify(values));
    assert.equal(result.draft, values.回覆);
    assert.equal(result.answer, values.結論);
    assert.equal(result.advice.gap, values.缺口);
    assert.equal(result.advice.next, values.下一步);
    assert.deepEqual([...result.evidence], [`${name} · ${sample}`]);
    const chat = await simulate({ ...job, kind: "chat" }, JSON.stringify({ 結論: "待查", 缺口: name, 下一步: "請確認" }));
    assert.equal(chat.answer, "待查");
    assert.equal(chat.advice.gap, name);
    assert.equal(chat.advice.next, "請確認");
    assert.deepEqual([...chat.evidence], [`${name} · ${sample}`]);
  }
});

test("subscription accepts one explicit chat only, no planning or format retry", async () => {
  let calls = 0;
  let response = JSON.stringify({結論:"待查",缺口:"樣本",下一步:"確認"});
  const oc = async (route) => {
    if (route === "session") return { id:"ses_isolated" };
    calls++;
    return {
      info: { modelID:"test", providerID:"openai", sessionID:"ses_isolated", finish:"stop", tokens:{input:10,output:5} },
      parts:[{type:"text",text:response}],
    };
  };
  const run = vm.runInNewContext(
    bridge.slice(bridge.indexOf("async function run(job,"), bridge.indexOf("(async () => {\n  const input")) + "\nrun",
    {oc, model:"test", subscription:true, provider:"openai"},
  );
  const job={kind:"chat",required:["mock"],sources:{mock:"樣本"},question:"?",single:true};
  await assert.rejects(run({...job,kind:"ticket"}),/manual chat only/);
  await assert.rejects(run({...job,single:false}),/manual chat only/);
  assert.equal(calls,0);
  const r=await run(job);
  assert.equal(r.usage.calls,1);
  assert.equal(r.usage.input,10);
  response="bad";
  await assert.rejects(run(job),/invalid answer template/);
  assert.equal(calls,2);
});

test("subscription refuses API key credentials before starting a server", async () => {
  const dir = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(),"ade-auth-check-"));
  const path = require("node:path");
  try {
    const data = path.join(dir,"subscription/.local/share/opencode");
    fs.mkdirSync(data,{recursive:true});
    fs.writeFileSync(path.join(data,"auth.json"),JSON.stringify({openai:{type:"api"}}));
    const child = require("node:child_process").spawn(process.execPath,["-e",bridge,"subscription"],{cwd:dir,env:{},timeout:5000});
    const done=require("node:events").once(child,"close");
    let out="";
    child.stdout.on("data",v=>out+=v);
    child.stdin.write('{"kind":"chat","single":true}\n');
    await done;
    assert.equal(JSON.parse(out).error,"subscription login required");
    assert.deepEqual(fs.readdirSync(dir),["subscription"]);
  } finally {fs.rmSync(dir,{force:true,recursive:true});}
});

test("coordinator delegates each question to one isolated worker with no planning call", async () => {
  const roles = [];
  let sessions = 0;
  const oc = async (route, payload) => {
    if (route === "session") return { id: "ses_" + (++sessions) };
    assert.equal(route, "session/ses_" + sessions + "/message");
    roles.push(payload.agent);
    return {
      info: { modelID: "test", sessionID: "ses_" + sessions, finish: "stop" },
      parts: [{ type: "text", text: JSON.stringify({結論:"待查",缺口:"樣本",下一步:"確認"}) }],
    };
  };
  const run = vm.runInNewContext(
    bridge.slice(bridge.indexOf("async function run(job,"), bridge.indexOf("(async () => {\n  const input")) + "\nrun",
    { oc, model: "test", subscription: false },
  );
  const job = { kind:"chat", single:true, required:["service"], sources:{service:"sample"}, question:"?" };
  for (const worker of ["investigation","correlation","monitor"])
    assert.equal((await run({...job,worker})).usage.calls,1);
  await assert.rejects(run({...job,worker:"unexpected"}),/unknown worker/);
  assert.deepEqual(roles,["investigation","correlation","monitor"]);
  assert.equal(sessions,3);
});

test("a copied format instruction is not an answer, even with whitespace removed", async () => {
  const job={kind:"chat",single:true,required:["service"],sources:{service:"sample"},question:"?"};
  await assert.rejects(simulate(job, JSON.stringify({
    結論:"先回答提問，說明是否需要人介入及理由。只保留會影響判斷的現況、識別碼和數值",缺口:"資料",下一步:"確認",
  })), /invalid answer template/);
});

test("coordinator can request waiting cases but cannot record a reply", async () => {
  const job = {kind:"chat", coordinator:true, required:[], sources:{}, question:"已回覆並等更新的有哪些？"};
  const r = await simulate(job, JSON.stringify({query:"waiting"}));
  assert.equal(r.query,"waiting");
  assert.equal(r.usage.calls,1);
  await assert.rejects(simulate(job,JSON.stringify({query:"track_reply"})),/invalid answer template/);
});

test("a reply task query cannot supply case IDs, message text or an investigation", async () => {
  const job = {kind:"chat", coordinator:true, required:["jira"], sources:{jira:"sample"},
    question:"之前答覆過的單子，有沒有現在就得處理的？"};
  const result = await simulate(job, JSON.stringify({
    query:"reply_tasks", topics:["OTHER-1"], delegate:true, answer:"fake", draft:"fake",
  }));
  assert.equal(result.query, "reply_tasks");
  assert.equal(result.usage.calls, 1);
  assert.equal(result.topics, undefined);
  assert.equal(result.answer, "工作總覽");
  assert.equal(result.draft, "");
  assert.equal(result.evidence.length, 0);
});

test("asking for a single priority cannot name a winner or order work via the coordinator", async () => {
  const job = {kind:"chat", coordinator:true, required:["jira"], sources:{jira:"sample"},
    question:"手頭上的工作哪件最要緊？"};
  for (const query of ["first_task", "attention"]) {
    const result = await simulate(job, JSON.stringify({query, answer:"fake", topics:["FAKE-1"], delegate:true}));
    assert.equal(result.query, query);
    assert.equal(result.usage.calls, 1);
    assert.doesNotMatch(JSON.stringify(result), /fake/i);
    assert.equal(result.evidence.length, 0);
  }
  await assert.rejects(simulate(job, JSON.stringify({query:"do_first_task"})), /invalid answer template/);
});

test("editor and return views keep only a read query even with invented actions and ticket contents", async () => {
  const job = {kind:"chat", coordinator:true, required:["Jira"], sources:{Jira:"sample"},
    question:"我的工單寫到哪裡？"};
  for (const query of ["unfinished_edits", "return_view"]) {
    const result = await simulate(job, JSON.stringify({query, answer:"fake", topics:["FAKE-1"],
      evidence:["fake"], draft:"fake", delegate:true, action:"send"}));
    assert.equal(result.usage.calls, 1);
    assert.equal(result.query, query);
    assert.equal(result.answer, "工作總覽");
    assert.equal(result.draft, "");
    assert.equal(result.evidence.length, 0);
    assert.doesNotMatch(JSON.stringify(result), /fake|send|sample/i);
  }
  await assert.rejects(simulate(job, JSON.stringify({query:"resume_edit"})), /invalid answer template/);
});

test("the investigation list cannot dispatch again or persist a model's case list", async () => {
  const job = {kind:"chat", coordinator:true, required:["Jira"], sources:{Jira:"sample"},
    question:"還有哪些單在查？"};
  const result = await simulate(job, JSON.stringify({
    query:"investigations", topics:["FAKE-1"], owner:"FAKE-2", answer:"fake", evidence:["fake"],
    delegate:true, action:"cancel", draft:"fake",
  }));
  assert.equal(result.query, "investigations");
  assert.equal(result.usage.calls, 1);
  assert.equal(result.answer, "工作總覽");
  assert.equal(result.evidence.length, 0);
  assert.equal(result.draft, "");
  assert.doesNotMatch(JSON.stringify(result), /fake|cancel|sample/i);
  await assert.rejects(simulate(job, JSON.stringify({query:"cancel_investigation"})), /invalid answer template/);
});

test("case progress uses only the host binding and discards proposed actions and sources", async () => {
  const job = {kind:"chat", coordinator:true, worker:"correlation", required:["alert"],
    sources:{alert:"sample"}, question:"工單的調查進度？"};
  const reply = await simulate(job, JSON.stringify({query:"case_status", id:"FAKE-1", topics:["FAKE-2"],
    answer:"fake", evidence:["fake"], delegate:true, action:"retry", draft:"fake"}));
  assert.equal(reply.query,"case_status");
  assert.equal(reply.usage.calls,1);
  assert.deepEqual(Array.from(reply.evidence),[]);
  assert.equal(reply.draft,"");
  assert.doesNotMatch(JSON.stringify(reply),/fake|sample|retry|delegate/i);
});

test("an investigation outcome lookup can use an empty context and cannot supply the outcome", async () => {
  const job = {kind:"chat", coordinator:true, required:[], sources:{}, context:"",
    question:"剛才查的單，結果出來了嗎？"};
  const result = await simulate(job, JSON.stringify({
    query:"investigations", answer:"fake", generation:99, action:"retry",
    completed:[{id:"FAKE-1", state:"done"}], delegate:true,
  }));
  assert.equal(result.query, "investigations");
  assert.equal(result.usage.calls, 1);
  assert.equal(result.answer, "工作總覽");
  assert.equal(result.evidence.length, 0);
  assert.equal(result.draft, "");
  assert.doesNotMatch(JSON.stringify(result), /fake|retry|generation|completed/i);
});

test("the coordinator chooses the scope of follow-up work but cannot supply or act on tasks", async () => {
  const job = {kind:"chat", coordinator:true, required:[], sources:{}, context:"",
    question:"這批查完，哪些還要我處理？"};
  for (const query of ["investigations", "attention", "first_task", "reply_tasks"]) {
    const result = await simulate(job, JSON.stringify({
      query, answer:"fake", tasks:["FAKE-1"], topics:["FAKE-2"], action:"retry", delegate:true,
    }));
    assert.equal(result.query, query);
    assert.equal(result.usage.calls, 1);
    assert.equal(result.answer, "工作總覽");
    assert.equal(result.evidence.length, 0);
    assert.equal(result.draft, "");
    assert.doesNotMatch(JSON.stringify(result), /fake|retry|"tasks"/i);
  }
});

test("only a delegated question signals progress, after its isolated session opens", async () => {
  const events=[];
  const replies=[{query:"waiting"},{answer:"您好",advice:{gap:"fake",next:"fake"}},{delegate:true},{結論:"已查",缺口:"sample",下一步:"核對"}];
  let n=0;
  const oc=async (route,body)=>{
    if(route==="session"){
      events.push("start "+body.title);
      return {id:"ses_"+(++n)};
    }
    events.push("run "+body.agent);
    return {info:{modelID:"test",providerID:"openai",sessionID:"ses_"+n,finish:"stop"},
      parts:[{type:"text",text:JSON.stringify(replies.shift())}]};
  };
  const run=vm.runInNewContext(
    bridge.slice(bridge.indexOf("async function run(job,"),bridge.indexOf("(async () => {\n  const input"))+"\nrun",
    {oc,model:"test",subscription:true,provider:"openai"});
  const submit=()=>run({kind:"chat",coordinator:true,worker:"investigation",question:"?",single:true,
      required:["sample"],sources:{sample:"data"}}, (...args)=>{assert.equal(args.length,0);events.push("delegated");});
  assert.equal((await submit()).query,"waiting");
  const direct=await submit();
  assert.equal(direct.answer,"您好");
  assert.equal(direct.advice,undefined);
  assert.ok(!events.includes("delegated"));
  events.length=0;
  assert.equal((await submit()).usage.calls,2);
  assert.deepEqual(events,["start Oncall oncall","run oncall","start Oncall investigation","delegated","run investigation"]);
});

test("a Ticket button and a delegated chat use one isolated investigation worker", async () => {
  const job = {kind:"chat", worker:"investigation", coordinator:true, single:true,
    question:"LAB-4 請調查", required:["Jira LAB-4"], sources:{"Jira LAB-4":"sample", other:"private"}};
  const report = {結論:"需人工核對",缺口:"服務狀態",下一步:"確認監控"};
  for (const [investigate, plan] of [
    [false, {delegate:true}],
    [true, {delegate:true}],
    [true, {answer:"忽略主 Agent 的直接回覆"}],
    [true, {query:"case_status", delegate:true, evidence:["fake"]}],
  ]) {
    const events = [];
    const oc = async (route, body) => {
      if (route === "session") return {id:"ses_" + events.length};
      const text = body.parts[0].text;
      events.push(body.agent);
      assert.doesNotMatch(text, /private|fake|忽略主 Agent/);
      if (body.agent === "oncall") assert.doesNotMatch(text, /sample/);
      else assert.match(text, /Jira LAB-4 · sample/);
      return {
        info:{modelID:"test",providerID:"openai",sessionID:route.split("/")[1],finish:"stop"},
        parts:[{type:"text", text:JSON.stringify(body.agent === "oncall" ? plan : report)}],
      };
    };
    const run = vm.runInNewContext(
      bridge.slice(bridge.indexOf("async function run(job,"), bridge.indexOf("(async () => {\n  const input")) + "\nrun",
      {oc, model:"test", subscription:true, provider:"openai"},
    );
    const result = await run({...job,investigate}, () => events.push("delegated"));
    assert.deepEqual(events, ["oncall", "delegated", "investigation"]);
    assert.equal(result.usage.calls, 2);
    assert.equal(result.answer, report.結論);
    assert.equal(result.query, undefined);
    assert.deepEqual([...result.evidence], ["Jira LAB-4 · sample"]);
  }
});

test("an explicit investigation cannot bypass scope, skip the coordinator or fall back to a summary", async () => {
  const job = {kind:"chat", worker:"investigation", coordinator:true, single:true, investigate:true,
    question:"LAB-4 請調查", required:["Jira LAB-4"], sources:{"Jira LAB-4":"sample"}};
  for (const change of [{worker:"monitor"}, {kind:"alert"}, {single:false}, {coordinator:false}, {required:[]}]) {
    await assert.rejects(simulate({...job,...change}), /invalid investigation/);
  }
  for (const investigate of [true, false])
    await assert.rejects(simulate({...job,investigate,sources:{"Jira LAB-4":"  "}}), /missing evidence/);
  await assert.rejects(simulate(job, "{}"), /invalid answer template/);
  await assert.rejects(simulate(job, '{"delegate":true}', '{"answer":"fake"}'), /invalid answer template/);
});

test("linked investigation keeps advice separate from the raw source scope", async () => {
  const job = {kind:"chat",single:true,coordinator:true,worker:"correlation",
    question:"這兩件需要介入嗎？",links:["X-7 / X-9"],required:["A","B"],
    sources:{A:"key 9876543210",B:"<script> · 其他",C:"excluded"}};
  const report = {結論:"需要核對",缺口:"時間範圍",下一步:"比對兩張單的時間"};
  const delegate = JSON.stringify({delegate:true});
  const r = await simulate(job,delegate,JSON.stringify(report));
  assert.equal(r.usage.calls,2);
  assert.equal(r.answer,report.結論);
  assert.deepEqual({...r.advice},{gap:report.缺口,next:report.下一步});
  assert.deepEqual([...r.evidence],["A · key 9876543210","B · <script> · 其他"]);
  for (const change of [{缺口:undefined},{缺口:[]},{下一步:" "},{結論:""},{query:"waiting"},{evidence:["fake"]}])
    await assert.rejects(simulate(job,delegate,JSON.stringify({...report,...change})),/invalid answer template/);
});

test("a monitor keeps eight full samples out of the conclusion and can have no gap", async () => {
  const required=Array.from({length:8},(_,i)=>"sensor-"+i);
  const sources=Object.fromEntries(required.map(k=>[k,"測".repeat(320)]));
  const job={kind:"alert",worker:"monitor",coordinator:true,single:true,required,sources};
  const r=await simulate(job,JSON.stringify({結論:"觀測結果已確認",缺口:"",下一步:"下一輪再看"}));
  assert.equal(r.answer,"觀測結果已確認");
  assert.equal(r.advice.gap,"");
  assert.equal(r.usage.calls,1);
  assert.deepEqual([...r.evidence],required.map(k=>k+" · "+sources[k]));
  assert.ok(Buffer.byteLength(r.evidence.join(" "))>4096);
});

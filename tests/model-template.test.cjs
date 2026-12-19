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
  const valid = JSON.stringify({ 回答: "42 件", 依據: "GitLab", 下一步: "確認容量" });
  const r = await fixture("  ", valid);
  assert.match(r.answer, /^回答：42 件/);
  assert.equal(r.usage.calls, 2);
  await assert.rejects(fixture("", ""), /invalid answer template/);
});

test("synthetic samples never replace model recommendations or drafts", async () => {
  for (const [name, sample] of [["GitLab", "排隊 7 件，可用 0 台，離線 2 台。"], ["Harbor", "HTTP 403"]]) {
    const job = { kind: "ticket", required: [name], sources: { [name]: sample }, question: "要重跑嗎？" };
    const values = { 現況: "待查", 影響: "待查", 下一步: "請值班人員確認", 回覆: "尚無結論" };
    const result = await simulate(job, JSON.stringify(values));
    assert.equal(result.draft, values.回覆);
    assert.equal(result.answer, `現況：待查\n依據：${name} · ${sample}\n影響：待查\n下一步：請值班人員確認`);
    const chat = await simulate({ ...job, kind: "chat" }, JSON.stringify({ 回答: "待查", 依據: name, 下一步: "請確認" }));
    assert.equal(chat.answer, `回答：待查\n依據：${name}\n下一步：請確認`);
  }
});

test("subscription accepts one explicit chat only, no planning or format retry", async () => {
  let calls = 0;
  let response = JSON.stringify({回答:"待查",依據:"樣本",下一步:"確認"});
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
      parts: [{ type: "text", text: JSON.stringify({回答:"待查",依據:"樣本",下一步:"確認"}) }],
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
    回答:"直接說明查到的結果，包含系統名稱與數字或HTTP狀態碼",依據:"資料",下一步:"確認",
  })), /invalid answer template/);
});

test("coordinator can request waiting cases but cannot record a reply", async () => {
  const job = {kind:"chat", coordinator:true, required:[], sources:{}, question:"已回覆並等更新的有哪些？"};
  const r = await simulate(job, JSON.stringify({query:"waiting"}));
  assert.equal(r.query,"waiting");
  assert.equal(r.usage.calls,1);
  await assert.rejects(simulate(job,JSON.stringify({query:"track_reply"})),/invalid answer template/);
});

test("only a delegated question signals progress, after its isolated session opens", async () => {
  const events=[];
  const replies=[{query:"waiting"},{answer:"您好"},{delegate:true},{回答:"已查",依據:"sample",下一步:"核對"}];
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
  assert.equal((await submit()).answer,"您好");
  assert.ok(!events.includes("delegated"));
  events.length=0;
  assert.equal((await submit()).usage.calls,2);
  assert.deepEqual(events,["start Oncall oncall","run oncall","start Oncall investigation","delegated","run investigation"]);
});

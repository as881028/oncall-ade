// Default to offline replay. Narrow live modes run only the requested group.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawn, spawnSync} = require("node:child_process");

const host = path.resolve(__dirname, "../apps/desktop/src-tauri");
const runtime = path.join(os.homedir(), ".local/share/oncall-ade/runtime");

function contract(replies, test = "routing_contract") {
  const env = {...process.env};
  delete env.ADE_QUERY_REPLIES;
  if (replies) env.ADE_QUERY_REPLIES = JSON.stringify(replies);
  const run = spawnSync("cargo", ["test", "--locked", "--offline",
    "model::live_queries::" + test, "--", "--ignored", "--exact", "--nocapture"],
    {cwd:host, env, encoding:"utf8"});
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.match(run.stdout, /test result: ok\. 1 passed/);
  return run.stdout.split("\n");
}

function query(job) {
  const bridge = fs.readFileSync(path.join(host, "src/model.cjs"), "utf8");
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(runtime, "node"), ["-e", bridge, "subscription"], {
      cwd:runtime, env:{}, stdio:["pipe","pipe","ignore"], timeout:175000
    });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", part => { stdout += part; });
    child.once("error", reject);
    child.stdin.once("error", reject);
    child.once("close", code => {
      if (code !== 0 || !stdout.trim()) return reject(Error("Subscription bridge stopped without a result"));
      resolve(stdout.trim().split("\n"));
    });
    // The bridge treats EOF as cancellation and exits after its first answer.
    child.stdin.write(JSON.stringify(job) + "\n");
  });
}

const linkedGroups = {
  case: ["case_status","case_status","delegate","delegate"],
  reply: ["case_status","case_status","delegate"],
  comment: ["case_status","case_status","case_status","delegate"],
};

async function linkedCases(live, group) {
  const followup = group !== "case";
  const test = group + "_routing_contract";
  const jobs = contract(undefined,test).filter(s => s.startsWith("ADE query ")).map(s => JSON.parse(s.slice(10)));
  assert.deepEqual(jobs.map(j => j.expected),linkedGroups[group]);
  const replies = [];
  for (const [index,{job,expected}] of jobs.entries()) {
    assert.deepEqual(job.required,["Jira LAB-101","Uptime Kuma KUMA-1"]);
    assert.deepEqual(Object.keys(job.sources),job.required);
    assert.equal(job.worker,"correlation");
    if (followup) assert.doesNotMatch(JSON.stringify(job),/reply_comment|comment_epoch|verifiedActor|lab-reporter|contact|登記回覆後/);
    const evidence = job.required.map(k => k + " · " + job.sources[k]);
    const delegated = expected === "delegate";
    let result = delegated
      ? {answer:"待查證", evidence, draft:""}
      : {query:expected, answer:"工作總覽", evidence:[], draft:""};
    if (live) {
      const events = (await query(job)).map(JSON.parse);
      result = events.pop();
      if (result.error) throw Error(result.error);
      console.log(group,index+1,result.model,"calls",result.usage?.calls,
        "delegations",events.length,"query",result.query ?? "none");
      if (followup && delegated) {
        console.log("Worker",result.answer,"Gap",result.advice?.gap,"Next",result.advice?.next);
        assert.ok(result.advice?.gap.trim(), "The worker has no comment text or user impact data");
      }
      assert.deepEqual(events,delegated ? [{event:"delegated"}] : []);
      assert.equal(result.usage?.calls,delegated ? 2 : 1);
      assert.equal(result.query,delegated ? undefined : expected);
      assert.deepEqual(result.evidence,delegated ? evidence : []);
      assert.equal(result.draft,"");
    }
    replies.push(result);
  }
  const output = contract(replies,test);
  const checks = output.filter(s=>s.startsWith("PASS host "));
  assert.deepEqual(checks,jobs.map(({expected},i) => `PASS host ${expected} #${i+1}`));
  // Pass the host's actual receipt into the same live view as the desktop.
  const {statusQueries} = require("../apps/desktop/src/returnStatus.ts");
  const {caseStatus} = require("../apps/desktop/src/caseStatus.ts");
  const {scheduleRows} = require("../apps/desktop/src/schedule.ts");
  const cards = output.filter(s=>s.startsWith("ADE card ")).map(s=>JSON.parse(s.slice(9)));
  assert.equal(cards.length,linkedGroups[group].filter(route => route === "case_status").length);
  for (const [index,b] of cards.entries()) {
    const m = b.agent.messages[0], lookup = statusQueries(b,"case_status");
    assert.equal(lookup.latest.get("LAB-101"),m.number);
    assert.deepEqual(m.topics,["LAB-101"]);
    const view = caseStatus(b,lookup.visible.get(m.number).id,b.now);
    assert.equal(view.main.id,"LAB-101");
    assert.equal(view.main.progress,undefined);
    if (followup) {
      // In both groups the second ticket is waiting without a verified
      // incoming comment. Do not infer read access from a timestamp alone.
      const waiting = index === 1;
      const deadlines = scheduleRows(b,b.now).filter(r=>r.kind==="follow_up").map(r=>[r.id,r.at]);
      const ticket = b.cases[view.main.id];
      assert.equal(view.gap,false);
      assert.equal(ticket.signal.origin,"Jira");
      assert.equal(!!ticket.comment_epoch,!waiting);
      assert.equal(view.reply.state,waiting ? "waiting" : "comment");
      assert.equal(view.reply.at,waiting ? undefined : 1797678017);
      assert.match(view.reply.text,waiting ? /無法確認/ : /其他人新增公開留言/);
      assert.deepEqual(deadlines,waiting ? [["LAB-101",1797678912]] : []);
      assert.equal(caseStatus(b,"KUMA-1",b.now).reply,undefined);
      assert.doesNotMatch(JSON.stringify(m),/reply_comment|comment_epoch|登記回覆後|新留言時間/);
      console.log("Card",view.main.id,view.reply.text,view.reply.at ?? deadlines[0][1]);
      continue;
    }
    assert.deepEqual(view.related.map(row=>[row.id,row.role,row.progress.label]),
      [["KUMA-1","共用調查","等待執行"]]);
  }
  console.log(live ? "Subscription" : "Offline",group,checks.join(", "));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !["--live", "--live-investigations", "--live-case", "--live-replies", "--live-comments"].includes(args[0]))) {
    throw Error("Usage: node tests/subscription-queries.cjs [--live | --live-investigations | --live-case | --live-replies | --live-comments]");
  }
  const [mode] = args;
  const jobs = contract().filter(s => s.startsWith("ADE query ")).map(s => JSON.parse(s.slice(10)));
  assert.deepEqual(jobs.map(row => row.expected),
    ["unfinished_edits","attention","return_view","first_task","investigations","investigations","investigations"]);
  assert.deepEqual(jobs.filter(row => row.expected === "investigations").map(row => row.job.question),
    ["還有哪些單在查？","剛才查的單，結果出來了嗎？","這批查完，哪些還要我處理？"]);
  const replies = [];
  let liveCount = 0;
  for (const [index, {job, expected}] of jobs.entries()) {
    assert.deepEqual(job, {question:job.question, kind:"chat", context:"", required:[],
      single:true, sources:{}, worker:"investigation"});
    let reply = {query:expected, answer:"工作總覽", evidence:[], draft:""};
    if (mode === "--live" || (mode === "--live-investigations" && expected === "investigations")) {
      const lines = await query(job);
      assert.equal(lines.length, 1, "Unexpected delegation or extra answer");
      const result = JSON.parse(lines[0]);
      if (result.error) throw Error(result.error);
      console.log("Subscription", "#" + (index + 1), result.model, expected, result.query, "calls", result.usage?.calls);
      assert.equal(result.usage?.calls, 1);
      const {query:route, answer, evidence, draft} = result;
      assert.deepEqual({query:route, answer, evidence, draft}, reply);
      reply = {query:route, answer, evidence, draft};
      liveCount++;
    } else {
      console.log("Offline", "#" + (index + 1), expected);
    }
    replies.push(reply);
  }
  const checks = contract(replies).filter(s => s.startsWith("PASS host "));
  assert.equal(checks.length, jobs.length);
  assert.deepEqual(checks, jobs.map(({expected}, index) => `PASS host ${expected} #${index + 1}`));
  console.log("Host replay", liveCount, "subscription,", jobs.length - liveCount, "offline", checks.join(", "));
  await linkedCases(mode === "--live" || mode === "--live-case","case");
  await linkedCases(mode === "--live" || mode === "--live-replies","reply");
  await linkedCases(mode === "--live" || mode === "--live-comments","comment");
}

main().catch(error => {console.error(error.message); process.exitCode = 1;});

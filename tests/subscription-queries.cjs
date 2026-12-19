// Without --live this only generates requests and exercises offline replay.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawn, spawnSync} = require("node:child_process");

const host = path.resolve(__dirname, "../apps/desktop/src-tauri");
const runtime = path.join(os.homedir(), ".local/share/oncall-ade/runtime");

function contract(replies) {
  const env = {...process.env};
  delete env.ADE_QUERY_REPLIES;
  if (replies) env.ADE_QUERY_REPLIES = JSON.stringify(replies);
  const run = spawnSync("cargo", ["test", "--locked", "--offline",
    "model::live_queries::routing_contract", "--", "--ignored", "--exact", "--nocapture"],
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

async function main() {
  const live = process.argv[2] === "--live";
  const jobs = contract().filter(s => s.startsWith("ADE query ")).map(s => JSON.parse(s.slice(10)));
  assert.deepEqual(jobs.map(row => row.expected),
    ["unfinished_edits","attention","return_view","first_task","investigations","investigations"]);
  assert.deepEqual(jobs.filter(row => row.expected === "investigations").map(row => row.job.question),
    ["還有哪些單在查？","剛才查的單，結果出來了嗎？"]);
  const replies = [];
  for (const {job, expected} of jobs) {
    assert.deepEqual(job, {question:job.question, kind:"chat", context:"", required:[],
      single:true, sources:{}, worker:"investigation"});
    let reply = {query:expected, answer:"工作總覽", evidence:[], draft:""};
    if (live) {
      const lines = await query(job);
      assert.equal(lines.length, 1, "Unexpected delegation or extra answer");
      const result = JSON.parse(lines[0]);
      if (result.error) throw Error(result.error);
      console.log(result.model, expected, result.query, "calls", result.usage?.calls);
      assert.equal(result.usage?.calls, 1);
      const {query:route, answer, evidence, draft} = result;
      assert.deepEqual({query:route, answer, evidence, draft}, reply);
      reply = {query:route, answer, evidence, draft};
    }
    replies.push(reply);
  }
  const checks = contract(replies).filter(s => s.startsWith("PASS host "));
  assert.equal(checks.length, jobs.length);
  assert.deepEqual(checks, jobs.map(({expected}, index) => `PASS host ${expected} #${index + 1}`));
  console.log(live ? "Subscription replay" : "Offline replay", checks.join(", "));
}

main().catch(error => {console.error(error.message); process.exitCode = 1;});

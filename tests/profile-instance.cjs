// Isolated launches only. Suspend the first desktop before its smoke flow can exit.
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const root = fs.mkdtempSync(join(require("node:os").tmpdir(), "ade personal "));
const exe = resolve(process.argv[2] || "apps/desktop/src-tauri/target/debug/oncall-ade");
const profile = join(root, "my settings.json");
const env = {...process.env, ADE_PROFILE:profile, ADE_TEST_HOME:root,
  ADE_EMPTY_WORKSPACE:"1", ADE_KUMA_PORT:undefined, ADE_SOURCE_LAB:undefined,
  ADE_PLATFORM_TEST:undefined, ADE_TEST_VISIBLE:process.env.ADE_TEST_VISIBLE, ADE_OC_ROOTS:undefined};
function run(args, extra = {}) {
  const res = spawnSync(exe, args, {env:{...env,...extra}, encoding:"utf8", timeout:30000,killSignal:"SIGKILL"});
  assert.ifError(res.error);
  return res;
}
let child;
try {
  assert.equal(run(["--init-profile"]).status,0);
  assert.equal(fs.statSync(profile).mode & 0o777,0o600);
  assert.ok(!("local_model" in JSON.parse(fs.readFileSync(profile))));
  assert.equal(JSON.parse(fs.readFileSync(profile)).opencode,true);
  assert.match(run(["--doctor"]).stdout,/預設模式 OpenCode（由 OpenCode 選擇模型）/);
  for (const key of ["opencode","chatgpt"]) {
    fs.writeFileSync(profile,JSON.stringify({[key]:false}));
    assert.match(run(["--doctor"]).stdout,/預設模式 來源摘要/);
  }
  fs.writeFileSync(profile, JSON.stringify({chatgpt:false,company:{
    analysis_engine:"gateway",model:"legacy-model",model_port:1,
  }}));
  const migrated = run(["--doctor"]);
  assert.equal(migrated.status,0,migrated.stderr);
  assert.match(migrated.stdout,/舊 gateway 設定已改由 OpenCode/);
  assert.match(migrated.stdout,/預設模式 公司 OpenCode/);
  assert.doesNotMatch(migrated.stdout,/legacy-model/);
  fs.writeFileSync(profile, JSON.stringify({runtime_dir:root,local_model:"personal:7b",kuma_interval:45}));
  assert.equal(run(["--init-profile"]).status,2);
  const check=run(["--doctor"]);
  assert.equal(check.status,0,check.stderr);
  assert.match(check.stdout,/45 秒/);
  assert.match(check.stdout,/OK 平台.*SQLite [0-9]+/);
  assert.doesNotMatch(check.stdout,/personal:7b/);
  fs.writeFileSync(profile,'{"password":"never-print-this"}');
  const bad=run([]);
  assert.equal(bad.status,2);
  assert.doesNotMatch(bad.stderr,/never-print-this/);
  assert.ok(!fs.existsSync(join(root,"instance.lock")));
  fs.writeFileSync(profile,"{}");
  child=spawn(exe,[],{env,stdio:["ignore","ignore","inherit"]});
  const deadline=Date.now()+20000;
  while (!fs.existsSync(join(root,"workspace.sqlite"))) {
    assert.ok(Date.now()<deadline,"first desktop failed to start");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
  }
  assert.ok(child.kill("SIGSTOP"));
  const second=run([], {ADE_EMPTY_WORKSPACE:undefined});
  assert.equal(second.status,0,second.stderr);
  assert.match(second.stderr,/已在執行/);
  assert.ok(!fs.existsSync(join(root,"demo.sqlite")));
  const other=run([],{ADE_TEST_HOME:join(root,"other")});
  assert.equal(other.status,0,other.stderr);
  assert.match(other.stdout,/ADE smoke passed/,other.stderr);
  child.kill("SIGKILL");
  child=undefined;
  const restart=run([]);
  assert.equal(restart.status,0,restart.stderr);
  assert.match(restart.stdout,/ADE smoke passed/,restart.stderr);
  console.log("PASS private profile, validation, duplicate exclusion, independent workspace and crash recovery");
} finally {
  child?.kill("SIGKILL");
  fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
}

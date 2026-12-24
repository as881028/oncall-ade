// Check durable current evidence and transient history on a real restart.
const assert=require('node:assert/strict'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
if(process.env.ADE_REFERENCE_RETENTION_AUDIT) {
 const host=require('./entry-host.cjs'),original=host.run;
 host.run=async ctx=>{
  let launch;const run=ctx.run;
  await original({...ctx,run:async env=>{launch=env;return run(env);}});
  assert(!process.exitCode,'original visible-answer assertions failed');
  const entry=JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE);
  const db=new DatabaseSync(ctx.home+'/entry-state/company/assigned-'+ctx.workspace+'/investigations.sqlite');
  const tables=['workspace','investigations','cases','history','audit','outbox'];
  const serialized=tables.flatMap(t=>db.prepare('SELECT * FROM '+t).all()).map(JSON.stringify).join('\n');
  assert(!serialized.includes(entry.term),'reference narrative persisted');
  assert(!serialized.includes('ENTRY分析'),'model narrative persisted');
  assert(!serialized.includes('local_replies'),'transient capability serialized');
  host.assertReferenceEvidence(db);
  const state=JSON.parse(db.prepare('SELECT data FROM workspace WHERE id=1').get().data);
  state.config.scenario='local-input-restart:feedback:1';
  db.prepare('UPDATE workspace SET data=? WHERE id=1').run(JSON.stringify(state));db.close();
  const calls=ctx.started.length+(ctx.exports.entryGenerations||0),reopened=await run(launch);
  assert(reopened.includes('"stage":"restart-cleared"')&&reopened.includes('"status":"PASS"'),'fresh desktop restart failed');
  assert.equal(ctx.started.length+(ctx.exports.entryGenerations||0),calls,'restart generated model request');
  console.log('REFERENCE_RETENTION=PASS visible; only current observations in conversation/SQLite; no outbox or restart replay');
 };
} else {
 const {spawnSync}=require('node:child_process'),binary=path.resolve(process.argv[2]);
 const terms=['服務版本需要核對','OAuth access token 自動更新失敗','database password 輪替作業需要核對','Authorization header 設定需要檢查','Kubernetes Secret 掛載更新未生效','API key 到期通知未觸發'];
 let passed=0,failed=0;
 for(const [index,term] of terms.entries()) {
  const r=spawnSync(process.execPath,['-r',__filename,'tests/native-opencode/fixture.cjs','--company',binary],{env:{...process.env,ADE_REFERENCE_RETENTION_AUDIT:'1',ADE_ENTRY_ACCEPTANCE:JSON.stringify({route:'feedback',index,term,independent:true})},encoding:'utf8',maxBuffer:16e6,timeout:150000});
  const output=(r.stdout||'')+(r.stderr||'');
  const ok=r.status===0&&output.includes('REFERENCE_RETENTION=PASS')&&output.includes('PASS profile unchanged, OpenCode and MCP workers stopped');
  if(ok)passed++;else failed++;
  console.log(JSON.stringify({route:'feedback',index,status:ok?'PASS':'FAIL'}));if(!ok)console.error(output);
 }
 console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
}

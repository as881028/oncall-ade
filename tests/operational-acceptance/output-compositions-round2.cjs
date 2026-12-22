// Independent output vocabulary holdout. Uses the original desktop/manual
// fixture and assertions without replacing or weakening the 48-case matrix.
// Usage: node tests/operational-acceptance/output-compositions-round2.cjs BINARY
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
if(!process.argv[2])throw Error('BINARY required');
const binary=path.resolve(process.argv[2]);
const cases=[
 ['batch-reset','password 批次重設工作尚未完成'],
 ['scheduled-renewal','access token 例行換發排程尚未完成'],
 ['background-validation','authorization 背景同步工作需要重新驗證'],
 ['manual-review','Secret 自動載入流程仍需人工確認'],
 ['english-renewal','API key periodic renewal task has been delayed'],
 ['english-refresh','token automatic refresh job failed'],
];
const out=fs.mkdtempSync('/tmp/ade-output-round2-novel-'),rows=[];
for(const [name,term] of cases){
 const entry={route:'manual',index:1,term,independent:true};
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',binary],{
  env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry)},encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const text=(r.stdout||'')+(r.stderr||''),match=text.match(/^ENTRY_RESULT=(.+)$/m);
 const result=match?JSON.parse(match[1]):{status:'HARNESS_ERROR',stage:'fixture'};
 const cleanup=text.includes('PASS profile unchanged, OpenCode and MCP workers stopped');
 if(!cleanup || r.status!==(result.status==='PASS'?0:1))result.status='HARNESS_ERROR';
 if(result.status==='PASS' && result.testedTurnsObserved!==1)result.status='FAIL';
 const row={name,...result,cleanup,exit:r.status};rows.push(row);console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));
console.log('Results: '+out);
process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;

// Separate current-route contract. Does not modify or re-score the original 48.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=path.resolve(process.argv[2]);
const terms=['OAuth access token 自動更新失敗','database password 輪替作業需要核對','Authorization header 設定需要檢查','Kubernetes Secret 掛載更新未生效','API key 到期通知未觸發'];
const out=fs.mkdtempSync('/tmp/ade-sop-comparison-note-'),rows=[];
for(const route of ['sop','comparison'])for(const [termIndex,term] of terms.entries()) {
 const entry={route,index:1,term,independent:true,gap:{route,kind:'note-contract'},question:route==='sop'?'查 SOP：'+term:'比較 OPS-401 和 OPS-402：'+term};
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',binary],{env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry)},encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const output=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,route+'-'+termIndex+'.log'),output);
 const match=output.match(/^ENTRY_RESULT=(.+)$/m),row=match?JSON.parse(match[1]):{status:'HARNESS_ERROR'};
 if(match&&(r.status!==(row.status==='PASS'?0:1)||!output.includes('PASS profile unchanged, OpenCode and MCP workers stopped')))row.status='HARNESS_ERROR';
 rows.push({...row,termIndex,term});console.log(JSON.stringify(rows.at(-1)));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);
process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;

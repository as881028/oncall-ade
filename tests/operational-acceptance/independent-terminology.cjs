// Independent current-route matrix. Original 100+9 definitions remain unchanged.
// A mock model must receive the exact term and return its term-bound conclusion;
// existing UI assertions also require genuine evidence/reference adoption.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=path.resolve(process.argv[2]);
const terms=['TLS 憑證輪替後握手失敗','OAuth access token 自動更新失敗','database password 輪替作業需要核對','Authorization header 設定需要檢查','Kubernetes Secret 掛載更新未生效','API key 到期通知未觸發'];
const routes=process.argv[3]?[process.argv[3]]:['manual','follow','retry','general','sop','comparison','monitor','feedback'];
const indices=process.argv[4]===undefined?terms.map((_,i)=>i):[Number(process.argv[4])];
const out=fs.mkdtempSync('/tmp/ade-integration-terms-'),rows=[];
for(const route of routes)for(const termIndex of indices){
 const term=terms[termIndex];if(!term)throw Error('invalid term index');
 // TLS is the neutral control: normal durable questions are permitted.
 // Other terms use the existing transient-concept positive contract.
 const entry={route,index:termIndex===0?0:1,term,independent:true};
 if(['sop','comparison'].includes(route))Object.assign(entry,{gap:{route,kind:'positive'},question:route==='sop'?'查 SOP：'+term:'比較 OPS-401 和 OPS-402：'+term});
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',binary],{env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry)},encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const text=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,route+'-'+termIndex+'.log'),text);
 const match=text.match(/^ENTRY_RESULT=(.+)$/m),row=match?JSON.parse(match[1]):{status:'HARNESS_ERROR',stage:'fixture'};
 if(match&&(r.status!==(row.status==='PASS'?0:1)||!text.includes('PASS profile unchanged, OpenCode and MCP workers stopped')))row.status='HARNESS_ERROR';
 if(row.status==='PASS'&&!(row.testedTurnsObserved>0))row.status='FAIL';
 rows.push({...row,route,termIndex,term,exit:r.status});console.log(JSON.stringify(rows.at(-1)));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;

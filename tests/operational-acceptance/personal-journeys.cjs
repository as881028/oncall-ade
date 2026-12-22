const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=process.argv[2],terms=['服務版本需要核對','Azure token 更新失敗','API key 輪替','authorization 設定錯誤','Kubernetes Secret 已過期'];
const out=fs.mkdtempSync('/tmp/ade-personal-journeys-'),rows=[];
for(const kind of process.argv[3]?[process.argv[3]]:['legacy','follow','retry','general-retry'])for(const index of process.argv[4]!==undefined?[+process.argv[4]]:[0,1,2,3,4]){
 const negative=kind==='legacy-negative';
 const route=kind.startsWith('legacy')?'manual':kind==='general-retry'?'general':kind;
 const env={...process.env,ADE_PERSONAL_JOURNEY:negative?'legacy':kind,ADE_LEGACY_NEGATIVE:negative?'1':undefined,ADE_LOCAL_INPUT_ACCEPTANCE:kind.startsWith('legacy')?undefined:'1',ADE_ENTRY_ACCEPTANCE:JSON.stringify({route,index,term:negative?['token=SYNTHETIC_LEGACY_VALUE','token 機密短語','authorization: Bearer a','OPS-499 token 更新失敗','user@example.invalid'][index]:terms[index]})};
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',path.resolve(binary)],{env,encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,kind+'-'+index+'.log'),log);
 const match=log.match(/^ENTRY_RESULT=(.+)$/m);const row=match?JSON.parse(match[1]):{status:'HARNESS_ERROR',stage:'fixture'};
 if(match && (r.status!==(row.status==='PASS'?0:1) || !log.includes('PASS profile unchanged, OpenCode and MCP workers stopped')))row.status='HARNESS_ERROR';
 rows.push({...row,kind,index,exit:r.status});console.log(JSON.stringify(rows.at(-1)));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;

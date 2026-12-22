const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=path.resolve(process.argv[2]),terms=['服務版本需要核對','Azure token 更新失敗','API key 輪替','authorization 設定錯誤','Kubernetes Secret 已過期'];
const bad=['API key=sk-proj-syntheticNotARealKey1234567890123456','authorization: Bearer eyJhbGciOiJub25lIn0.synthetic.signature','token 機密短語','token=abc123','user@example.invalid','OTHER-999 token 更新失敗'];
const inputCases=require('../../apps/desktop/src/analysisInputCases.json');
const out=fs.mkdtempSync('/tmp/ade-production-gaps-'),rows=[];
for(const route of process.argv[3]?[process.argv[3]]:['sop','comparison','forward'])for(const kind of process.argv[4]?[process.argv[4]]:(route==='forward'?['positive','negative','foreign']:route==='comparison'?['positive','ascii','retry','negative','retry-negative','foreign']:['positive','ascii','negative','foreign']))for(const index of process.argv[5]!==undefined?[+process.argv[5]]:kind.includes('trusted')?(kind.endsWith('negative')?inputCases.negative:inputCases.positive).map((_,i)=>i):kind==='foreign'?[1]:kind.endsWith('negative')?[0,1,2,3,4,5]:[0,1,2,3,4]){
 const term=kind.includes('trusted')?(kind.endsWith('negative')?inputCases.negative:inputCases.positive)[index]:kind.endsWith('negative')?bad[index]:terms[index],sep=kind.startsWith('spaced')?' \t：':kind==='ascii'?':':'：',question=route==='sop'?'查 SOP'+sep+term:route==='comparison'?'比較 OPS-401 和 OPS-402'+sep+term:'請分析 CI-3142；'+term;
 const entry={route:route==='forward'?'manual':route,index,term,question,gap:{route,kind}};
 const env={...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry),ADE_PERSONAL_JOURNEY:route==='forward'?'legacy':undefined};
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',binary],{env,encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const text=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,route+'-'+kind+'-'+index+'.log'),text);
 const match=text.match(/^ENTRY_RESULT=(.+)$/m),row=match?JSON.parse(match[1]):{status:'HARNESS_ERROR',stage:'fixture'};
 if(match && (r.status!==(row.status==='PASS'?0:1) || !text.includes('PASS profile unchanged, OpenCode and MCP workers stopped')))row.status='HARNESS_ERROR';
 rows.push({...row,gapRoute:route,kind,index,exit:r.status});console.log(JSON.stringify(rows.at(-1)));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;

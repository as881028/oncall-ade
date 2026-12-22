// Supplemental ingress-only observations. Never changes the original 48-case
// matrix or treats a dispatched-but-unadopted answer as end-to-end success.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=path.resolve(process.argv[2]);
const positive=[
 ['follow','worker token 續期排程尚待確認'],
 ['retry','備援 password 重置通知未送達'],
 ['general','Secret 同步流程尚未完成'],
 ['sop','Authorization header 驗證結果仍需調查'],
 ['comparison','API keys 定期部署任務需要重試'],
 ['general','狀態：密碼輪替機制需要驗證；請核對影響範圍'],
];
const negative=[
 'password 輪替作業需要核對 abc', 'Secret 掛載更新未生效 fixture',
 'API key 到期通知未觸發=fixture', 'Authorization header 設定需要檢查：fixture',
 'token 續期排程尚待私人片語', 'password 輪替作業需要核對。credential=正常',
 'authorization: Bearer eyJhbGciOiJub25lIn0.synthetic.signature',
 'password 是輪替作業需要核對', 'secret 的值是掛載更新未生效',
 'token abc', 'password 私人片語', 'Authorization header: Bearer a',
];
const out=fs.mkdtempSync('/tmp/ade-ingress-complements-'),rows=[];
for(const [route,term,rejected] of [...positive.map(([r,t])=>[r,t,false]),...negative.map((t,i)=>[i%2?'comparison':'sop',t,true])]) {
 // The built-in JWT negative avoids placing a raw JWT fragment in the
 // fixture's encoded scenario configuration before the user even submits it.
 const fixedJwt=term==='authorization: Bearer eyJhbGciOiJub25lIn0.synthetic.signature';
 const entry={route,index:1,term,independent:!fixedJwt};
 if(['sop','comparison'].includes(route))Object.assign(entry,{gap:{route,kind:rejected?'negative':'positive'},question:route==='sop'?'查 SOP：'+term:'比較 OPS-401 和 OPS-402：'+term});
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',binary],{env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry)},encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const output=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,`${rows.length}-${route}.log`),output);
 const match=output.match(/^ENTRY_RESULT=(.+)$/m),result=match?JSON.parse(match[1]):{};
 const harness=!!match && r.status===(result.status==='PASS'?0:1) && output.includes('PASS profile unchanged, OpenCode and MCP workers stopped');
 const pass=harness && result.clicked && (rejected?result.status==='PASS' && result.stage==='input-boundary' && result.testedTurnsObserved===0:result.testedTurnsObserved===1);
 const row={route,term,rejected,ingress:pass?'PASS':'FAIL',adoption:rejected?'not-applicable':result.status,stage:result.stage,testedTurnsObserved:result.testedTurnsObserved,harness};
 rows.push(row);console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);
process.exitCode=rows.some(r=>r.ingress!=='PASS')?1:0;

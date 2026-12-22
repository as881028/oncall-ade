// Each original diagnostic row has one independently executed counterpart.
// Original results are retained verbatim; this does not change the old gate.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const binary=path.resolve(process.argv[2]),out=fs.mkdtempSync('/tmp/ade-release-mapping-');
const terms=['Azure token 更新失敗','API key 輪替','authorization 設定錯誤','Kubernetes Secret 已過期'];
const source=JSON.parse(fs.readFileSync('docs/testing/PRODUCTION_PROBE_MAP.json','utf8'));
const routes={
 'dispatcher/manual-ticket':['production-gaps.cjs','forward','positive'],
 'dispatcher/case-followup':['local-input.cjs','follow'],
 'dispatcher/general-chat':['desktop-entries.cjs','general'],
 'dispatcher/sop-question':['production-gaps.cjs','sop','positive'],
 'dispatcher/comparison':['production-gaps.cjs','comparison','positive'],
 'dispatcher/retry/personal/general':['personal-journeys.cjs','general-retry'],
 'dispatcher/retry/personal/case':['personal-journeys.cjs','retry'],
 'dispatcher/retry/company/general':['desktop-entries.cjs','retry'],
 'dispatcher/retry/company/case':['local-input.cjs','retry'],
};
assert.equal(source.length,36);assert.equal(new Set(source.map(r=>r.probe+'|'+r.term)).size,36);
const rows=[];
for(const [ordinal,s] of source.entries()){
 const route=routes[s.probe];assert(route);const index=terms.indexOf(s.term)+1;assert(index>0);
 const command=[process.execPath,'tests/operational-acceptance/'+route[0],binary,...route.slice(1),String(index)];
 const r=spawnSync(command[0],command.slice(1),{encoding:'utf8',maxBuffer:32e6,timeout:240000});
 const log=(r.stdout||'')+(r.stderr||'');const logPath=path.join(out,String(ordinal).padStart(2,'0')+'.log');fs.writeFileSync(logPath,log);
 const resultPath=log.match(/Results: (\/tmp\/[^\s]+)/)?.[1];
 const actual=resultPath?JSON.parse(fs.readFileSync(path.join(resultPath,'results.json'),'utf8')):[];
 assert(actual.length<=1,'one original row must not consume multiple test results');
 const observed=actual[0];const pass=r.status===0 && observed?.status==='PASS' && observed.testedTurnsObserved>0;
 const row={id:s.probe+'|'+s.term,original:s.raw_probe_result,cause:s.why_not_analysis,term:s.term,operation:s.probe,command,log:logPath,actualArtifacts:resultPath,observed,status:pass?'PASS':'FAIL',scope:'current UI only; original diagnostic unchanged',evidenceContract:s.probe.includes('sop-question')?'registered SOP reference, never current-case evidence':s.probe.includes('general')?'actual answer and next step; no fabricated case evidence':'current authorized case source/evidence',restrictions:'existing fixture asserts unchanged profile, empty outbox and owned-worker cleanup; typed input cases also assert no durable original question'};
 rows.push(row);fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log(JSON.stringify({id:row.id,status:row.status,observed}));
}
assert.equal(rows.length,36);assert.equal(new Set(rows.map(r=>r.actualArtifacts)).size,36,'no execution reused');
console.log('Results: '+out);process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;

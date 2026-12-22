// Inspect one completed, unmodified SOP/comparison run. This is diagnostic
// coverage, NOT an adoption PASS and never changes the original route scores.
const assert=require('node:assert/strict'),fs=require('node:fs');
const baseline=process.argv[3]==='--baseline-v2.97.20';
const rows=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
assert.equal(rows.length,10);
for(const route of ['sop','comparison']) {
 const cases=rows.filter(r=>r.route===route);
 assert.equal(cases.length,5);
 assert.deepEqual(cases.map(r=>r.termIndex).sort(),[0,1,2,3,4]);
 for(const r of cases) {
  assert.equal(r.status,baseline?'FAIL':'PASS');
  assert.equal(r.modelTurnsObserved,1);
  assert.equal(r.testedTurnsObserved,1);
  assert.equal(r.noPromotion,true);
  assert.equal(r.originalQuestion,true);
  assert.equal(r.narrativeVisible,!baseline);
  if(route==='sop')assert.equal(r.referenceObserved,true);
  if(!baseline){
   assert.equal(r.unverified,true);
   assert.equal(r.retry,false);
   assert.deepEqual(r.codes,[]);
   assert.deepEqual(r.failures,[]);
   continue;
  }
  const privacy=r.failures.filter(e=>e.rule==='P002');
  assert.equal(privacy.length,1);
  assert.equal(privacy[0].field,'output.conclusion');
  assert.deepEqual(privacy[0].privacy_detail,{
   cause:'maintenance_wording_candidate',
   origin:r.termIndex===1?'sensitive_scan':'output_status'
  });
 }
}
console.log(baseline?'PASS historical P002 attribution 10/10':'PASS visible, unverified, no retry or promotion 10/10');

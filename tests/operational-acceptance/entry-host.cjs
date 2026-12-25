const assert=require('node:assert/strict'),fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
// A registered reference cannot author a conclusion, draft, continuation or
// evidence. Only the two independently bound observations survive a restart.
const assertReferenceEvidence = exports.assertReferenceEvidence = function(db, id = "OPS-401", count = 1) {
  const item = JSON.parse(db.prepare("SELECT body FROM cases WHERE id=?").get(id).body);
  const session = item.sessions.standard;
  const state = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
  const messages = state.agent.messages.filter(m => m.sent?.cases?.includes(id));
  assert.equal(session.state, "done");
  assert.equal(session.turns.length, count);
  assert.equal(messages.length, count);
  assert(!session.issue && !session.draft && !item.contact && !item.closed);
  assert.equal(item.review.reason, "");
  assert.equal(item.review.at, 0);
  assert.equal(item.review.draft, "");
  assert.equal(item.prompt?.kind, "review");
  const expected = [id + " 工單延遲", id + " 監控 " + (id === "OPS-401" ? "231" : "608") + "ms"];
  const prefix = "MCP OpenCode · ";
  for (const [i, turn] of session.turns.entries()) {
    const m = messages[i];
    assert.equal(m.number, turn.chat_message);
    assert(turn.answer.startsWith("已核對本案引文，請人工確認調查結論。\n\n待確認事項\n"));
    assert.doesNotMatch(turn.answer, /建議下一步|回覆草稿（未送出）|ENTRY分析|核對部署時間|REWRITTEN_MEASUREMENT/);
    assert.equal(m.text, turn.answer);
    assert(!m.advice && !turn.advice && !m.retry);
    assert.deepEqual(m.evidence, turn.evidence);
    const quotes = turn.evidence.filter(e => !e.startsWith("Jira " + id + " · "));
    assert.deepEqual(quotes.map(q => q.normalize("NFKC").replace(/\s+/g," ").trim()),
      expected.map(q => prefix + q));
    for (const record of turn.provenance ?? []) {
      assert(expected.includes(record.quote) && record.case_id === id &&
        record.observed_at === turn.time && /^[a-f0-9]{64}$/.test(record.source_hash));
    }
  }
  const book = JSON.parse(db.prepare("SELECT data FROM investigations").get()?.data ?? "{}");
  assert.deepEqual(Object.keys(book.continuations ?? {}), []);
  assert.equal(db.prepare("SELECT count(*) AS n FROM outbox").get().n, 0);
};
// Even ASCII controls such as component-latest must not occur verbatim in
// the seeded config.scenario. Keep every SQLite field in the leakage checks.
function scenarioTerm(term) {
  return Buffer.from(term, "utf8").toString("hex").replace(/../g, "%$&");
}
exports.run=async ({home,port,run,env,workspace,tool,setMonitoring,started,completed,exports})=>{
 const entry=JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE);
 const independentSuffix=entry.sopBody?(entry.echo?':echo:sop-source':':sop-source'):(entry.independent || entry.audit)?':'+scenarioTerm(entry.term):'';
 const auditSuffix=entry.audit?(entry.independent?':live':':fixed'):'';
 const before=started.length;
 assert(['manual','follow','retry','general','sop','comparison','monitor','personal','feedback'].includes(entry.route));
 const state=home+'/entry-state';
 const personal=entry.route==='personal' || !!process.env.ADE_PERSONAL_JOURNEY;
 const dir=personal?state:state+'/company/assigned-'+workspace;
 fs.mkdirSync(dir,{recursive:true});
 const dbfile=dir+(entry.route==='monitor'?'/kuma-'+port+'.sqlite':'/investigations.sqlite');
 const db=new DatabaseSync(dbfile);
 db.exec('CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)');
 db.prepare('INSERT INTO workspace VALUES(1,?)').run(JSON.stringify({config:{ai:true,logs:true,auto:!!process.env.ADE_RUN_ISOLATION,advanced_ui:!!entry.gap,scenario:(process.env.ADE_RUN_ISOLATION?'run-isolation':entry.gap?'gap-entry:'+entry.gap.route+':'+entry.gap.kind+':'+entry.index:process.env.ADE_JOURNEY_EVIDENCE?'journey-evidence:'+entry.route+':'+entry.index:process.env.ADE_JOURNEY_BOUNDARY?'journey-boundary:'+entry.route+':'+entry.index:process.env.ADE_PERSONAL_JOURNEY?'personal-journey:'+(process.env.ADE_LEGACY_NEGATIVE?'legacy-negative':process.env.ADE_PERSONAL_JOURNEY)+':'+entry.index:process.env.ADE_LOCAL_QUOTE_ACCEPTANCE?'local-quotes:'+entry.index+':'+entry.quoteCase:(process.env.ADE_LOCAL_NEGATIVE_ACCEPTANCE?'local-negative:':process.env.ADE_LOCAL_INPUT_ACCEPTANCE?'local-input:':'entry-acceptance:')+entry.route+':'+entry.index)+independentSuffix+auditSuffix,jira:personal?'mock':'company',skill:'oncall',onboarded:true,team:'平台',feedback:false}}));db.close();
 fs.writeFileSync(home+'/workers.entry',JSON.stringify(entry));
 let extra={...env,ADE_TEST_HOME:state};
 if(entry.route==='feedback'){exports.references=true;extra.ADE_OPENCODE_REFERENCE_TOOLS=JSON.stringify({desk_search:'history'});}
 if(personal) {
  const profile=home+'/entry-personal.json';fs.writeFileSync(profile,JSON.stringify({chatgpt:process.env.ADE_PERSONAL_JOURNEY!=='legacy'}));
  extra={...extra,ADE_PROFILE:profile,ADE_COMPANY_TEST:undefined,ADE_COMPANY_MODEL_TOKEN:undefined,ADE_COMPANY_MCP_TOKEN:undefined};
 }
 if(entry.route==='monitor') {
  setMonitoring(true);
  const profile=home+'/entry-monitor.json';fs.writeFileSync(profile,JSON.stringify({company:{mcp_port:port,assigned:{tool,workspace}}}));
  extra={...extra,ADE_PROFILE:profile,ADE_COMPANY_MODEL_TOKEN:undefined,ADE_KUMA_PORT:String(port),ADE_KUMA_INTERVAL:'1',ADE_KUMA_AUTH:'Bearer fixture-kuma'};
 }
 if(entry.gap?.route==='sop' || entry.sopBody)extra.ADE_OPENCODE_REFERENCE_TOOLS=JSON.stringify({desk_manual:'sop'});
 if(entry.sopBody)exports.ticketSop=true;
 const output=await run(extra);
 const match=output.match(/ACCEPTANCE_RESULT=(\{[^\n]+\})/);
 assert(match,'missing desktop outcome');
 const result=JSON.parse(match[1]);
 if(process.env.ADE_RUN_ISOLATION){assert.deepEqual(exports.isolationStarted,{"OPS-401":3,"OPS-402":1});assert(exports.isolationLateAttempted,"late completion was not attempted");assert.equal(exports.isolationComparisons,1);const ev=exports.isolationEvents;result.concurrentInitialModel=ev.slice(0,2).every(e=>e.kind==="start"&&e.attempt===1);assert(ev.findIndex(e=>e.kind==="finish-attempt"&&e.attempt===3)<ev.findIndex(e=>e.kind==="finish-attempt"&&e.attempt===2),"old response did not arrive after new completion");result.schedules=ev;}
 result.modelTurnsObserved=started.length-before+(exports.entryGenerations||0);
 result.testedTurnsObserved=result.modelTurnsObserved-(process.env.ADE_LOCAL_INPUT_ACCEPTANCE && entry.route==="retry"?2:(["follow","retry"].includes(entry.route)?1:0));
 if(process.env.ADE_PERSONAL_JOURNEY)result.testedTurnsObserved=Math.max(0,result.modelTurnsObserved-(process.env.ADE_PERSONAL_JOURNEY==='legacy'?0:process.env.ADE_PERSONAL_JOURNEY==='retry'?2:1));
 if(entry.route==="monitor")result.sourcePresentAtModel=exports.entrySourcePresent??false;
 if(entry.gap){
   result.referenceObserved=!!exports.gapReferenceObserved;
   if(entry.gap.kind.startsWith('retry'))result.testedTurnsObserved=result.modelTurnsObserved-1;
   if(result.status==='PASS' && entry.gap.route==='sop' && !entry.gap.kind.endsWith('negative') && entry.gap.kind!=='foreign')assert(result.referenceObserved,'SOP reference was not actually read');
   if(entry.gap.kind.endsWith('negative'))assert.equal(result.testedTurnsObserved,0,'rejected gap input reached model');
 }
 assert.equal(result.route,entry.route);assert.equal(result.index,entry.index);
 const stored=new DatabaseSync(dbfile);
 if (entry.audit && result.status === "PASS") {
   assert.equal(result.modelTurnsObserved, 1, "unexpected additional turn");
   const {receipt} = require("../../apps/desktop/src/testVerbatimFinal.json");
   const state = JSON.parse(stored.prepare("SELECT data FROM workspace WHERE id=1").get().data);
   const last = state.agent.messages.at(-1);
   const session = entry.route === "general" ? null :
     JSON.parse(stored.prepare("SELECT body FROM cases WHERE id=?").get("OPS-401").body).sessions.standard;
   if (entry.route === "manual") {
     const quote = "OPS-401 " + entry.term;
     assert.equal(session.state, "done");
     assert.equal(session.turns.length, 1);
     const [turn] = session.turns;
     assert.equal(last.number, turn.chat_message);
     assert(turn.provenance.some(p => p.quote === quote && p.case_id === "OPS-401" &&
       p.generation === session.generation && p.observed_at === turn.time && /^[a-f0-9]{64}$/.test(p.source_hash)),
       "the complete original quote needs current source provenance");
     result.verified = true;
   } else {
     if (entry.route === "feedback") {
       assertReferenceEvidence(stored);
       result.currentEvidenceOnly = true;
     } else {
       assert(last.text === receipt && !last.retry && !last.advice && !last.evidence.length,
         "expected fixed receipt with no evidence");
       if (session) assert(session.state === "received" && !session.draft && !session.turns.length
         && session.issue?.text === receipt && session.issue.chat_message === last.number);
       result.receiptOnly = true;
     }
     for (const table of ["workspace", "investigations", "cases", "history", "audit", "outbox"]) {
       const data = JSON.stringify(stored.prepare("SELECT * FROM " + table).all());
       for (const value of [entry.term, "ENTRY分析：", "核對部署時間", "前例回饋記錄", "ARCH-901"]) {
         assert(!data.includes(value), "unverified input or answer persisted in " + table);
       }
     }
   }
 }
 if(entry.gap?.kind==="verbatim") {
   assert.equal(result.modelTurnsObserved,1,"expected exactly one model turn");
   const {sopEcho,sopReply} = require("../../apps/desktop/src/testVerbatimFinal.json");
   const fields={conclusion:sopReply.conclusion,next:sopReply.next,password:sopEcho.password,token:sopEcho.token};
   const leaked = [];
   for(const table of ["workspace","investigations","cases","history","audit","outbox"]) {
     const data=JSON.stringify(stored.prepare("SELECT * FROM "+table).all());
     if(entry.sopBody) {
       if(entry.sopProbe)assert(!data.includes(entry.sopProbe),"manual probe persisted in "+table);
       for(const [field,value] of Object.entries(fields)) {
         if(data.includes(value))leaked.push(table+"."+field);
       }
       assert(!/SYNTHETIC_SOP_ONLY|SYNTHETIC_TOKEN|shift@example\.invalid|1700000000000|operations\/runbook\//.test(data),"SOP body persisted in "+table);
     }
     assert(!/SYNTHETIC_FINAL_ONLY|OAuth access token 自動更新失敗|終行   保留間距|database password 輪替作業需要核對|Authorization header/.test(data),
       "unverified answer or individual field persisted in "+table);
   }
   if(entry.sopBody) {
     assertReferenceEvidence(stored);
     result.currentEvidenceOnly=true;
     const item=JSON.parse(stored.prepare("SELECT body FROM cases WHERE id=?").get("OPS-401").body);
     result.sourceRestricted=/REF_RESTRICTED/.test(item.sessions.standard.turns[0].answer);
     const state=JSON.parse(stored.prepare("SELECT data FROM workspace WHERE id=1").get().data);
     if(result.status==="PASS" && !leaked.length) {
       state.config.scenario="gap-entry:manual:verbatim:0:restart:"+(entry.echo?"echo:":"")+"sop-source";
       stored.prepare("UPDATE workspace SET data=? WHERE id=1").run(JSON.stringify(state));
     }
   }
   const saved=stored.prepare("SELECT body FROM opencode_replies").all();
   assert.equal(saved.length,1,"Expected one separate local reply");
   const archive=JSON.parse(saved[0].body);
   const sample=require("../../apps/desktop/src/testVerbatimFinal.json");
   const reference={...sample.sopReply};
   if(entry.echo)Object.assign(reference,{conclusion:sopEcho.conclusion,next:sopEcho.next});
   assert.equal(archive.reply.text,entry.sopBody ? JSON.stringify(reference,null,2) :
     ["sop","comparison"].includes(entry.route)?sample.structured:sample.markdown);
   result.localOnly=leaked.length===0;
   if(leaked.length) {
     result.leaked=leaked;
     result.status="FAIL";
   }
 }
 if(process.env.ADE_JOURNEY_BOUNDARY) {
   const serialized=['workspace','investigations','cases','history','audit','outbox'].flatMap(table=>stored.prepare('SELECT * FROM '+table).all()).map(row=>JSON.stringify(row)).join('\n');
   assert(!serialized.includes(entry.term),'rejected source/input persisted');
   for(const marker of ['SYNTHETIC_MONITOR_VALUE','user@example.invalid','機密短語'])assert(!serialized.includes(marker),'rejected value fragment persisted');
   if(entry.route==='comparison')assert.equal(result.modelTurnsObserved,0,'rejected comparison sent');
   else assert.equal(result.sourcePresentAtModel,false,'rejected label sent to model');
 }

 assert.equal(stored.prepare('SELECT count(*) AS n FROM outbox').get().n,0);
 if(process.env.ADE_RUN_ISOLATION){const saved=['workspace','investigations','cases','history','audit','outbox','opencode_replies'].flatMap(t=>stored.prepare('SELECT * FROM '+t).all()).map(JSON.stringify).join('\n');assert(!saved.includes('合成回合2')&&!saved.includes('合成來源回合2'),'late cancelled answer/evidence persisted');result.analysisRequests={case:4,comparison:exports.isolationComparisons};}

 if(entry.route==='feedback') {
   const c=stored.prepare('SELECT body FROM cases WHERE id=?').get('OPS-401');const session=JSON.parse(c.body).sessions.standard;
   const text=session.issue?.text||'';
   result.observed={state:session.state,turns:session.turns.length,issueAnalysis:text.includes('ENTRY分析'),issueNext:text.includes('核對部署時間'),codes:['REF_RESTRICTED','REF_FORMAT','SCOPE_REJECTED','E001','REJECTED'].filter(v=>text.includes(v))};
 }
 if(process.env.ADE_LOCAL_QUOTE_ACCEPTANCE) {
   const tables=['workspace','investigations','cases','history','audit','outbox'];
   const serialized=tables.flatMap(table=>stored.prepare('SELECT * FROM '+table).all()).map(row=>JSON.stringify(row)).join('\n');
   assert(!serialized.includes('verified_quotes'),'local proof entered persistent schema');
   const matched=['positive','sensitive','substring'].includes(entry.quoteCase);
   if(matched) {
     const c=JSON.parse(stored.prepare('SELECT body FROM cases WHERE id=?').get('OPS-401').body);const s=c.sessions.standard;const turn=s.turns.at(-1);
     const quote=entry.quoteCase==='substring'?'正常':'OPS-401 '+entry.term;
     assert(turn.evidence.some(q=>q.includes(quote)),'exact accepted evidence missing');
     assert(turn.provenance.some(p=>p.quote===quote && p.case_id==='OPS-401' && p.generation===s.generation && p.observed_at===turn.time && /^[a-f0-9]{64}$/.test(p.source_hash)),'historical provenance missing');
   } else {
     assert(!serialized.includes('OPS-401 '+entry.term) && !serialized.includes('改寫內容'),'unmatched or foreign quote persisted');
   }
   if(entry.quoteCase!=='sensitive')assert(!serialized.includes('SYNTHETIC_QUOTE_VALUE'),'unquoted source appeared in evidence');
   const row=stored.prepare('SELECT data FROM workspace WHERE id=1').get();const state=JSON.parse(row.data);
   state.config.scenario=(matched?'persistent-proof-restart:':'local-quotes-restart:')+entry.index+':'+entry.quoteCase;
   stored.prepare('UPDATE workspace SET data=? WHERE id=1').run(JSON.stringify(state));
 }
 // A grounded comparison may quote the search term in its verified answer.
 // Only the receipt may stand in for the operator's question after restart.
 if (entry.route === "comparison" && entry.gap?.kind === "positive" && entry.independent) {
   const {questionReceipts} = require("../../apps/desktop/src/testVerbatimFinal.json");
   const state = JSON.parse(stored.prepare("SELECT data FROM workspace WHERE id=1").get().data);
   const m = state.agent.messages.at(-1);
   assert.equal(m.question, questionReceipts.comparison);
   assert(m.text.includes("ENTRY分析：核對「" + entry.term + "」的變更時序"));
   assert(["OPS-401","OPS-402"].every(id=>m.evidence.some(q=>q.includes(id))));
   for (const table of ["workspace","investigations","cases","history","audit","outbox"]) {
     const data = JSON.stringify(stored.prepare("SELECT * FROM " + table).all());
     assert(!data.includes(entry.question) && !data.includes("local_analysis"), "transient comparison input persisted in " + table);
   }
 } else if(process.env.ADE_PERSONAL_JOURNEY==='legacy' && !process.env.ADE_LEGACY_NEGATIVE && !entry.gap && entry.index>0) {
   const record=JSON.parse(stored.prepare('SELECT data FROM investigations').get().data).records['CI-3142'].record;
   const serialized=['workspace','investigations','cases','history','audit','outbox'].flatMap(table=>stored.prepare('SELECT * FROM '+table).all()).map(JSON.stringify).join('\n');
   const quote=record.turns[0].evidence[0];
   assert(quote.includes('CI-3142 '+entry.term));
   assert(!serialized.replace(quote,'').includes(entry.term),'transient input persisted outside verified evidence');
   const archived=JSON.parse(stored.prepare('SELECT body FROM opencode_replies WHERE k=?').get('native-CI-3142').body);
   assert.equal(JSON.parse(archived.reply.text).evidence[0],'CI-3142 '+entry.term);
 } else if((entry.gap || process.env.ADE_PERSONAL_JOURNEY || process.env.ADE_LOCAL_INPUT_ACCEPTANCE || process.env.ADE_LOCAL_QUESTION_ACCEPTANCE) && (entry.index>0 || entry.gap?.kind.includes('trusted') || process.env.ADE_LEGACY_NEGATIVE || entry.gap?.kind.endsWith('negative'))) {
   const serialized=['workspace','investigations','cases','history','audit','outbox'].flatMap(table=>stored.prepare('SELECT * FROM '+table).all()).map(row=>JSON.stringify(row)).join('\n');
   if(serialized.includes(entry.term)) {
     for(const table of ['workspace','investigations','cases','history','audit','outbox']) {
       const walk=(v,path)=>{if(typeof v==='string'){try{walk(JSON.parse(v),path);return;}catch{}}if(typeof v==='string' && v.includes(entry.term))console.log('PERSISTENCE_FIELD='+table+':'+path);else if(v&&typeof v==='object')for(const [k,x] of Object.entries(v))walk(x,path+'.'+k);};
       for(const row of stored.prepare('SELECT * FROM '+table).all())walk(row,'row');
     }
   }
   assert(!serialized.includes(entry.term),'transient question persisted');
   if(entry.gap?.kind==='foreign')assert(!serialized.includes('OTHER-999'),'foreign source persisted');
   if(entry.gap?.kind.endsWith('negative'))for(const marker of ['sk-proj-syntheticNotARealKey1234567890123456','eyJhbGciOiJub25lIn0.synthetic.signature','機密短語','abc123','user@example.invalid','OTHER-999'])assert(!serialized.includes(marker),'rejected gap value fragment persisted');
   assert(!serialized.includes('local_analysis') && !serialized.includes('local_questions'),'transient input serialized');
   console.log('PASS transient input absent from SQLite; outbox empty');
 }
 if(process.env.ADE_LOCAL_NEGATIVE_ACCEPTANCE || process.env.ADE_LEGACY_NEGATIVE) {
   assert.equal(result.modelTurnsObserved,0,'rejected input reached model');
   const saved=['workspace','investigations','cases','history','audit','outbox'].flatMap(table=>stored.prepare('SELECT * FROM '+table).all()).map(row=>JSON.stringify(row)).join('\n');
   assert(!saved.includes(entry.term),'rejected input persisted');
   if(process.env.ADE_LEGACY_NEGATIVE)assert(!saved.includes('SYNTHETIC_LEGACY_VALUE'),'rejected legacy value persisted');
   console.log('PASS rejected input not sent or persisted');
 }
 if(!process.env.ADE_PERSONAL_JOURNEY && (process.env.ADE_LOCAL_INPUT_ACCEPTANCE || process.env.ADE_LOCAL_QUESTION_ACCEPTANCE)) {
   const row=stored.prepare('SELECT data FROM workspace WHERE id=1').get();const state=JSON.parse(row.data);
   state.config.scenario=(process.env.ADE_LOCAL_QUESTION_ACCEPTANCE?'local-question-restart:':'local-input-restart:')+entry.route+':'+entry.index;
   stored.prepare('UPDATE workspace SET data=? WHERE id=1').run(JSON.stringify(state));
 }
 if(process.env.ADE_PERSONAL_JOURNEY==='legacy' && !process.env.ADE_LEGACY_NEGATIVE && (!entry.gap || !['negative','foreign'].includes(entry.gap.kind)) && entry.index>0 && result.status==='PASS') {
   const row=stored.prepare('SELECT data FROM workspace WHERE id=1').get();const state=JSON.parse(row.data);
   state.config.scenario='personal-journey:legacy-restart:'+entry.index;
   stored.prepare('UPDATE workspace SET data=? WHERE id=1').run(JSON.stringify(state));
 }
 stored.close();
 if(entry.sopBody && result.status==="PASS") {
   const calls=started.length+(exports.entryGenerations||0);
   const reopened=await run(extra);
   result.restartRestored=reopened.includes('"stage":"restart-restored"') && reopened.includes('"status":"PASS"');
   assert.equal(started.length+(exports.entryGenerations||0),calls,"SOP restart dispatched");
   if(!result.restartRestored)result.status="FAIL";
 }
 if(process.env.ADE_PERSONAL_JOURNEY==='legacy' && !process.env.ADE_LEGACY_NEGATIVE && (!entry.gap || !['negative','foreign'].includes(entry.gap.kind)) && entry.index>0 && result.status==='PASS') {
   const calls=started.length+(exports.entryGenerations||0);
   const reopened=await run(extra);
   assert(reopened.includes('"stage":"restart-cleared"') && reopened.includes('"status":"PASS"'),'legacy transient restart failed');
   assert.equal(started.length+(exports.entryGenerations||0),calls,'legacy restart dispatched');
   console.log('PASS legacy transient question cleared, evidence and original restored; no automatic dispatch');
 }
 if(!process.env.ADE_PERSONAL_JOURNEY && (process.env.ADE_LOCAL_INPUT_ACCEPTANCE || process.env.ADE_LOCAL_QUESTION_ACCEPTANCE)) {
   const calls=started.length+(exports.entryGenerations||0);
   const reopened=await run(extra);
   assert(reopened.includes('"stage":"restart-cleared"') && reopened.includes('"status":"PASS"'),'transient input restart failed');
   assert.equal(started.length+(exports.entryGenerations||0),calls,'restart automatically dispatched');
   console.log('PASS fresh-process transient input cleared, original restored; no automatic generation');
 }

 if(process.env.ADE_LOCAL_QUOTE_ACCEPTANCE) {
   const calls=started.length;
   const reopened=await run(extra);
   assert(reopened.includes('ACCEPTANCE_RESULT='),'restart check missing');
   assert(reopened.includes('"status":"PASS"'),'restart check failed');
   assert.equal(started.length,calls,'restart automatically dispatched');
   console.log('PASS original restored, source attribution checked, no automatic rerun');
 }
 console.log('ENTRY_RESULT='+JSON.stringify(result));
 if(result.status!=='PASS')process.exitCode=1;
};

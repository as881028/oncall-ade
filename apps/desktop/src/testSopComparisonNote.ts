import type {Board} from "./main";

// A red contract test for a primary, volatile unverified chat note. It must not
// mistake the user's question, a reference label, or generic failure for a note.
export async function testSopComparisonNote(wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,enter:(el:HTMLInputElement,value:string)=>void,scenario:string) {
 const [,route,,index,encoded]=scenario.split(":"),term=decodeURIComponent(encoded);
 const question=route==="sop"?"查 SOP："+term:"比較 OPS-401 和 OPS-402："+term;
 const until=async(f:(b:Board)=>boolean)=>{for(let i=0;i<450;i++){const b=await read();if(f(b))return b;await new Promise(r=>setTimeout(r,100));}throw Error("timeout");};
 let clicked=false;
 const result=(status:string,facts:Record<string,unknown>)=>{throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index:Number(index),status,stage:"primary-unverified-note",clicked,...facts}));};
 try {
  await until(b=>b.assignments?.state==="ready");
  await window.__TAURI__.core.invoke("safe_diagnostics",{enabled:true});
  const before=await read(),previous=before.agent.messages.at(-1)?.number;
  const input=document.querySelector<HTMLInputElement>(".composer input")!;
  enter(input,question);
  await wait(()=>!!document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled'));
  document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled')!.click();clicked=true;
  const b=await until(b=>!!document.querySelector('p.warning[role="alert"]')?.textContent || (!b.model.question&&b.agent.messages.at(-1)?.number!==previous));
  const m=b.agent.messages.at(-1)!;
  await wait(()=>!!document.querySelector('.msg[data-line="agent-'+m.number+'"]'));
  const card=document.querySelector<HTMLElement>('.msg[data-line="agent-'+m.number+'"]')!;
  const shown=card.textContent||"";
  const expected="ENTRY分析：核對「"+term+"」的變更時序";
  const narrativeVisible=!!card.getClientRects().length&&shown.includes(expected);
  const unverified=/尚未驗證|未經查證|尚未查證|未驗證|非本案證據/.test(shown);
  const referenceLabeled=route!=="sop"||shown.includes("手冊參考");
  const noPromotion=!m.evidence.some(e=>e.includes(term)) && (route!=="sop"||m.evidence.length===0)
    && Object.values(b.cases).every(c=>!c.sessions.standard?.turns.some(t=>t.evidence.some(e=>e.includes(term))));
  const originalQuestion=m.question===question;
  const codes=["PRIVACY_REJECTED","SCOPE_REJECTED","REJECTED","FORMAT_UNSUPPORTED"].filter(c=>m.text.includes(c));
  const diagnostics=await window.__TAURI__.core.invoke<any>("safe_diagnostics");
  const failures=diagnostics.runs.flatMap((r:any)=>r.events.filter((e:any)=>e.status==="failed")
    .map((e:any)=>({stage:e.stage,rule:e.rule_id,field:e.field_path,reason:e.reason,privacy_detail:e.privacy_detail})));
  result(narrativeVisible&&unverified&&referenceLabeled&&noPromotion&&originalQuestion?"PASS":"FAIL",
    {narrativeVisible,unverified,referenceLabeled,noPromotion,originalQuestion,retry:!!m.retry,codes,failures});
 } catch(error) {
  if(String(error).includes("ACCEPTANCE_RESULT="))throw error;
  result("FAIL",{testError:true});
 }
}

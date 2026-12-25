import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";
const invoke=window.__TAURI__.core.invoke;
type Receipt={generation:number|null;state:string;verified_quotes:{text:string;source_order:number}[];parts:string[]|null};
export async function testLocalQuotes(wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,scenario:string) {
  const [mode,n,kind]=scenario.split(":"),index=Number(n),id="OPS-401";
  const terms=["服務版本需要核對","Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"];
  const term=kind==="sensitive"?"token=SYNTHETIC_QUOTE_VALUE":kind==="foreign"?"OPS-402 狀態":terms[index];
  const expected=kind==="substring"?"正常":id+" "+term;
  const finish=()=>{throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route:"manual",index,status:"PASS",stage:"local-verified-quote",clicked:mode!=="local-quotes-restart"}));};
  let b=await read();
  for(let i=0;i<300 && b.assignments?.state!=="ready";i++){await new Promise(r=>setTimeout(r,100));b=await read();}
  if(mode==="local-quotes-restart" || mode==="persistent-proof-restart") {
    const generation=b.cases[id]?.sessions.standard?.generation;
    if(generation===undefined)throw Error("missing saved generation");
    const r=await invoke<Receipt>("opencode_final_text",{id,generation});
    if(r.verified_quotes.length || r.state!=="saved" || r.generation!==generation)
      throw Error("missing saved answer or stale verified quotes");
    const answer=JSON.parse(r.parts?.join("") || "null");
    const quote=kind==="rewritten"?id+" 改寫內容":kind==="substring"?"正常":id+" "+term;
    if(!answer?.conclusion?.startsWith(id+" ENTRY分析：") || answer.evidence?.[0]!==quote || answer.next!=="核對部署時間")
      throw Error("saved final answer changed");
    if(mode==="persistent-proof-restart") {
      const turn=b.cases[id].sessions.standard.turns.at(-1) as unknown as {evidence:string[];provenance:{quote:string;case_id:string}[]};
      if(!turn?.provenance?.some(v=>v.case_id===id && v.quote===expected))throw Error("historical source record lost");
      await revealShiftHistory(wait);
      await wait(()=>!!document.querySelector('.msg[data-current][data-case="'+id+'"]')?.textContent?.includes(expected));
    }
    return finish();
  }
  await revealShiftHistory(wait);
  const card='.msg[data-current][data-case="'+id+'"]';
  await wait(()=>!!document.querySelector(card)?.getClientRects().length);
  document.querySelector<HTMLButtonElement>(card+" .shiftEntry")?.click();
  await wait(()=>!!document.querySelector<HTMLButtonElement>('[data-investigate="'+id+'"]:enabled'));
  document.querySelector<HTMLButtonElement>('[data-investigate="'+id+'"]:enabled')!.click();
  let generation=0;
  for(let i=0;i<450;i++) {b=await read();const s=b.cases[id]?.sessions.standard;if(s && ["done","received"].includes(s.state)){generation=s.generation;break;}await new Promise(r=>setTimeout(r,100));}
  if(!generation)throw Error("missing terminal investigation");
  const r=await invoke<Receipt>("opencode_final_text",{id,generation});
  if(!r.parts?.length)throw Error("no real model answer");
  if(["positive","sensitive","substring"].includes(kind)) {
    if(!r.parts.join("").includes("ENTRY分析") || !r.parts.join("").includes("核對部署時間"))throw Error("no analysis and next step");
    if(!r.verified_quotes.some(q=>q.text===expected && q.source_order>0))throw Error("missing exact typed quote");
    const record=document.querySelector<HTMLDetailsElement>('[data-opencode-final="'+id+'"] details.proofList');
    if(record) {
      if(record.open || record.querySelector("summary")?.textContent!=="查詢紀錄")throw Error("query record not collapsed");
      record.querySelector("summary")!.click();
    }
    await wait(()=>Array.from(document.querySelectorAll('[data-opencode-final="'+id+'"] [data-verified-current-quotes] blockquote')).some(q=>q.textContent===expected));
    if(document.querySelector('[data-opencode-final="'+id+'"] [data-verified-current-quotes] :is(a,button)'))throw Error("quote gained active/export controls");
  } else {
    if(r.verified_quotes.some(q=>q.text.includes(term) || q.text.includes("改寫內容")))throw Error("rejected quote adopted");
  }
  for(const [other,g] of [[id,generation+1],["OPS-402",generation]] as [string,number][]) {
    const wrong=await invoke<Receipt>("opencode_final_text",{id:other,generation:g});
    if(wrong.verified_quotes.length)throw Error("cross-case or stale-generation quote");
  }
  return finish();
}

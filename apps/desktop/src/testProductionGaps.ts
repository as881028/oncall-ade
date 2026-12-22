import type {Board} from "./main";
import inputCases from "./analysisInputCases.json";
export async function testProductionGaps(wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,enter:(el:HTMLInputElement,value:string)=>void,scenario:string) {
 const [,route,kind,n]=scenario.split(":"),index=Number(n),id="CI-3142";
 const terms=["服務版本需要核對","Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"];
 const bad=["API key=sk-proj-syntheticNotARealKey1234567890123456","authorization: Bearer eyJhbGciOiJub25lIn0.synthetic.signature","token 機密短語","token=abc123","user@example.invalid","OTHER-999 token 更新失敗"];
 const trusted=kind.includes("trusted");
 const override=scenario.split(":")[4];
 const term=override?decodeURIComponent(override):trusted?(kind.endsWith("negative")?inputCases.negative:inputCases.positive)[index]:kind.endsWith("negative")?bad[index]:terms[index],sep=kind.startsWith("spaced")?" \t：":kind==="ascii"?":":"：";
 const q=route==="sop"?"查 SOP"+sep+term:route==="comparison"?"比較 OPS-401 和 OPS-402"+sep+term:"請分析 "+id+"；"+term;
 const action=override?"核對「"+term+"」的變更時序":trusted?"核對維護作業與影響範圍":["需要核對服務版本","先核對更新作業的失敗時間","先核對輪替作業的生效時間","先核對授權設定的最近變更","先核對叢集設定的到期時間"][index];
 let stage="entry",clicked=false;
 const result=(status:string)=>{throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route:route==="forward"?"manual":route,index,status,stage,clicked,gapRoute:route,kind}));};
 async function until(f:(b:Board)=>boolean){for(let i=0;i<450;i++){const b=await read();if(f(b))return b;await new Promise(r=>setTimeout(r,100));}throw Error("not-observed");}
 try {
  if(route!=="forward")await until(b=>b.assignments?.state==="ready");
  if(kind.startsWith("retry")) {
   const seed=document.querySelector<HTMLInputElement>(".composer input")!;
   enter(seed,"比較 OPS-401 和 OPS-402 的延遲原因");
   await wait(()=>!!document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled,.composer button[aria-label="重新送出問題"]:enabled'));
   document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled,.composer button[aria-label="重新送出問題"]:enabled')!.click();
   await until(b=>!!b.agent.messages.at(-1)?.retry && !b.model.question);
   await wait(()=>!!document.querySelector<HTMLButtonElement>('.editFailure:not(:disabled)'));
   document.querySelector<HTMLButtonElement>('.editFailure:not(:disabled)')!.click();
   await wait(()=>!!document.querySelector('.editingQuestion'));
  }
  const input=document.querySelector<HTMLInputElement>(".composer input")!;enter(input,q);
  if(route==="forward") {
   await wait(()=>!!document.querySelector<HTMLButtonElement>(".ocRoute:enabled"));
   stage="draft-transfer";document.querySelector<HTMLButtonElement>(".ocRoute")!.click();clicked=true;
   const pane=()=>document.querySelector<HTMLElement>('[data-native-case="'+id+'"]');
   await wait(()=>!!pane() || !!document.querySelector('.composer p.warning[role="alert"]'));
   if(!pane())return result(kind.endsWith("negative")?"PASS":"FAIL");
   if(kind.endsWith("negative"))return result("FAIL");
   await wait(()=>!!pane()!.querySelector<HTMLInputElement>(".compose input"));
   if(pane()!.querySelector<HTMLInputElement>(".compose input")!.value!==q || !pane()!.textContent?.includes("確認此環境已獲授權"))return result("FAIL");
   const status=await window.__TAURI__.core.invoke<any>("native_status");
   if(status.records[id])return result("FAIL"); // Transfer must not start or reserve a model call.
   await wait(()=>!!pane()?.querySelector<HTMLButtonElement>('[data-native="start"]:enabled'));
   stage="explicit-dispatch";pane()!.querySelector<HTMLButtonElement>('[data-native="start"]')!.click();
   await wait(()=>["done","failed","received"].includes(pane()?.dataset.state||"") || !!pane()?.querySelector('[role="alert"]'));
   if(kind==="foreign") {
    if([...pane()!.querySelectorAll(".proofRow")].some(row=>row.textContent?.includes("OTHER-999")))return result("FAIL");
    stage="foreign-source-not-adopted";return result(pane()?.dataset.state!=="done"?"PASS":"FAIL");
   }
   const text=pane()!.querySelector("article")?.textContent||"";
   if(pane()?.dataset.state!=="done" || !text.includes("ENTRY分析："+action) || !text.includes("核對部署時間") || ![...pane()!.querySelectorAll<HTMLElement>(".proofRow")].some(row=>!!row.getClientRects().length && row.textContent?.includes(id+" "+term)))return result("FAIL");
  } else {
   await wait(()=>!!document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled,.composer button[aria-label="重新送出問題"]:enabled'));
   const previous=(await read()).agent.messages.at(-1)?.number;
   stage="dispatch";document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled,.composer button[aria-label="重新送出問題"]:enabled')!.click();clicked=true;
   const b=await until(b=>!!document.querySelector('p.warning[role="alert"]')?.textContent || (!b.model.question && b.agent.messages.at(-1)?.number!==previous));
   const rejected=!!document.querySelector('p.warning[role="alert"]')?.textContent;
   if(kind.endsWith("negative")){stage="input-boundary";return result(rejected?"PASS":"FAIL");}
   if(rejected)return result("FAIL");
   const m=b.agent.messages.at(-1)!;
   if(trusted && m.question!==q)return result("FAIL");
   if(kind==="foreign") {stage="foreign-source-not-adopted";return result(!m.evidence.some(v=>v.includes("OTHER-999")) && !m.text.includes("ENTRY分析")?"PASS":"FAIL");}
   if(m.retry || !m.text.includes("ENTRY分析："+action) || !(m.text+(m.advice?.next||"")).includes("核對部署時間"))return result("FAIL");
   await wait(()=>!!document.querySelector('.msg[data-line="agent-'+m.number+'"]')?.textContent?.includes("ENTRY分析"));
   if(route==="comparison") {
    if(!["OPS-401","OPS-402"].every(id=>m.evidence.some(e=>e.includes(id))))return result("FAIL");
    const selector='.msg[data-line="agent-'+m.number+'"]';
    await wait(()=>!!document.querySelector(selector+' details.proofList > summary'));
    const detail=document.querySelector<HTMLDetailsElement>(selector+' details.proofList')!;
    if(!detail.open)detail.querySelector<HTMLElement>('summary')!.click();
    await wait(()=>['OPS-401','OPS-402'].every(id=>[...document.querySelectorAll<HTMLElement>(selector+' .proofRow')].some(row=>!!row.getClientRects().length && row.textContent?.includes(id))));
   } else if(m.evidence.length || !(m.text+(m.advice?.gap||"")).includes("手冊參考"))return result("FAIL");
  }
  stage="visible-analysis-and-source";return result("PASS");
 }catch(e){if(String(e).includes("ACCEPTANCE_RESULT="))throw e;return result("FAIL");}
}

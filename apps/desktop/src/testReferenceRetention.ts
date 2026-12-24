import type {Board} from "./main";
import sample from "./testVerbatimFinal.json";

export const memoryReference = (text?:string) => text === sample.receipt || !!text?.includes("歷史搜尋或 SOP 只供參考");

// Isolated synthetic --company fixture only. Check the same assigned Ticket,
// then a real explicit recheck; emit fixed test markers, never model text.
export async function testReferenceRetention(
  wait:(f:()=>boolean)=>Promise<void>, read:()=>Promise<Board>,
  showDetails:(id:string)=>Promise<void>, id:string,
) {
  const invoke=window.__TAURI__.core.invoke;
  const checkedWait=async(stage:string,predicate:()=>boolean)=>{
    try {await wait(predicate);} catch {throw Error("reference-retention: "+stage);}
  };
  const before=await read(),old=before.cases[id].sessions.standard;
  const raw=await invoke<{state:string;parts:string[]|null;history_labels:string[];verified_quotes:unknown[]}>(
    "opencode_final_text",{id,generation:old.generation});
  try {await showDetails(id);} catch {throw Error("reference-retention: initial detail");}
  const card='.msg[data-current][data-case="'+id+'"]';
  if(raw.state==="not_retained") {
    const m = before.agent.messages.find(message => message.number === old.issue?.chat_message);
    if(raw.parts!==null || raw.history_labels.length || raw.verified_quotes.length ||
       old.issue?.text!==sample.receipt || old.turns.length || old.state!=="received" || old.draft ||
       m?.text!==sample.receipt || m.evidence.length || m.advice || m.retry)
      throw Error("reference restart retained raw state");
    await checkedWait("restart receipt",()=>!!document.querySelector(card)?.textContent?.includes("重開後不重播"));
    if(document.querySelector(card+" [data-local-analysis-reply], "+card+" [data-opencode-final-text]"))throw Error("reference replayed after restart");
    await invoke("rendered",{step:sample.companySteps.restart + (id==="OPS-402" ? 10 : 0)});
    return;
  }
  if(!raw.parts?.length)throw Error("automatic reference request had no final text");
  const button=()=>document.querySelector<HTMLButtonElement>(card+' [data-investigate="'+id+'"]:enabled');
  await checkedWait("recheck button",()=>!!button());button()!.click();
  let b=await read();
  for(let n=0;n<600;n++) {
    b=await read();const s=b.cases[id].sessions.standard;
    if(s.generation>old.generation && s.state==="received" && !b.model.question)break;
    if(n===599)throw Error("reference recheck did not settle");
    await new Promise(r=>setTimeout(r,100));
  }
  const s=b.cases[id].sessions.standard,m=b.agent.messages.find(m=>m.number===s.issue?.chat_message);
  const text=s.issue?.text || "";
  if(!m || m.text!==text || m.retry || m.advice || m.evidence.length || s.turns.length ||
     !text.startsWith("AI 初版回覆｜尚未驗證") || !text.includes("歷史搜尋或 SOP 只供參考") || !text.includes(id+" 服務延遲") ||
     !text.replace(/\s+/g," ").includes(id+" 監控 231ms") || !text.includes("回覆草稿（未送出）請提供影響時段") ||
     /REF_RESTRICTED|REF_FORMAT|P002|REWRITTEN_MEASUREMENT/.test(text))
    throw Error("reference analysis, next step or non-evidence boundary lost");
  try {await showDetails(id);} catch {throw Error("reference-retention: completed detail");}
  const receipt=await invoke<{parts:string[]|null;history_labels:string[]}>("opencode_final_text",{id,generation:s.generation});
  const exact=receipt.parts?.join("");
  if(!exact || !exact.includes(id+" 服務延遲") || !exact.includes("回覆草稿（未送出）請提供影響時段"))
    throw Error("history reply missing from this generation");
  const original=()=>document.querySelector(card+" [data-opencode-final-text]");
  await checkedWait("complete inert reply",()=>!!original()?.getClientRects().length && original()?.textContent===exact);
  if(original()!.childElementCount)throw Error("original history response interpreted as markup");
  if(exact.startsWith("## ")) {
    if(!["**第一代建議**","Modify，尚未核對尖峰時間","未確認影響人數","請使用者提供時段"].every(v=>text.includes(v)))
      throw Error("literal formatted reference answer lost");
  } else if(!text.includes("引文未核對，不列為證據") || !text.includes("可核對並顯示 2 則")) {
    throw Error("unverified reference promoted or current quotes lost");
  }
  if(JSON.stringify(receipt.history_labels)!==JSON.stringify(["ARCH-901"]))throw Error("registered history label lost");
  await checkedWait("history label",()=>!!document.querySelector('[data-opencode-final="'+id+'"] [data-history-references]')?.textContent?.includes("ARCH-901"));
  const item=b.cases[id];
  if(!item.review?.reason || item.review.at || item.review.draft || item.contact || item.closed || item.prompt?.kind==="review")throw Error("reference enabled review or side effect");
  await invoke("rendered",{step:220});
  for(const [index,action] of sample.actions.entries())if(text.includes(action))await invoke("rendered",{step:230+index});
}

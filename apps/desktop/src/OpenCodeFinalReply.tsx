import React, {useEffect, useState} from "react";
const invoke=window.__TAURI__.core.invoke;
type View={parts:string[]|null;generation:number|null;state:string;completion?:"complete"|"length"|"content_filter"|null;source_failed?:boolean};
export function OpenCodeFinalReply({id,generation,running}:{id:string;generation:number;running:boolean}) {
  const [view,setView]=useState<View>({parts:null,generation:null,state:"waiting"});
  useEffect(()=>{
    let live=true;
    setView({parts:null,generation:null,state:"waiting"});
    const read=async()=>{
      try{const value=await invoke<View>("opencode_final_text",{id,generation});if(live)setView(value);}
      catch{if(live)setView({parts:null,generation:null,state:"unavailable"});}
    };
    void read();const timer=setInterval(()=>void read(),400);
    return ()=>{live=false;clearInterval(timer);};
  },[id,generation]);
  const parts=view.generation===generation ? view.parts : null;
  return <section data-opencode-final={id} style={{border:"1px solid #ad7200",padding:12,maxHeight:"45vh",overflow:"auto"}}>
    <strong>OpenCode 本輪原文｜未經查證</strong>
    <p>僅本機暫存；證據採用判定另列。不代表可直接送出或寫回。</p>
    {view.generation===generation && view.completion==="length" && <p data-opencode-completion="length">回覆被截斷（OpenCode：length）。以下保留已收到的原文；證據是否核對另列，不自動續問。</p>}
    {view.generation===generation && view.completion==="content_filter" && <p data-opencode-completion="content_filter">OpenCode 端未提供完整回覆（content-filter）。以下保留已收到的原文；證據是否核對另列，不自動續問。</p>}
    {view.generation===generation && view.source_failed && <p data-opencode-source-failed>至少一個工具或來源回報查詢失敗，不代表已取得來源。已收到的回答仍列於下方，請核對證據與資料缺口。</p>}
    {parts?.length ? <pre data-opencode-final-text onCopy={e=>e.preventDefault()} onCut={e=>e.preventDefault()}
      style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",userSelect:"none"}}>{parts.join("")}</pre>
      : <p data-opencode-final-empty>{view.state==="waiting_after_send" ? "已送出，等待同輪 OpenCode 最終文字。"
        : running && (view.state==="waiting_before_send" || view.state==="not_retained" || view.state==="waiting") ? "發送前：正在確認本案與 OpenCode 狀態。"
        : view.state==="no_text" ? "OpenCode 已結束本輪，但未回傳最終文字。"
        : view.state==="before_send" ? "未取得回覆｜發送前失敗。尚未確認送出，請核對本案狀態與 OpenCode 登入。"
        : view.state==="after_send" ? "未取得回覆｜已送出，但未收到最終文字。請核對 OpenCode 與來源可用狀態。"
        : view.state==="interrupted" ? "未取得回覆｜本輪已中斷。請確認案件與執行狀態，不會顯示舊答案。"
        : view.state==="timeout" ? "未取得回覆｜ADE 等待最終文字逾時，已停止等待；尚未確認 OpenCode 是否停止。請查看同輪 OpenCode 執行狀態，不會自動重送。"
        : view.state==="not_retained" ? "本次啟動未保留此輪原文。重新查案才會取得新回覆，不會重播舊答案。"
        : "本案權限或狀態已改變，無法讀取此輪原文。"}</p>}
  </section>;
}

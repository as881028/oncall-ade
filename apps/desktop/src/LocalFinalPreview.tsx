import React, {useEffect, useState} from "react";
const invoke = window.__TAURI__.core.invoke;
type View = {available:boolean;enabled:boolean;parts:string[]|null;generation?:number|null};
export function LocalFinalPreview({id,generation,close,availability}:{id:string;generation:number|undefined;close:()=>void;availability:(value:boolean)=>void}) {
  const [view,setView]=useState<View>({available:false,enabled:false,parts:null});
  useEffect(()=>{
    let live=true;
    setView({available:false,enabled:false,parts:null});
    const read=async(enabled:boolean|null)=>{
      try {const v=await invoke<View>("local_final_preview",{id,enabled});if(live){setView(v);availability(v.available);}}
      catch {if(live)setView({available:true,enabled:false,parts:null});}
    };
    void read(id ? true : null);
    const timer=setInterval(()=>void read(null),400);
    return ()=>{live=false;clearInterval(timer);if(id)void invoke("local_final_preview",{id,enabled:false}).catch(()=>{});};
  },[id]);
  if(!id || !view.available)return null;
  return <section data-local-final-preview style={{border:"2px solid #ad7200",padding:12,maxHeight:"45vh",overflow:"auto",flexShrink:0}}>
    <strong>OpenCode 原始最終回覆｜本機開發預覽・尚未驗證</strong>
    <p>僅本次啟動的記憶體內容；不作證據、不送出、不儲存。只擷取啟用後本案的手動查案。</p>
    <button data-final-preview-disable onClick={close}>關閉並清除</button>
    {!view.enabled ? <p>預覽已停用或本案權限／狀態已改變。</p> : view.parts===null || view.generation!==generation ? <p>請手動重新調查本案，等待本輪最終文字。</p> : view.parts.length===0 ? <p data-final-preview-empty>本輪未取得 OpenCode 最終文字；請查看正常查案狀態。</p> :
      <pre data-final-preview-text onCopy={e=>e.preventDefault()} onCut={e=>e.preventDefault()} style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",userSelect:"none"}}>{view.parts.join("")}</pre>}
  </section>;
}

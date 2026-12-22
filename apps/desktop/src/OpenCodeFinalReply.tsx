import React, {useEffect, useState} from "react";
import {OpenCodeProgress, type Progress} from "./OpenCodeProgress";
const invoke=window.__TAURI__.core.invoke;
type View={revision?:number|null;verified_quotes?:{source_order:number;text:string}[];history_labels?:string[];caseId?:string;parts:string[]|null;generation:number|null;state:string;completion?:"complete"|"length"|"content_filter"|null;source_failed?:boolean;progress?:Progress|null};
type FinalView = {text:string; completion?:View["completion"]; source_failed?:boolean};

export function AdoptionDetails({separate, children}: {separate:boolean; children:React.ReactNode}) {
  return separate ? <details><summary>查看 ADE 核對紀錄</summary>{children}</details> : <>{children}</>;
}

function FinalText({text, completion, source_failed}: FinalView) {
  return <>
    {completion === "length" && <p data-opencode-completion="length">OpenCode 因長度限制截斷回覆，以下為收到的全部原文。</p>}
    {completion === "content_filter" && <p data-opencode-completion="content_filter">OpenCode 端限制了回覆，以下為收到的全部原文。</p>}
    {source_failed && <p data-opencode-source-failed>部分工具查詢失敗，請另行核對來源。</p>}
    {text && <pre data-opencode-final-text onCopy={e=>e.preventDefault()} onCut={e=>e.preventDefault()}
      style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",userSelect:"none"}}>{text}</pre>}
  </>;
}

// The host sends only keys on refresh and rechecks authorization on read.
export function LocalFinalReply(props: {replyKey:string} | {id:string; revision:number}) {
  const key = "replyKey" in props ? props.replyKey : undefined;
  const id = "id" in props ? props.id : undefined;
  const revision = "revision" in props ? props.revision : undefined;
  const [reply, setReply] = useState<FinalView | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setReply(undefined);
    const read = key !== undefined
      ? invoke<FinalView | null>("opencode_reply", {key})
      : invoke<FinalView | null>("native_final_text", {id, revision});
    read.then(v => {if (live) setReply(v);})
      .catch(() => {if (live) setReply(null);});
    return () => {live = false;};
  }, [key, id, revision, attempt]);
  if (reply === undefined) return null;
  if (!reply) return <p role="status">
    暫時無法讀取本機原文。
    <button type="button" onClick={() => setAttempt(n => n + 1)}>重新讀取原文</button>
  </p>;
  return <section data-opencode-final={key} data-native-final={id} style={{maxHeight:"45vh",overflow:"auto"}}>
    <strong>OpenCode 本輪原文｜未經查證</strong>
    <FinalText {...reply}/>
  </section>;
}

export function OpenCodeFinalReply({id,generation,running}:{id:string;generation:number;running:boolean}) {
  const [view,setView]=useState<View>({parts:null,generation:null,state:"waiting",caseId:id});
  useEffect(()=>{
    let live=true;
    setView({parts:null,generation:null,state:"waiting",caseId:id});
    let cached: View | undefined;
    let pending = false;
    const read = async () => {
      if (pending) return;
      pending = true;
      try {
        const value = await invoke<View>("opencode_final_text", {id,generation,knownRevision:cached?.revision});
        if (!live) return;
        const reuse = value.generation === generation && value.revision != null && value.revision === cached?.revision;
        cached = {...value, caseId:id, parts:reuse ? cached!.parts : value.parts};
        setView(cached);
      } catch {
        cached = undefined;
        if (live) setView({parts:null,generation:null,state:"read_unconfirmed",caseId:id});
      } finally {
        pending = false;
      }
    };
    void read();const timer=setInterval(()=>void read(),400);
    return ()=>{live=false;clearInterval(timer);};
  },[id,generation]);
  const current=view.caseId===id && view.generation===generation;
  const status=view.caseId===id ? view.state : "waiting";
  const parts=current ? view.parts : null;
  const text = React.useMemo(() => parts?.join("") ?? "", [parts]);
  return <section data-opencode-final={id} style={{border:"1px solid #ad7200",padding:12,maxHeight:"45vh",overflow:"auto"}}>
    <strong>OpenCode 本輪原文｜未經查證</strong>
    <p>僅本機暫存；證據採用判定另列。不代表可直接送出或寫回。</p>
    {current && <FinalText text={text} completion={view.completion} source_failed={view.source_failed}/>}
    {!parts?.some(s=>s.length>0) && <p data-opencode-final-empty>{status==="waiting_after_send" ? "已送出，等待同輪 OpenCode 最終文字。"
        : running && (status==="waiting_before_send" || status==="not_retained" || status==="waiting") ? "發送前：正在確認本案與 OpenCode 狀態。"
        : status==="no_text" ? "OpenCode 已結束本輪，但未回傳最終文字。"
        : status==="before_send" ? "未取得回覆｜發送前失敗。尚未確認送出，請核對本案狀態與 OpenCode 登入。"
        : status==="after_send" ? "未取得回覆｜已送出，但未收到最終文字。請核對 OpenCode 與來源可用狀態。"
        : status==="interrupted" ? "未取得回覆｜本輪已中斷。請確認案件與執行狀態，不會顯示舊答案。"
        : status==="timeout" ? "未取得回覆｜ADE 等待最終文字逾時，已停止等待；尚未確認 OpenCode 是否停止。請查看同輪 OpenCode 執行狀態，不會自動重送。"
        : status==="read_unconfirmed" ? "本機回條讀取未確認；未判定是否為權限或連線問題，請核對本機程式狀態。"
        : status==="not_retained" ? "本次啟動未保留此輪原文。重新查案才會取得新回覆，不會重播舊答案。"
        : "本案權限或狀態已改變，無法讀取此輪原文。"}</p>}
    <OpenCodeProgress progress={current ? view.progress : null} received={!!parts?.some(p=>p.length>0)}/>
    {current && !!view.history_labels?.length && <aside data-history-references>
      <strong>本輪歷史搜尋參考｜非本案證據</strong>
      <p>由已登錄搜尋回條提供；只確認來源標記，不代表內容正確或授權讀取他案。</p>
      <ul>{view.history_labels.map(id=><li key={id}>{id}</li>)}</ul>
    </aside>}
    {current && !!view.verified_quotes?.length && <aside data-verified-current-quotes>
      <strong>已核對的本案引文</strong>
      <p>引文與本輪來源逐字相符。正式採用的引文會隨案件保存，來源內容仍需人工核對。</p>
      {view.verified_quotes.map((q,i)=><div key={i}><small>本輪來源 {q.source_order}</small><blockquote style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{q.text}</blockquote></div>)}
    </aside>}
  </section>;
}

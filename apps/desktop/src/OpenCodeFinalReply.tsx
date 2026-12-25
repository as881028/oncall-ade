import React, {useEffect, useState} from "react";
import {Check, ChevronRight, Copy, Ellipsis, Mail, MessageSquare} from "lucide-react";
import {OpenCodeProgress} from "./OpenCodeProgress";
import {replyUpdates, type ReplyView as View} from "./replyUpdates";
const invoke=window.__TAURI__.core.invoke;
const subscribe = replyUpdates(invoke);
type FinalView = {text:string; completion?:View["completion"]; source_failed?:boolean};

export function AdoptionDetails({separate, children}: {separate:boolean; children:React.ReactNode}) {
  return separate ? <details><summary>查看 ADE 核對紀錄</summary>{children}</details> : <>{children}</>;
}

function FinalText({text, completion, source_failed, selectable}: FinalView & {selectable?: boolean}) {
  return <>
    {completion === "length" && <p data-opencode-completion="length">OpenCode 因長度限制截斷回覆，以下為收到的全部原文。</p>}
    {completion === "content_filter" && <p data-opencode-completion="content_filter">OpenCode 端限制了回覆，以下為收到的全部原文。</p>}
    {source_failed && <p data-opencode-source-failed>部分工具查詢失敗，請另行核對來源。</p>}
    {text && <pre data-opencode-final-text onCopy={selectable ? undefined : e=>e.preventDefault()} onCut={e=>e.preventDefault()}
      style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",userSelect:selectable ? "text" : "none"}}>{text}</pre>}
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

type Recipient = {evidence: string[]; ask?: () => void; record: React.ReactNode};

function CopyReply({text}: {text: string}) {
  const [result, setResult] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  }
  return <>
    <button type="button" className="copyReply" onClick={copy} aria-live="polite">
      {result === "copied" ? <><Check size={15}/>已複製</> : <><Copy size={15}/>複製回覆</>}
    </button>
    {result === "failed" && <small role="status">無法複製，請選取原文手動複製。</small>}
  </>;
}

export function OpenCodeFinalReply({id,generation,running,simple,recipient}: {
  id:string; generation:number; running:boolean; simple:boolean; recipient?:Recipient;
}) {
  const [showRecord, setShowRecord] = useState(false);
  const [view,setView]=useState<View>({parts:null,generation:null,state:"waiting",caseId:id});
  useEffect(() => {
    setView({parts:null, generation:null, state:"waiting", caseId:id});
    return subscribe(id, generation, setView);
  }, [id, generation]);
  const current=view.caseId===id && view.generation===generation;
  const status=view.caseId===id ? view.state : "waiting";
  const parts=current ? view.parts : null;
  const text = React.useMemo(() => parts?.join("") ?? "", [parts]);
  const answer = <>
    {current && <FinalText text={text} selectable={!!recipient} completion={view.completion} source_failed={view.source_failed}/>}
    {!text && <p data-opencode-final-empty>{status==="waiting" && !running ? "正在讀取本輪原文…"
        : status==="waiting_after_send" ? "已送出，等待同輪 OpenCode 最終文字。"
        : running && (status==="waiting_before_send" || status==="not_retained" || status==="waiting") ? "發送前：正在確認本案與 OpenCode 狀態。"
        : status==="no_text" ? "OpenCode 已結束本輪，但未回傳最終文字。"
        : status==="before_send" ? "未取得回覆｜發送前失敗。尚未確認送出，請核對本案狀態與 OpenCode 登入。"
        : status==="after_send" ? "未取得回覆｜已送出，但未收到最終文字。請核對 OpenCode 與來源可用狀態。"
        : status==="interrupted" ? "未取得回覆｜本輪已中斷。請確認案件與執行狀態，不會顯示舊答案。"
        : status==="timeout" ? "未取得回覆｜ADE 等待最終文字逾時，已停止等待；尚未確認 OpenCode 是否停止。請查看同輪 OpenCode 執行狀態，不會自動重送。"
        : status==="read_unconfirmed" ? "本機回條讀取未確認；未判定是否為權限或連線問題，請核對本機程式狀態。"
        : status==="not_retained" ? "本次啟動未保留此輪原文。重新查案才會取得新回覆，不會重播舊答案。"
        : "本案權限或狀態已改變，無法讀取此輪原文。"}</p>}
  </>;
  const audit = <>
    <OpenCodeProgress key={JSON.stringify([id,generation])} progress={current ? view.progress : null}
      received={!!text} compact={simple && !running && view.completion === "complete" && !view.source_failed}/>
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
  </>;
  if (recipient) {
    const count = recipient.evidence.length || (current && view.verified_quotes?.length) || 0;
    return <>
      <section className="customerReply" data-opencode-final={id} aria-label="給 USER 的回覆">
        <h3><Mail size={17} aria-hidden="true"/>給 USER 的回覆</h3>
        <div className="replyBody">{answer}</div>
        <div className="replyActions">
          {text && <CopyReply key={view.revision} text={text}/>}
          {recipient.ask && <button type="button" className="askCase" onClick={recipient.ask}>
            <MessageSquare size={15}/>追問 ADE
          </button>}
          <button type="button" className="moreCase" aria-label="案件操作與紀錄" title="案件操作與紀錄"
            aria-expanded={showRecord} onClick={() => setShowRecord(!showRecord)}><Ellipsis size={18}/></button>
        </div>
        <details className="proofList" data-raw>
          <summary><ChevronRight size={15} aria-hidden="true"/>查證依據（{count}）</summary>
          {recipient.evidence.map((line, i) => <div className="proofRow" key={i}>{line}</div>)}
          {!count && <p>本輪沒有可核對的本案引文。</p>}
          {recipient.evidence.length ? <details>
            <summary>OpenCode 執行紀錄與引文</summary>
            {audit}
          </details> : audit}
        </details>
      </section>
      <div className="caseRecord" hidden={!showRecord}>{recipient.record}</div>
    </>;
  }
  return <section data-opencode-final={id} style={{border:simple ? undefined : "1px solid #ad7200",padding:simple ? "8px 0" : 12,maxHeight:"45vh",overflow:"auto"}}>
    <strong>OpenCode 本輪原文｜未經查證</strong>
    {!simple && <p>僅本機暫存，證據採用判定另列。請核對後再回覆。</p>}
    {answer}
    {audit}
  </section>;
}

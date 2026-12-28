import React, {useEffect, useState} from "react";
import {ArrowRight, Check, ChevronDown, Copy, Ellipsis, History, Mail, MessageSquare, TextSelect} from "lucide-react";
import {replyBrief, type ShiftCard} from "./shiftStatus";
import {OpenCodeProgress} from "./OpenCodeProgress";
import {replyUpdates, type ReplyView as View} from "./replyUpdates";
const invoke=window.__TAURI__.core.invoke;
const subscribe = replyUpdates(invoke);
type FinalView = {text:string; completion?:View["completion"]; source_failed?:boolean};

export function AdoptionDetails({separate, children}: {separate:boolean; children:React.ReactNode}) {
  return separate ? <details><summary>查看分析</summary>{children}</details> : <>{children}</>;
}

function Limitations({completion, source_failed}: Pick<FinalView,"completion"|"source_failed">) {
  return <>
    {completion === "length" && <p data-opencode-completion="length">回覆太長，後面有一段沒收到。</p>}
    {completion === "content_filter" && <p data-opencode-completion="content_filter">OpenCode 限制了部分內容，回覆不完整。</p>}
    {completion === "unconfirmed" && <p data-opencode-completion="unconfirmed">這次的回覆可能不完整。</p>}
    {source_failed && <p data-opencode-source-failed>有些資料沒查到。</p>}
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
    暫時讀不到回覆。
    <button type="button" onClick={() => setAttempt(n => n + 1)}>再讀一次</button>
  </p>;
  return <section data-opencode-final={key} data-native-final={id} style={{maxHeight:"45vh",overflow:"auto"}}>
    <Limitations {...reply}/>
    <pre data-opencode-final-text>{reply.text}</pre>
  </section>;
}

type Recipient = {card:ShiftCard; evidence:string[]; ask?: () => void; record:React.ReactNode};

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
    {result === "failed" && <small role="status">複製失敗，請全選後手動複製。</small>}
  </>;
}

export function OpenCodeFinalReply({id,generation,running,simple,recipient}: {
  id:string; generation:number; running:boolean; simple:boolean; recipient?:Recipient;
}) {
  const [view,setView]=useState<View>({parts:null,generation:null,state:"waiting",caseId:id});
  useEffect(() => {
    setView({parts:null, generation:null, state:"waiting", caseId:id});
    return subscribe(id, generation, setView);
  }, [id, generation]);
  const current=view.caseId===id && view.generation===generation;
  const status=view.caseId===id ? view.state : "waiting";
  const parts=current ? view.parts : null;
  const text = React.useMemo(() => parts?.join("") ?? "", [parts]);
  const progress = current ? view.progress : null;
  const empty = !text && <p role="status" data-opencode-final-empty>
    {emptyReply(status,running,progress?.reason)}
  </p>;
  const limits = current && <Limitations completion={view.completion} source_failed={view.source_failed}/>;
  const audit = <>
    <OpenCodeProgress progress={progress} received={!!text}/>
    {text && <small>原始回覆僅供參考，請核對來源。</small>}
    {current && !!view.history_labels?.length && <aside data-history-references>
      <strong>相關舊工單（非本案證據）</strong>
      <ul>{view.history_labels.map(key=><li key={key}>{key}</li>)}</ul>
    </aside>}
    {current && !!view.verified_quotes?.length && <aside data-verified-current-quotes>
      <strong>和來源相符的原文</strong>
      {view.verified_quotes.map((q,i)=><div key={i}><small>來源 {q.source_order}</small><blockquote>{q.text}</blockquote></div>)}
    </aside>}
  </>;
  if (recipient) {
    return <TicketReply key={JSON.stringify([id,generation])} id={id} recipient={recipient}
      view={view} text={text} empty={empty} limits={limits} audit={audit}/>;
  }
  return <section data-opencode-final={id} className="inlineReply" key={generation}>
    {limits}{empty}
    {text && <pre data-opencode-final-text>{text}</pre>}
    {simple ? <details><summary>查詢紀錄</summary>{audit}</details> : audit}
  </section>;
}

function emptyReply(state:string, running:boolean, reason?:string|null) {
  if (reason === "PERMISSION_REQUIRED") return "權限不足，請確認 OpenCode 能查哪些資料。";
  switch (state) {
    case "waiting": return running ? "正在準備查詢…" : "正在讀取回覆…";
    case "waiting_before_send": return "正在準備查詢…";
    case "waiting_after_send": return "正在查詢…";
    case "no_text": return "查詢已結束，OpenCode 沒有回覆。";
    case "before_send": return reason === "RUNTIME_UNAVAILABLE"
      ? "連不上 OpenCode，這次還沒送出。" : "送出前出了問題，請確認工單和登入狀態。";
    case "after_send": return "問題已送出，但沒收到回覆。請查看查詢紀錄。";
    case "interrupted": return "查詢中斷了，請先確認工單狀態。";
    case "timeout": return "等不到回覆。OpenCode 可能還在查，ADE 不會自動重送。";
    case "dispatch_unconfirmed": return "不確定問題有沒有送到。請先查看原對話，ADE 不會自動重送。";
    case "final_unconfirmed": return "無法確認這次收到的回覆屬於哪個問題，暫時不顯示。";
    case "read_unconfirmed": return "暫時讀不到回覆，正在重試。";
    case "not_retained": return running ? "正在準備查詢…" : "找不到這次的回覆。";
    default: return "工單狀態或權限有變，現在看不到這則回覆。";
  }
}

function TicketReply({id,recipient,view,text,empty,limits,audit}:{
  id:string; recipient:Recipient; view:View; text:string;
  empty:React.ReactNode; limits:React.ReactNode; audit:React.ReactNode;
}) {
  const [showRecord,setShowRecord] = useState(false);
  const [draft,setDraft] = useState(false);
  const log = React.useRef<HTMLDetailsElement>(null);
  const raw = React.useRef<HTMLPreElement>(null);
  const draftId = React.useId();
  const {card} = recipient;
  const brief = replyBrief(card,view);
  function selectText() {
    const selection = window.getSelection();
    if (!selection || !raw.current) return;
    const range = document.createRange();
    range.selectNodeContents(raw.current);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  return <>
    <section className="customerReply" data-opencode-final={id} aria-label="工單回覆">
      <div className="replyBrief" aria-live="polite">
        {limits}{empty}
        {text && <>
          {brief.fact && <p>{brief.fact}</p>}
          <p className="replyNext"><ArrowRight size={16} aria-hidden="true"/>{brief.step}</p>
        </>}
      </div>
      <div className="ticketTools">
        {text && <button type="button" className="draftToggle" aria-expanded={draft} aria-controls={draftId}
          onClick={() => {if(log.current)log.current.open=false;setDraft(!draft);}}>
          <Mail size={15}/>回覆草稿<ChevronDown size={14}/>
        </button>}
        <div className="ticketMore">
          {recipient.ask && <button type="button" className="askCase" onClick={recipient.ask}>
            <MessageSquare size={15}/>追問
          </button>}
          <button type="button" className="moreCase" aria-label="案件操作與紀錄" title="案件操作與紀錄"
            aria-expanded={showRecord} onClick={() => setShowRecord(!showRecord)}><Ellipsis size={18}/></button>
        </div>
        <details className="proofList" data-raw ref={log} onToggle={event=>{if(event.currentTarget.open)setDraft(false);}}>
          <summary><History size={15}/>查詢紀錄<ChevronDown size={14}/></summary>
          <div className="ticketLog">
            {audit}
            {!!recipient.evidence.length && <strong>這張工單的資料</strong>}
            {recipient.evidence.map((line,i)=><div className="proofRow" key={i}>{line}</div>)}
          </div>
        </details>
      </div>
      {text && <div id={draftId} className="ticketDraft" hidden={!draft}>
        <div className="replyBody"><pre ref={raw} data-opencode-final-text>{text}</pre></div>
        <div className="replyActions">
          <small>還沒送出</small>
          <button type="button" onClick={selectText}><TextSelect size={15}/>全選</button>
          <CopyReply key={view.revision} text={text}/>
        </div>
      </div>}
    </section>
    <div className="caseRecord" hidden={!showRecord}>{recipient.record}</div>
  </>;
}

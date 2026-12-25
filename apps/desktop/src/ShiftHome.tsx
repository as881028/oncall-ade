import React from "react";
import {AlertTriangle, CheckCircle2, ChevronRight, Send, Clock3, Inbox, Sparkles, PanelRightOpen} from "lucide-react";
import type {Board, Item} from "./main";
import {companyAssignments} from "./companyAssignments";
import {assignmentComment, replyComment} from "./dailyReplies";
import {visibleCase} from "./laterUpdates";
import {sourceGap, taskOrder} from "./workPriority";
import {shiftCard, shiftLabels, type ShiftCard, type ShiftStatus} from "./shiftStatus";
import "./shiftHome.css";

const sections = [
  ["mine", Inbox, "目前沒有需要你處理的案件"],
  ["ai", Sparkles, "目前沒有進行中的調查"],
  ["waiting", Clock3, "目前沒有等待回覆的案件"],
  ["done", CheckCircle2, "還沒有已完成的案件"],
] as const;
type Entry = {c: Item; card: ShiftCard};

function order(a: Entry, b: Entry) {
  const x = a.c, y = b.c;
  if (a.card.urgent !== b.card.urgent) return a.card.urgent ? -1 : 1;
  if (a.card.status === "done") return y.updated - x.updated;
  if (a.card.status === "waiting") return (x.contact?.next ?? 0) - (y.contact?.next ?? 0);
  return taskOrder(x,y);
}

function TicketLink({c, visit, label = c.id}: {c: Item; visit: (id:string) => void; label?:string}) {
  return <button type="button" className="shiftEntry" data-shift-id={c.id}
    aria-label={"查看 " + c.id + " 詳情"} onClick={() => visit(c.id)}>
    {label}<PanelRightOpen size={13} aria-hidden="true"/>
  </button>;
}

export function ShiftPreview({c, card, visit}: Entry & {visit: (id:string) => void}) {
  const finding = !c.sessions.standard && card.status === "mine" ? card.action : card.system;
  if (!c.alert && !c.changed && c.sessions.standard?.agent_dispatch && c.sessions.standard.state !== "running") {
    return <p className="shiftSentence">
      收到工單 <b>{c.id}</b>「{c.title}」，{finding}{!/[。！？.!?]$/.test(finding) && "。"}
      <br/><TicketLink c={c} visit={visit} label="查看詳情"/>
    </p>;
  }
  return <p className="shiftSentence" data-urgent={card.urgent || undefined}>
    {card.urgent ? "嚴重告警 " : c.alert ? "監控告警 " : c.changed ? "工單有更新 " : "收到工單 "}
    <TicketLink c={c} visit={visit}/>「{c.title}」，{finding}{!/[。！？.!?]$/.test(finding) && "。"}
  </p>;
}

export function shiftSummary(b: Board, now: number) {
  const groups: Record<ShiftStatus, Entry[]> = {mine:[], ai:[], waiting:[], done:[]};
  for (const [id,c] of Object.entries(b.cases)) {
    if (id !== c.id || !visibleCase(c)) continue;
    const card = shiftCard(b,c,now);
    groups[card.status].push({c,card});
  }
  for (const [key] of sections) groups[key].sort(order);
  const assignments = companyAssignments(b,now);
  const warning = assignments && !assignments.ready ? assignments.title :
    sourceGap(b,now) ? "來源資料不完整，僅列已知案件" : undefined;
  const urgent = groups.mine.filter(row => row.card.urgent).length;
  const comment = groups.mine.find(({c}) => assignmentComment(c,false,now) ||
    (c.reply_comment && c.reply_comment.at <= now && replyComment(c,false)));
  return {groups, urgent, warning, comment};
}
export type Shift = ReturnType<typeof shiftSummary>;
export type AskShift = (c: Item) => void;

// Reading a list is local. Only the case button submits a scoped question.
// The host validates the original identity and current assignment again.
export function ShiftPicker({shift, active, toggle, ask, sending}: {
  shift: Shift; active: string | null; toggle: (key: ShiftStatus | null) => void;
  ask: AskShift; sending: boolean;
}) {
  const {groups, urgent, warning} = shift;
  const section = sections.find(([key]) => key === active);
  return <>
    <div className="shiftBar" role="group" aria-label="值班案件">
      {sections.map(([key,Icon]) => {
        const label = shiftLabels[key] + " " + groups[key].length + " 件" +
          (key === "mine" && urgent ? "，嚴重告警 " + urgent + " 件" : "");
        return <button type="button" key={key} className="shiftHeading"
          data-shift-group={key} data-empty={!groups[key].length || undefined} aria-label={label} title={label}
          aria-expanded={key === active} aria-controls={key === active ? "shift-picker" : undefined}
          onClick={() => toggle(key === active ? null : key)}>
          <Icon size={16} aria-hidden="true"/>
          {key === "mine" && <span>{shiftLabels[key]}</span>}
          <b>{groups[key].length}</b>
          {key === "mine" && urgent > 0 && <AlertTriangle size={14} className="shiftUrgent" aria-hidden="true"/>}
        </button>;
      })}
    </div>
    {section && <section className="shiftPicker workPanel" id="shift-picker"
      aria-label={shiftLabels[section[0]]}>
      <header><b>{shiftLabels[section[0]]} · {groups[section[0]].length}</b>
        {groups[section[0]].length > 0 && <small>選取後會直接向助手提問</small>}
      </header>
      {groups[section[0]].length ? groups[section[0]].map(({c,card}) =>
        <button key={c.id + "-" + c.opened} type="button" data-shift-id={c.id}
          aria-label={"請助手看 " + c.id + " " + c.title} title={c.title + " · 點選後直接送出提問"}
          data-urgent={card.urgent || undefined} disabled={sending} onClick={() => ask(c)}>
          <b>{c.id}</b><span>{c.title}</span><Send size={14} aria-hidden="true"/>
        </button>) : <p>{warning ? "暫無可顯示的資料" : section[2]}</p>}
    </section>}
  </>;
}

export function ShiftGreeting({shift, ask, sending, visit}: {shift: Shift; visit:(id:string) => void; ask: AskShift; sending: boolean}) {
  const {groups,comment,warning} = shift;
  const first = groups.mine[0]?.c;
  const other = comment?.c.id !== first?.id ? comment?.c : undefined;
  return <div className="shiftGreeting line">
    <div className="msg">
      <p>{warning ? "目前資料不完整，請先確認來源。" :
        first ? <>先看 <TicketLink c={first} visit={visit}/>，{first.title}，{groups.mine[0].card.system}</> :
        groups.ai.length ? <>目前有 {groups.ai.length} 件正在調查，暫時不用你處理。</> :
        "目前沒有需要你處理的案件。"}</p>
      {!warning && other && <p><TicketLink c={other} visit={visit}/> 有新留言，請看一下最新的內容。</p>}
      {!warning && first && <div className="shiftChoices">
        <button type="button" disabled={sending} onClick={() => ask(first)}>幫我看 {first.id}</button>
        {other && <button type="button" disabled={sending} onClick={() => ask(other)}>看 {other.id} 的新留言</button>}
      </div>}
    </div>
  </div>;
}

// Use the live case reference. Never copy analysis into a second saved
// answer that could outlive an assignment change or a newer source update.
export function ShiftAnswer({b,c,now,visit,ask}: {
  b: Board; c: Item; now: number; visit: () => void; ask: () => void;
}) {
  const card = shiftCard(b,c,now);
  const pending = !c.closed && !c.unlisted && card.status === "mine" &&
    !c.sessions.standard && c.prompt?.kind === "start" && !b.model.initial_queue?.includes(c.id);
  const busy = pending && (!!b.model.question || b.model.queued.length > 0);
  return <div className="shiftAnswer" data-case-id={c.id}>
    <strong>{c.id} · {c.title}</strong>
    <p>{card.system}</p>
    {card.status !== "done" && !card.initialReply && <p className="shiftNext">{busy
      ? "助手正在處理其他問題，這張還沒送查。稍後再選一次。"
      : card.status === "ai" ? "正在處理，暫時不用你接手。" : card.action}</p>}
    <div className="shiftChoices">
      <button type="button" className="shiftDetails" data-status-id={c.id} onClick={visit}>
        {card.status === "ai" ? "查看進度" : card.initialReply ? "查看詳情" : c.review?.draft && !c.contact && !c.changed && !c.closed && !c.unlisted
          ? "查看回覆草稿" : "查看原案" } <ChevronRight size={14}/>
      </button>
      {!c.closed && !c.unlisted && <button type="button" onClick={ask}>繼續追問</button>}
    </div>
  </div>;
}

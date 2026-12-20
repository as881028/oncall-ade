import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import {Check, ChevronRight, X} from "lucide-react";
import type {Action, Board} from "./main";
import {labels, sourceGap} from "./NextAction";
import {active, firstAction, matchingGroups, selectedUnread, unreadAtVisit, unreadGroups, type BriefVisit, type Unread, type UnreadVersion} from "./workPriority";
import {taskTitle} from "./dailyReplies";
import {Deadline} from "./ReminderDialog";

export function groupUnread(b: Board) {
  const {rows, groups, newest, first} = unreadGroups(b);
  const needs = rows.filter(active);
  const review = needs.filter(c => c.prompt?.kind === "review").length;
  const recovered = rows.filter(c => c.alert && c.closed).length;
  const due = rows.filter(c => c.update.reminder_due_at).length;
  const gap = sourceGap(b);
  const counts = [
    "未讀 " + rows.length + " 筆",
    groups.length < rows.length && groups.length + " 組",
    needs.length > review && needs.length + " 件待處理",
    review > 0 && (review < needs.length ? "其中 " : "") + review + " 件待覆核",
    recovered > 0 && recovered + " 件告警解除",
    gap && "來源不完整",
  ].filter(Boolean).join(" · ");
  return {groups, newest, total: rows.length, counts, due, first, gap};
}
export type Brief = ReturnType<typeof groupUnread>;
export type {BriefVisit} from "./workPriority";
const pageSize = 6;

function briefVisit(item: Unread, owner: string, limit = pageSize, dueOnly = false): BriefVisit {
  return {id: item.id, owner, seq: item.update.seq, limit, dueOnly};
}

type ReadSource = {source: "group"; owner: string; seq: number} |
  {source: "digest"; number: number; seq: number};

// Keep the version on the rendered action. The host rechecks it before writing.
export function ReadOne({act, id, shown, className, disabled, onRead}: {
  act: Action; id: string; shown: ReadSource; className: string; disabled?: boolean; onRead?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const label = "只將 " + id + " 標為已讀";
  async function mark() {
    if (pending || disabled) return;
    setPending(true);
    try {
      if (await act("ack_case", id, JSON.stringify(shown))) onRead?.();
    } finally {
      setPending(false);
    }
  }
  return <button type="button" className={className} data-case={id} key={shown.seq}
    aria-label={label} title={label} disabled={disabled || pending} onClick={() => void mark()}>
    <Check size={13} aria-hidden="true"/>標為已讀
  </button>;
}

// The destination owns the version, including when an editor moves between
// the ticket and a recovered alert. A poll never consents to a newer update.
export function PriorityUpdate({id, shown, brief, act, refresh}: {
  id: string; shown?: UnreadVersion; brief: Brief; act: Action;
  refresh: (version: UnreadVersion) => void;
}) {
  const current = selectedUnread(brief.groups, id, shown);
  if (!current && shown?.id !== id) return null;
  return <div className="priorityUpdate" data-case={id}>
    {!current ? <span className="priorityReadDone" role="status">{id} 的異動已讀</span>
      : current.changed ? <>
        <span role="status">{id} 有新異動或關聯變更，請重新核對。</span>
        <button type="button" className="refreshPriority" key={JSON.stringify(current.version)}
          onClick={() => refresh(current.version)}>查看最新異動</button>
      </> : <>
        <div className="priorityDetails" tabIndex={-1} role="group" aria-label={id + " 未讀異動"}>
          <UnreadDetails gap={brief.gap} item={current.item} owner={current.version.owner}/>
        </div>
        <ReadOne className="ackPriority" id={id} act={act} key={JSON.stringify(current.version)}
          shown={{source:"group", owner:current.version.owner, seq:current.version.seq}}/>
      </>}
  </div>;
}

export function ViewedChange({visit, brief, act, back, advance}: {
  visit: BriefVisit; brief: Brief; act: Action; back: () => void; advance: (origin: BriefVisit) => void;
}) {
  const [confirmed, setConfirmed] = useState<BriefVisit>();
  const {id, owner, seq} = visit;
  const current = unreadAtVisit(brief.groups, visit);
  const refresh = current?.refresh;
  // Require both a successful action on this visit and the live removal of its unread
  // version. A new update (including a regrouping) takes precedence over navigation.
  const done = confirmed === visit && !current;
  const next = done ? firstAction(matchingGroups(brief.groups, visit.dueOnly)) : undefined;
  return <span className="viewedChange">
    {refresh ? <>
      <small role="status">已有新異動，請重新確認</small>
      <button type="button" className="refreshUnread" key={JSON.stringify([id, refresh.owner, refresh.seq])}
        onClick={() => advance(refresh)}>查看最新異動</button>
    </> : current ? <>
      {visit.refreshed && <span className="latestUnread" tabIndex={-1} role="group" aria-label={id + " 最新未讀異動"}>
        <UnreadDetails gap={brief.gap} item={current.item} owner={owner}/>
      </span>}
      <ReadOne className="ackViewedCase" id={id} act={act} shown={{source: "group", owner, seq}}
        onRead={() => setConfirmed(visit)}/>
    </> : <small role="status">{done && !next
      ? (visit.dueOnly ? "已讀 · 此篩選沒有其他待處理的未讀" : "已讀 · 沒有其他待處理的未讀")
      : "已讀"}</small>}
    {next && <button type="button" className="nextUnread" data-target={next.item.id} data-owner={next.owner}
      key={JSON.stringify([next.owner, next.item.id, next.item.update.seq, next.item.prompt.kind])}
      title={next.item.title}
      onClick={() => advance(briefVisit(next.item, next.owner, visit.limit, visit.dueOnly))}>
      下一件 {next.item.id} · {status(next.item)}<ChevronRight size={14} aria-hidden="true"/>
    </button>}
    <button type="button" className="backToBrief" onClick={back}>回到異動摘要</button>
  </span>;
}

// A return is a cue to summarize unread work, never a read receipt. The
// webview may suspend its polling while hidden, so include the next board read.
export function useReturnHint(visible: boolean, b: Board, newest: number) {
  const [foreground, setForeground] = useState(true);
  const [show, setShow] = useState(newest > 0);
  const seen = useRef(newest);
  const away = useRef<number | null>(null);
  const resume = useRef<Board | null>(null);
  useEffect(() => {
    const leave = () => setForeground(false);
    const back = () => setForeground(true);
    const change = () => setForeground(!document.hidden);
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", change);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", change);
    };
  }, []);
  useLayoutEffect(() => {
    if (!visible || !foreground) {
      away.current ??= seen.current;
      resume.current = null;
      return;
    }
    if (away.current !== null) {
      if (newest > away.current) setShow(true);
      else if (!resume.current) resume.current = b;
      if (newest > away.current || resume.current !== b) {
        away.current = null;
        resume.current = null;
      }
    }
    if (!newest) setShow(false);
    seen.current = Math.max(seen.current, newest);
  }, [b, newest, visible, foreground]);
  return {show: show && newest > 0, dismiss: () => setShow(false)};
}

export function ReturnHint({brief, open, dismiss, visit, priority}: {
  brief: Brief; open: () => void; dismiss: () => void; visit: (origin: BriefVisit) => void;
  priority?: {open: () => void; sending: boolean; readFirst: boolean};
}) {
  const first = brief.first;
  return <div className="returnHint">
    <button type="button" className="returnSummary" onClick={open}>
      <span role="status">{brief.counts}{brief.due > 0 && " · 稍後提醒到期 " + brief.due + " 件"}</span>
      <b>查看異動</b><ChevronRight size={14}/>
    </button>
    <div className="returnOptions">
      {priority && <button type="button" className="askReturnPriority" disabled={priority.sending}
        title="比較已讀和未讀待辦，找回未完成編輯" onClick={priority.open}>
        {priority.readFirst && <small>已讀案件排在最前</small>}看優先建議
      </button>}
      <button type="button" aria-label="收起提示，保留未讀" onClick={dismiss}><X size={15}/></button>
    </div>
    {first && <button type="button" className="returnPriority"
      key={JSON.stringify([first.owner, first.item.id, first.item.update.seq])}
      data-target={first.item.id} data-owner={first.owner} title={first.item.title}
      onClick={() => {dismiss(); visit(briefVisit(first.item, first.owner));}}>
      <strong>未讀先看 {first.item.id}</strong>
      <span className="priorityReason">{first.reason}</span>
      <span className="priorityDetail">{unreadChanges(first.item)}{taskTitle(first.item, brief.gap)}</span>
      <b>{status(first.item)}</b><ChevronRight size={14} aria-hidden="true"/>
    </button>}
  </div>;
}

function status(c: Unread) {
  if (c.closed) return c.alert ? "告警已解除" : "工單已結束";
  if (c.observation.since) return "助手觀察中";
  if (c.prompt?.until) return <>{c.update.reminder_due_at && "目前 "}
    <Deadline at={c.prompt.until} compact/>{c.prompt.kind === "follow_up" ? " 跟進" : " 提醒"}</>;
  if (c.prompt?.kind === "draft" && c.reply_base) return "確認是否已回覆";
  if (c.prompt) return labels[c.prompt.kind];
  if (c.sessions.standard?.state === "running") return "調查中";
  return c.review?.reason || "查看現況";
}

// These are historical changes. The action always comes from the current case.
const changes: Record<string, string> = {
  TrackingGap: "定時追蹤有缺口",
  FollowupDue: "跟進到期", Assigned: "新派單", Alert: "新告警", Escalated: "嚴重度升級", Edited: "內容更新",
  Evidence: "證據異動", Blocked: "查證曾受阻", Invalidated: "轉回建議曾失效",
  Reviewable: "曾開放覆核", Recovered: "告警解除", Handback: "觀察有變", Closed: "工單結束",
};

// Unread events accumulate. Do not imply that any one of them is the latest state.
export function unreadChanges(c: Unread) {
  const events = c.update.events.map(k => changes[k] ?? "狀態更新");
  if (c.update.reminder_due_at) events.unshift("稍後提醒到期");
  return events.length ? events.join("、") + " · " : "";
}

function UnreadDetails({item: c, owner, gap}: {item: Unread; owner?: string; gap: boolean}) {
  return <>
    <span className="briefTitle"><b>{c.id}</b> {taskTitle(c, gap)}
      {owner && owner !== c.id && <small>關聯 {owner}</small>}
    </span>
    <span className="briefEvents">
      {c.update.reminder_due_at && <span className="dueReason">
        稍後提醒到期 · <Deadline at={c.update.reminder_due_at}/>
      </span>}
      {c.update.events.length > 0 && <>{c.update.reminder_due_at ? "其他未讀" : <Deadline at={c.update.at}/>}
        {" · "}{c.update.events.map(k => changes[k] ?? "狀態更新").join("、")}
      </>}
    </span>
    <span className={active(c) ? "briefNext" : "briefState"}>{status(c)}</span>
  </>;
}

export function ChangePanel({brief, act, select, history, close, restore}: {
  brief: Brief; act: Action; select: (visit: BriefVisit) => void; history: () => void; close: () => void;
  restore?: BriefVisit;
}) {
  const panel = useRef<HTMLElement>(null);
  const [dueOnly, setDueOnly] = useState(restore?.dueOnly ?? false);
  const filtered = dueOnly && brief.due > 0;
  // A group can only be acknowledged when every member is shown.
  const groups = matchingGroups(brief.groups, filtered);
  const [limit, setLimit] = useState(() => {
    if (!restore) return pageSize;
    const target = groups.findIndex(g => g.items.some(c => c.id === restore.id));
    const index = target >= 0 ? target : groups.findIndex(g => g.key === restore.owner);
    return Math.max(restore.limit, index + 1);
  });
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    if (!restore || !panel.current) return;
    const rows = Array.from(panel.current.querySelectorAll<HTMLButtonElement>(".briefJump"));
    const target = rows.find(row => row.dataset.target === restore.id)
      ?? rows.find(row => row.dataset.owner === restore.owner) ?? rows[0]
      ?? panel.current.querySelector<HTMLButtonElement>(".showHistory");
    target?.focus({preventScroll: true});
    target?.scrollIntoView({block: "center"});
  }, [restore]);
  useEffect(() => {
    if (!brief.due) setDueOnly(false);
  }, [brief.due]);
  async function acknowledge(key: string, versions: string) {
    if (pending) return;
    setPending(true);
    try {
      await act("ack_group", key, versions);
    } finally {
      setPending(false);
    }
  }
  return <section ref={panel} className="workPanel changePanel" aria-label="依事件整理的未讀異動">
    <div className="briefHead">
      <strong role="status">{brief.total ? brief.counts : "目前沒有未讀異動"}</strong>
      <button className="showHistory" onClick={history}>逐筆摘要</button>
      <button onClick={close} aria-label="收起異動摘要"><X size={15}/></button>
    </div>
    {brief.due > 0 && <div className="dueFilter">
      <button className="filterDue" aria-pressed={filtered}
        onClick={() => {setLimit(pageSize); setDueOnly(!filtered);}}>
        {filtered ? "顯示全部未讀" : "只看稍後提醒到期 · " + brief.due + " 件"}
      </button>
      {filtered && <span role="status">到期 {brief.due} 件{groups.some(g => g.items.length > 1) && "，含同組其他未讀"}</span>}
    </div>}
    {groups.slice(0, limit).map(group => {
      const versions = JSON.stringify(group.items.map(c => [c.id, c.update.seq]));
      const multiple = group.items.length > 1;
      const readGroup = group.items.length <= 10 ? (
        <button key={versions} className="ackGroup" disabled={pending}
          aria-label={"標示已讀 " + group.items.map(c => c.id).join("、")}
          onClick={() => void acknowledge(group.key, versions)}>
          <Check size={14}/>{multiple ? "整組已讀" : "標為已讀"}
        </button>
      ) : <button onClick={history}>逐頁確認</button>;
      return <div className="briefGroup" key={group.key} data-linked={multiple || undefined}>
        {multiple && <div className="briefGroupHead">
          <strong>關聯 {group.key} · {group.items.length} 筆未讀</strong>{readGroup}
        </div>}
        <div className="briefRows">
          {group.items.map(c => (
            <div className="briefRow" key={c.id}>
              <button className="briefJump" data-target={c.id} data-owner={group.key}
                onClick={() => select(briefVisit(c, group.key, limit, filtered))}>
                <UnreadDetails gap={brief.gap} item={c} owner={multiple ? undefined : group.key}/>
              </button>
              {multiple && <ReadOne act={act} disabled={pending} id={c.id} className="ackCase"
                shown={{source: "group", owner: group.key, seq: c.update.seq}}/>}
            </div>
          ))}
        </div>
        {!multiple && readGroup}
      </div>;
    })}
    {groups.length > limit &&
      <button className="moreGroups" onClick={() => setLimit(limit + pageSize)}>再看 {Math.min(pageSize, groups.length-limit)} 組</button>}
  </section>;
}

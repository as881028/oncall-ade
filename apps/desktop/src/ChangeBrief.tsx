import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import {Check, ChevronRight, X} from "lucide-react";
import type {Action, Board, Item} from "./main";
import {labels, sourceGap, taskOrder, type Task} from "./NextAction";
import {Deadline} from "./ReminderDialog";

type Unread = Item & {update: NonNullable<Item["update"]>};
type Group = {key: string; items: Unread[]; newest: number};

function active(c: Item): c is Task {
  return !c.closed && !!c.prompt && !c.prompt.until && !c.observation.since;
}

function priority(a: Unread, b: Unread) {
  if (active(a) && active(b)) return taskOrder(a, b);
  return Number(active(b)) - Number(active(a)) || b.update.seq - a.update.seq;
}

function visible(c?: Item) {
  return !!c && (c.alert || c.assignee === "demo");
}

export function unreadCase(c: Item): c is Unread {
  return !!c.update && visible(c);
}

export function groupUnread(b: Board) {
  const rows = Object.values(b.cases).filter(unreadCase);
  const groups = new Map<string, Group>();
  let newest = 0;
  for (const c of rows) {
    const owner = b.unified && c.signal?.owner;
    const key = owner && visible(b.cases[owner]) ? owner : c.id;
    const group = groups.get(key) ?? {key, items: [] as Unread[], newest: 0};
    group.items.push(c);
    group.newest = Math.max(group.newest, c.update.seq);
    newest = Math.max(newest, group.newest);
    groups.set(key, group);
  }
  const sorted = Array.from(groups.values());
  for (const group of sorted) group.items.sort(priority);
  sorted.sort((a, b) => active(a.items[0]) || active(b.items[0])
    ? priority(a.items[0], b.items[0]) : b.newest - a.newest);

  const needs = rows.filter(active);
  const review = needs.filter(c => c.prompt?.kind === "review").length;
  const recovered = rows.filter(c => c.alert && c.closed).length;
  const due = rows.filter(c => c.update.reminder_due_at).length;
  const counts = [
    "未讀 " + rows.length + " 筆",
    groups.size < rows.length && groups.size + " 組",
    needs.length > review && needs.length + " 件待處理",
    review > 0 && (review < needs.length ? "其中 " : "") + review + " 件待覆核",
    recovered > 0 && recovered + " 件告警解除",
    sourceGap(b) && "來源不完整",
  ].filter(Boolean).join(" · ");
  return {groups: sorted, newest, total: rows.length, counts, due};
}
export type Brief = ReturnType<typeof groupUnread>;
export type BriefVisit = {id: string; owner: string; seq: number; dueOnly: boolean; limit: number};

type ReadSource = {source: "group"; owner: string; seq: number} |
  {source: "digest"; number: number; seq: number};

// Keep the version on the rendered action. The host rechecks it before writing.
export function ReadOne({act, id, shown, className, disabled}: {
  act: Action; id: string; shown: ReadSource; className: string; disabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const label = "只將 " + id + " 標為已讀";
  async function mark() {
    if (pending || disabled) return;
    setPending(true);
    try {
      await act("ack_case", id, JSON.stringify(shown));
    } finally {
      setPending(false);
    }
  }
  return <button type="button" className={className} data-case={id} key={shown.seq}
    aria-label={label} title={label} disabled={disabled || pending} onClick={() => void mark()}>
    <Check size={13} aria-hidden="true"/>標為已讀
  </button>;
}

export function ViewedChange({visit, brief, act, back}: {
  visit: BriefVisit; brief: Brief; act: Action; back: () => void;
}) {
  const {id, owner, seq} = visit;
  const group = brief.groups.find(g => g.items.some(c => c.id === id));
  const same = group?.key === owner && group.items.some(c => c.id === id && c.update.seq === seq);
  return <span className="viewedChange">
    {same ? <ReadOne className="ackViewedCase" id={id} act={act} shown={{source: "group", owner, seq}}/>
      : <small role="status">{group ? "已有新異動，請重新確認" : "已讀"}</small>}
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

export function ReturnHint({brief, open, dismiss}: {
  brief: Brief; open: () => void; dismiss: () => void;
}) {
  return <div className="returnHint">
    <button onClick={open}>
      <span role="status">{brief.counts}{brief.due > 0 && " · 稍後提醒到期 " + brief.due + " 件"}</span>
      <b>查看異動</b><ChevronRight size={14}/>
    </button>
    <button aria-label="收起提示，保留未讀" onClick={dismiss}><X size={15}/></button>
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

export function ChangePanel({brief, act, select, history, close, restore}: {
  brief: Brief; act: Action; select: (visit: BriefVisit) => void; history: () => void; close: () => void;
  restore?: BriefVisit;
}) {
  const panel = useRef<HTMLElement>(null);
  const [limit, setLimit] = useState(() => {
    if (!restore) return 6;
    const index = brief.groups.findIndex(g => g.key === restore.owner || g.items.some(c => c.id === restore.id));
    return Math.max(restore.limit, index + 1);
  });
  const [pending, setPending] = useState(false);
  const [dueOnly, setDueOnly] = useState(restore?.dueOnly ?? false);
  const filtered = dueOnly && brief.due > 0;
  // A group can only be acknowledged when every member is shown.
  const groups = filtered ? brief.groups.filter(g => g.items.some(c => c.update.reminder_due_at)) : brief.groups;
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
        onClick={() => {setLimit(6); setDueOnly(!filtered);}}>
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
                onClick={() => select({id: c.id, owner: group.key, seq: c.update.seq, limit, dueOnly: filtered})}>
                <span className="briefTitle"><b>{c.id}</b> {c.title}
                  {!multiple && group.key !== c.id && <small>關聯 {group.key}</small>}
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
      <button className="moreGroups" onClick={() => setLimit(limit+6)}>再看 {Math.min(6,groups.length-limit)} 組</button>}
  </section>;
}

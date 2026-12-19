import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import {ArrowDown, CalendarClock, X} from "lucide-react";
import type {Action, Board} from "./main";
import type {ScheduleRow} from "./schedule";
import {Deadline, ReminderDialog} from "./ReminderDialog";
import {followupTime, sameReminder, type FollowupTime} from "./reminderTime";
import {StopFollow} from "./FollowControl";
import {sourceGap, type Prompt} from "./NextAction";
import "./schedule.css";

const filters = {all: "全部", human: "我來處理", assistant: "助手執行"};
const followStates = {
  waiting: "尚未比對", busy: "調查中，略過本輪", unavailable: "資料不完整，無法比對",
  same: "來源未變", recheck: "已排入重查",
};

export type ScheduleVisit = Pick<ScheduleRow, "id" | "kind"> & {filter: keyof typeof filters};

// One ticket may have a human reminder and a scheduled check at the same time.
export function scheduleAnchor(scope: HTMLElement, visit: ScheduleVisit) {
  const targets = Array.from(scope.querySelectorAll<HTMLButtonElement>(".scheduleJump"));
  return targets.find(el => el.dataset.case === visit.id && el.dataset.kind === visit.kind)
    ?? targets.find(el => el.dataset.case === visit.id && visit.kind === "compare" && el.dataset.kind === "end")
    ?? scope.querySelector<HTMLButtonElement>('.scheduleFilter[aria-pressed="true"], .openSchedule')
    ?? scope.querySelector<HTMLElement>(".scheduleTitle");
}

function actionName(row: ScheduleRow, now: number) {
  const due = row.at <= now;
  switch (row.kind) {
    case "reminder": return due ? "稍後提醒到期" : "稍後提醒";
    case "follow_up": return due ? "待跟進外部回覆" : "跟進外部回覆";
    case "compare": return due ? "等待助手比對" : "比對來源";
    case "end": return "追蹤截止";
  }
}

type Target = {id: string; shown: Prompt | FollowupTime};
type Outcome = Target & {action: "rescheduled" | "resumed" | "failed"};

function ScheduleResult({result, b, now}: {result: Outcome; b: Board; now: number}) {
  const {id, shown, action} = result;
  const c = b.cases[id];
  if (action === "failed") return <>未能調整時間，請先確認最新待辦。</>;
  if ("expected" in shown) {
    const live = followupTime(c, now);
    if (!live || live.revision !== shown.revision + 1 || live.expected.at !== shown.expected.at) return null;
    return live.expected.next
      ? <>{id} 下次跟進 · <Deadline at={live.expected.next}/></>
      : <>{id} 已提前至現在跟進</>;
  }
  if (!c?.prompt || !sameReminder(c, c.prompt, now)) return null;
  if (action === "rescheduled" && c.prompt.until) return <>{id} 已改期 · <Deadline at={c.prompt.until}/></>;
  return action === "resumed" && !c.prompt.until ? <>{id} 已回到待處理</> : null;
}

export function ScheduleList({b, rows, now, visit, act, panel, pinCard}: {
  b: Board;
  rows: ScheduleRow[];
  now: number;
  visit: (origin: ScheduleVisit) => void;
  act: Action;
  panel?: {close: () => void; restore?: ScheduleVisit};
  pinCard?: (pin: boolean) => void;
}) {
  const restore = panel?.restore;
  const region = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState<ScheduleVisit["filter"]>(restore?.filter ?? "all");
  // A poll may reorder the list or remove this row while the dialog is open.
  const [editing, setEditing] = useState<Target>();
  const [resuming, setResuming] = useState("");
  const [result, setResult] = useState<Outcome>();
  const refocus = useRef<Target | undefined>(undefined);
  const human = rows.filter(row => row.role === "human").length;
  const counts = {all: rows.length, human, assistant: rows.length - human};
  const visible = filter === "all" ? rows : rows.filter(row => row.role === filter);
  const cases = new Set(rows.map(row => row.id)).size;
  useLayoutEffect(() => {
    if (!restore || !region.current) return;
    const button = scheduleAnchor(region.current, restore);
    button?.focus({preventScroll: true});
    button?.scrollIntoView({block: "nearest"});
  }, [restore]);
  useLayoutEffect(() => {
    if (!editing || !pinCard) return;
    pinCard(true);
    return () => pinCard(false);
  }, [editing, pinCard]);
  useLayoutEffect(() => {
    if (!refocus.current || !region.current) return;
    const root = region.current;
    const {id, shown} = refocus.current;
    const selector = "expected" in shown ? ".scheduleRetimer" : ".scheduleEdit";
    const target = Array.from(root.querySelectorAll<HTMLButtonElement>(selector))
      .find(el => el.dataset.case === id)
      ?? root.querySelector<HTMLButtonElement>('.scheduleFilter[aria-pressed="true"]');
    refocus.current = undefined;
    target?.focus({preventScroll: true});
    target?.scrollIntoView({block: "nearest"});
  }, [editing, resuming]);
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(undefined), 7000);
    return () => window.clearTimeout(timer);
  }, [result]);

  async function resume(id: string, shown: Target["shown"]) {
    if (resuming || editing) return;
    setResuming(id);
    setResult(undefined);
    const ok = "expected" in shown
      ? await act("track_reply", id, JSON.stringify({...shown, action: "now"}))
      : await act("resume_prompt", id, JSON.stringify(shown));
    // Keep the operator's place if they moved on while the host was writing.
    if (document.activeElement === document.body || region.current?.contains(document.activeElement) &&
        document.activeElement?.matches(".scheduleResume, .scheduleEarly")) refocus.current = {id, shown};
    setResuming("");
    setResult({id, shown, action: ok ? "resumed" : "failed"});
  }

  return <section ref={region} className={panel ? "scheduleView workPanel schedulePanel" : "scheduleView scheduleCard"}
    aria-label="目前值班排程">
    <div className="scheduleHeader">
      <div className="scheduleTitle" tabIndex={-1}>
        <CalendarClock size={16} aria-hidden="true"/>
        <strong>{panel ? "值班排程" : "即時排程"}</strong>
        <span>{cases} 案 · {rows.length} 項排程</span>
        {panel && <button type="button" onClick={panel.close} aria-label="收起值班排程"><X size={15}/></button>}
      </div>
      <div className="scheduleFilters" role="group" aria-label="依處理人篩選排程">
        {(["all", "human", "assistant"] as const).map(key =>
          <button type="button" key={key} className="scheduleFilter" data-role={key}
            aria-pressed={key === filter} onClick={() => setFilter(key)}>{filters[key]} {counts[key]}</button>)}
      </div>
      <div className="scheduleResult" role="status">
        {result && <ScheduleResult result={result} b={b} now={now}/>}
      </div>
    </div>
    {sourceGap(b) && <div className="scheduleGap">來源不完整，僅列出本機排程。助手可能無法完成比對。</div>}
    <div className="scheduleEntries">
      {!visible.length && <div className="scheduleEmpty" role="status">
        {rows.length ? "目前沒有符合篩選的排程。" : "目前沒有排程。設定稍後提醒、回覆跟進或定時追蹤後就會顯示在這裡。"}
      </div>}
      {visible.map(row => {
        const {id, kind, at, role} = row;
        const tracking = role === "assistant" ? b.model.follows[id] : undefined;
        const item = b.cases[id];
        const reply = kind === "follow_up";
        const shown = reply ? followupTime(item, now)
          : kind === "reminder" && item.prompt && sameReminder(item, item.prompt, now) ? item.prompt : undefined;
        const editLabel = reply ? "重新計時" : "改期";
        const resumeLabel = reply ? "提前跟進" : "現在處理";
        return <div className="scheduleEntry" key={kind + ":" + id}>
          <button type="button" className="scheduleJump" data-case={id} data-kind={kind} data-role={role}
            onClick={() => visit({id, kind, filter})} title={"前往 " + id + " · " + b.cases[id].title}>
            <span className="scheduleWhen">
              <strong>{at ? <Deadline at={at} compact/> : "現在"}</strong>
              <span>{role === "human" ? "我" : "助手"}</span>
            </span>
            <span className="scheduleDetails">
              <span><b>{id}</b> · {actionName(row, now)}</span>
              <span className="scheduleSubject">{b.cases[id].title}</span>
              {tracking && <span className="scheduleInfo">
                {kind === "end" ? "不再安排比對" :
                  <>每 {tracking.interval / 60} 分鐘 · 截止 <Deadline at={tracking.until} compact/></>}
              </span>}
              {tracking && tracking.checked > 0 && <span className="scheduleInfo" data-check={tracking.last}>
                上次 <Deadline at={tracking.checked} compact/> · {followStates[tracking.last]}
                {tracking.unchanged > 0 && " · 累計略過 " + tracking.unchanged + " 次相同結果"}
              </span>}
            </span>
            <ArrowDown size={14} aria-hidden="true"/>
          </button>
          {shown && <div className="scheduleActions" key={JSON.stringify(shown)}>
            <button type="button" className={reply ? "scheduleRetimer" : "scheduleEdit"}
              data-case={id} aria-label={editLabel + " " + id}
              disabled={!!resuming} onClick={e => {
                e.currentTarget.focus({preventScroll: true});
                setResult(undefined);
                setEditing({id, shown});
              }}>{editLabel}</button>
            {at > 0 && <button type="button" className={reply ? "scheduleEarly" : "scheduleResume"}
              data-case={id} aria-label={resumeLabel + " " + id} disabled={!!resuming}
              title={reply ? "改為現在跟進，保留回覆紀錄，不會送出留言" : "取消這次提醒並回到待辦，不會啟動查證"}
              onClick={() => void resume(id, shown)}>{resuming === id ? "處理中…" : resumeLabel}</button>}
          </div>}
          {tracking && panel && <StopFollow key={tracking.serial} id={id} schedule={tracking}
            act={act} done={panel.close}/>}
        </div>;
      })}
    </div>
    {editing && <ReminderDialog id={editing.id} shown={editing.shown}
      item={b.model.enabled ? b.cases[editing.id] : undefined} act={act} finish={ok => {
        refocus.current = editing;
        if (ok) setResult({...editing, action: "rescheduled"});
        setEditing(undefined);
      }}/>}
  </section>;
}

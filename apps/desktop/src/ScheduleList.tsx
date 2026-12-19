import React, {useLayoutEffect, useRef, useState} from "react";
import {ArrowDown, CalendarClock, X} from "lucide-react";
import type {Action, Board} from "./main";
import type {ScheduleRow} from "./schedule";
import {Deadline} from "./ReminderDialog";
import {StopFollow} from "./FollowControl";
import {sourceGap} from "./NextAction";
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
    case "follow_up": return due ? "回覆跟進到期" : "跟進外部回覆";
    case "compare": return due ? "等待助手比對" : "比對來源";
    case "end": return "追蹤截止";
  }
}

export function ScheduleList({b, rows, now, visit, panel}: {
  b: Board;
  rows: ScheduleRow[];
  now: number;
  visit: (origin: ScheduleVisit) => void;
  panel?: {act: Action; close: () => void; restore?: ScheduleVisit};
}) {
  const restore = panel?.restore;
  const region = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState<ScheduleVisit["filter"]>(restore?.filter ?? "all");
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
    </div>
    {sourceGap(b) && <div className="scheduleGap">來源不完整，僅列出本機排程。助手可能無法完成比對。</div>}
    <div className="scheduleEntries">
      {!visible.length && <div className="scheduleEmpty" role="status">
        {rows.length ? "目前沒有符合篩選的排程。" : "目前沒有排程。設定稍後提醒、回覆跟進或定時追蹤後就會顯示在這裡。"}
      </div>}
      {visible.map(row => {
        const {id, kind, at, role} = row;
        const tracking = role === "assistant" ? b.model.follows[id] : undefined;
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
          {tracking && panel && <StopFollow key={tracking.serial} id={id} schedule={tracking}
            act={panel.act} done={panel.close}/>}
        </div>;
      })}
    </div>
  </section>;
}

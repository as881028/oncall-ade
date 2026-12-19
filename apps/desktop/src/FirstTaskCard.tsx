import React from "react";
import { ChevronRight } from "lucide-react";
import type { Item } from "./main";
import type { taskPriority } from "./workOverview";
import type { ScheduleRow } from "./schedule";
import { Deadline } from "./ReminderDialog";
import "./firstTask.css";

type Priority = ReturnType<typeof taskPriority>;

// A background refresh must not repurpose a pressed button for another task.
function pickKey({item, label}: NonNullable<Priority["pick"]>) {
  const {revision, updated, severity} = item.prompt;
  return JSON.stringify([item.id, revision, updated, severity, item.update?.seq, label]);
}

export function FirstTaskActions({priority, current, back, advance, sources}: {
  priority: Priority;
  current: string;
  back: () => void;
  advance: (id: string) => void;
  sources: () => void;
}) {
  const {pick, gap} = priority;
  // Reuse the live recommendation. A review that still needs a reply stays first.
  const next = pick && pick.item.id !== current ? pick : undefined;
  return <div className="firstTaskActions taskNavigation" role="group" aria-label="接續優先建議">
    <button type="button" className="backToFirstTask backToList" onClick={back}>回到優先建議</button>
    {gap && <button type="button" className="taskGap" onClick={sources}>來源待確認</button>}
    {next
      ? <button type="button" className="nextFirstTask nextTask" key={pickKey(next)}
          data-next-id={next.item.id} onClick={() => advance(next.item.id)}>
          <span>下一件 <b>{next.item.id}</b> · {next.label} · {gap ? "本機跟進到期" : next.reason}</span>
          <ChevronRight size={15} aria-hidden="true"/>
        </button>
      : !pick && !gap && <small>目前沒有需要你立即處理的案件</small>}
  </div>;
}

export function FirstTaskCard({priority, schedule, target, visit, sources}: {
  priority: Priority;
  schedule: ScheduleRow[];
  target: (item: Item) => string;
  visit: (id: string) => void;
  sources: () => void;
}) {
  const {items, pick, gap} = priority;
  const next = !pick && !gap && schedule.find(s => s.role === "human" && s.at > 0);
  const investigating = !pick && items.some(c => c.sessions.standard?.state === "running" || c.source_check === "running");
  return <section className="firstTask" tabIndex={-1} aria-label="目前優先建議">
    {gap && <button type="button" className="statusGap" onClick={sources}>
      來源資料不完整，{pick ? "僅列已到期的本機跟進。" : "請先確認來源。"}查看來源狀態
    </button>}
    {pick ? <>
      <button type="button" className="firstTaskJump" data-first-id={pick.item.id}
        key={pickKey(pick)}
        data-target-kind={target(pick.item)} onClick={() => visit(pick.item.id)}>
        <span><strong>{pick.item.id}</strong> {pick.item.title}</span>
        <b>{pick.label}</b>
        <ChevronRight size={16} aria-hidden="true"/>
      </button>
      <div className="firstTaskReason">{pick.reason} · {gap ? "依本機跟進時間" : "已比較已讀與未讀待辦"}</div>
    </> : !gap && <div className="firstTaskEmpty">
      {investigating ? "查證進行中，目前沒有需要你立即處理的案件。" : "目前沒有需要你立即處理的案件。"}
      {next && <small>下一次{next.kind === "follow_up" ? "跟進" : "提醒"} · {next.id} · <Deadline at={next.at}/></small>}
    </div>}
  </section>;
}

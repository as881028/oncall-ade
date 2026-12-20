import React from "react";
import { ChevronRight } from "lucide-react";
import type { Item } from "./main";
import { priorityContext, type taskPriority } from "./workOverview";
import { unreadCase } from "./workPriority";
import { taskTitle } from "./dailyReplies";
import { unreadChanges } from "./ChangeBrief";
import { useUnfinishedEdits } from "./Review";
import type { ScheduleRow } from "./schedule";
import { Deadline } from "./ReminderDialog";
import "./firstTask.css";

type Priority = ReturnType<typeof taskPriority>;
type EditKind = ReturnType<typeof priorityContext>["primaryEdit"];

// A background refresh must not repurpose a pressed button for another task.
function pickKey({item, label}: {item: Priority["tasks"][number]; label: string}, edit?: EditKind) {
  const {kind, revision, updated, severity, until} = item.prompt;
  return JSON.stringify([item.id, item.opened, kind, revision, updated, severity, until, item.update?.seq, label, edit]);
}

export function priorityAnchor(source: HTMLElement, id: string, related: boolean) {
  const selector = related ? "[data-priority-id]" : ".firstTaskJump";
  return Array.from(source.querySelectorAll<HTMLButtonElement>(selector))
    .find(button => button.dataset.priorityId === id)
    ?? source.querySelector<HTMLElement>(".firstTask, .askFirstAgain");
}

function TaskTitle({item, edit, unread, gap}: {item: Item; edit: EditKind; unread: boolean; gap: boolean}) {
  return <span className="priorityTitle">
    <strong>{item.id}</strong>{" "}
    {unread && unreadCase(item) && <small className="priorityUnread">未讀 · {unreadChanges(item)}</small>}
    {taskTitle(item, gap)}
    {edit && <small className="priorityEdit">{edit === "review" ? "筆記未完成" : "草稿已改寫"}</small>}
  </span>;
}

export function FirstTaskActions({priority, current, back, advance, sources, children}: {
  priority: Priority;
  current: string;
  children: React.ReactNode;
  back: () => void;
  advance: (id: string) => void;
  sources: () => void;
}) {
  const {pick, gap} = priority;
  // Reuse the live recommendation. A review that still needs a reply stays first.
  const next = pick && pick.item.id !== current ? pick : undefined;
  return <div className="firstTaskActions taskNavigation" role="group" aria-label="接續優先建議">
    {children}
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
  visit: (id: string, related: boolean) => void;
  sources: () => void;
}) {
  const {items, pick, gap, unread} = priority;
  const {primaryEdit, related} = priorityContext(priority, useUnfinishedEdits());
  const next = !pick && !gap && schedule.find(s => s.role === "human" && s.at > 0);
  const investigating = !pick && items.some(c => c.sessions.standard?.state === "running" || c.source_check === "running");
  return <section className="firstTask" tabIndex={-1} aria-label="目前優先建議">
    {gap && <button type="button" className="statusGap" onClick={sources}>
      來源資料不完整，{pick ? "僅列已到期的本機跟進。" : "請先確認來源。"}查看來源狀態
    </button>}
    {pick ? <>
      <button type="button" className="firstTaskJump" data-first-id={pick.item.id}
        key={pickKey(pick, primaryEdit)} data-priority-id={pick.item.id}
        data-unread={unread.has(pick.item.id) || undefined} data-edit-kind={primaryEdit}
        data-target-kind={target(pick.item)} onClick={() => visit(pick.item.id, false)}>
        <TaskTitle item={pick.item} edit={primaryEdit} unread={unread.has(pick.item.id)} gap={gap}/>
        <b>{pick.label}</b>
        <ChevronRight size={16} aria-hidden="true"/>
      </button>
      <div className="firstTaskReason">{pick.reason} · {gap ? "依本機跟進時間" : "已比較已讀與未讀待辦"}</div>
    </> : !gap && <div className="firstTaskEmpty">
      {investigating ? "查證進行中，目前沒有需要你立即處理的案件。" : "目前沒有需要你立即處理的案件。"}
      {next && !related.some(row => row.item.id === next.id) &&
        <small>下一次{next.kind === "follow_up" ? "跟進" : "提醒"} · {next.id} · <Deadline at={next.at}/></small>}
    </div>}
    {related.length > 0 && <div className="priorityContext">
      <div className="priorityHeading">{gap ? "其他到期跟進" : "其他未讀待辦與未完成編輯"} · {related.length} 件</div>
      <div className="priorityOthers">
        {related.map(row => <button type="button" className="priorityRelated" key={pickKey(row, row.edit)}
          data-priority-id={row.item.id} data-target-kind={target(row.item)}
          data-unread={row.unread || undefined} data-edit-kind={row.edit}
          onClick={() => visit(row.item.id, true)}>
          <TaskTitle item={row.item} edit={row.edit} unread={row.unread} gap={gap}/>
          <span className="priorityAction">{row.label}
            {row.item.prompt.until > 0 && <small>稍後提醒 · <Deadline at={row.item.prompt.until}/></small>}
          </span>
          <ChevronRight size={14} aria-hidden="true"/>
        </button>)}
      </div>
    </div>}
  </section>;
}

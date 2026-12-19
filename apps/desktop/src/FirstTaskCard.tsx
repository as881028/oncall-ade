import React from "react";
import { ChevronRight } from "lucide-react";
import type { Item } from "./main";
import type { taskPriority } from "./workOverview";
import type { ScheduleRow } from "./schedule";
import { Deadline } from "./ReminderDialog";
import "./firstTask.css";

export function FirstTaskCard({priority, schedule, target, visit, sources}: {
  priority: ReturnType<typeof taskPriority>;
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
        key={JSON.stringify([pick.item.id, pick.item.prompt.revision, pick.item.update?.seq, pick.label])}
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

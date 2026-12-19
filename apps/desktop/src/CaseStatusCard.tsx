import React from "react";
import {ChevronRight} from "lucide-react";
import type {Board, Item} from "./main";
import type {ScheduleRow} from "./schedule";
import {caseStatus} from "./caseStatus";
import {Deadline} from "./ReminderDialog";
import "./caseStatus.css";

const times = {follow_up:"跟進", reminder:"提醒", compare:"下次比對", end:"定時追蹤結束"};

export function CaseStatusCard({b, id, now, schedule, target, visit, sources}: {
  b: Board; id: string; now: number; schedule: ScheduleRow[];
  target: (c: Item) => string; visit: (id: string) => void; sources: () => void;
}) {
  const status = caseStatus(b, id, now);
  if (!status) return null;
  const {main, related, unavailable, gap} = status;
  return <section className="caseStatus" data-case={id} aria-label={id + " 目前案件狀態"}>
    {gap && <button type="button" className="statusGap" onClick={sources}>來源待確認，查看來源狀態</button>}
    {[main, ...related].map(row => {
      const timesDue = schedule.filter(s => s.id === row.id && s.at > 0);
      const progress = row.progress;
      return <button type="button" key={row.id} className="caseStatusJump" data-status-id={row.id}
        data-target-kind={target(b.cases[row.id])} onClick={() => visit(row.id)}>
        <span className="statusObject"><small>{row.role}</small><b>{row.id}</b>{row.title}</span>
        <span className="statusWork"><strong>{row.label}</strong>
          {progress && progress.label !== row.label && <span>{progress.label}
            {!!progress.at && <> · <Deadline at={progress.at}/></>}</span>}
          {timesDue.map(s => <span key={s.kind}>{times[s.kind]} · <Deadline at={s.at}/></span>)}
        </span>
        <ChevronRight size={15} aria-hidden="true"/>
      </button>;
    })}
    {unavailable && <div className="statusNote">目前無法核對原關聯，請查看本案。</div>}
  </section>;
}

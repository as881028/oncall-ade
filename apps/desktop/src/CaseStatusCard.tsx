import React from "react";
import {ChevronRight} from "lucide-react";
import type {Board, Item} from "./main";
import type {ScheduleRow} from "./schedule";
import {caseStatus, type Investigation} from "./caseStatus";
import {Deadline} from "./ReminderDialog";
import "./caseStatus.css";

const times = {follow_up:"跟進", reminder:"提醒", compare:"下次比對", end:"定時追蹤結束"};

export function InvestigationList({rows, gap, visit, sources}: {
  rows: Investigation[]; gap: boolean; visit: (id: string) => void; sources: () => void;
}) {
  const shared = rows.reduce((count, row) => count + row.shared.length, 0);
  const executing = rows.filter(row => row.executing).length;
  return <section className="investigations" aria-label="目前案件調查" tabIndex={-1}>
    {gap && <button type="button" className="statusGap" onClick={sources}>來源待確認，查看來源狀態</button>}
    <div role="status">{rows.length
      ? [executing && `執行中 ${executing} 件`, rows.length > executing && `等待執行 ${rows.length - executing} 件`,
          shared && `另有 ${shared} 筆共用調查`].filter(Boolean).join(" · ")
      : "目前沒有進行中的案件調查"}</div>
    {rows.map(group =>
      <div className="caseStatus investigationGroup" key={group.id} data-owner={group.id}>
        {[group, ...group.shared].map(row =>
          <button key={row.id} type="button" className="caseStatusJump investigationJump"
            data-investigation-id={row.id} onClick={() => visit(row.id)}>
            <span className="statusObject"><small>{row.alert ? "告警" : "工單"}</small><b>{row.id}</b>{row.title}</span>
            <span className="statusWork">{row === group
              ? <><strong>{group.executing ? "執行中" : "等待執行"}</strong>
                  {group.started > 0 && <span><Deadline at={group.started}/> 排入</span>}</>
              : <span>共用 {group.id} 的調查</span>}</span>
            <ChevronRight size={15} aria-hidden="true"/>
          </button>)}
      </div>)}
    <small>不含對話追問、等待回覆或尚未到期的排程。</small>
  </section>;
}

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

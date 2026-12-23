import React from "react";
import {ChevronRight} from "lucide-react";
import type {Board, Item} from "./main";
import type {ScheduleRow} from "./schedule";
import {caseStatus, type Investigation} from "./caseStatus";
import {resultSummary, type InvestigationResult, type ResultTasks, type nextResultTask} from "./investigationResults";
import {Deadline} from "./ReminderDialog";
import {ReplyCommentButton} from "./ReplyComment";
import "./caseStatus.css";

const times = {follow_up:"跟進", reminder:"提醒", compare:"下次比對", end:"定時追蹤結束"};

export function ResultShortcut({queue, sending, open}: {
  queue: ResultTasks; sending: boolean; open: () => void;
}) {
  const summary = resultSummary(queue);
  if (!summary) return null;
  return <button type="button" className="investigationResultsButton" disabled={sending}
    data-state={summary.state} title={summary.title} onClick={open}
    aria-label={`本視窗${summary.total}，${summary.work}`}>
    <span className="resultTotal">{summary.total}</span>
    <span className="resultWork">{summary.work}</span>
  </button>;
}

// Only an explicit shortcut click moves focus. A later poll can update
// the counts without interrupting an edit or an investigation in progress.
export function focusResults(list: HTMLElement) {
  const target = list.querySelector<HTMLElement>(".statusGap, .firstResultTask") ??
    list.querySelector<HTMLElement>(".investigationResults") ?? list;
  target.focus({preventScroll:true});
  target.scrollIntoView({block:target.tagName === "BUTTON" ? "center" : "start"});
}

export function ResultActions({next, gap, back, advance, sources}: {
  next: ReturnType<typeof nextResultTask>; gap: boolean; back: () => void;
  advance: (id: string, owner: string) => void; sources: () => void;
}) {
  return <div className="taskNavigation resultActions" role="group" aria-label="接續本批調查">
    <button type="button" className="returnInvestigation backToList" onClick={back}>回到調查清單</button>
    {gap ? <button type="button" className="taskGap" onClick={sources}>來源待確認</button>
      : next ? <button type="button" className="nextResultTask nextTask" data-next-id={next.item.id}
          key={JSON.stringify([next.item.id, next.round.generation, next.label])}
          onClick={() => advance(next.item.id, next.round.owner)}>
          <span>本批下一件 <b>{next.item.id}</b> · {next.label}</span>
          <ChevronRight size={15} aria-hidden="true"/>
        </button>
      : <small>本輪暫無下一件待辦</small>}
  </div>;
}

export function InvestigationList({rows, results, queue, gap, visit, sources, clear}: {
  rows: Investigation[]; results: InvestigationResult[]; queue: ResultTasks; gap: boolean;
  visit: (id: string, owner: string) => void; sources: () => void; clear: () => void;
}) {
  const shared = rows.reduce((count, row) => count + row.shared.length, 0);
  const executing = rows.filter(row => row.executing).length;
  const waiting = rows.filter(row => row.waiting).length;
  const queued = rows.length-executing-waiting;
  return <section className="investigations" aria-label="目前案件調查" tabIndex={-1}>
    {gap && <button type="button" className="statusGap" onClick={sources}>來源待確認，查看來源狀態</button>}
    <div role="status">{rows.length
      ? [executing && `執行中 ${executing} 件`, queued && `等待執行 ${queued} 件`, waiting && `等待人工補充 ${waiting} 件`,
          shared && `另有 ${shared} 筆共用調查`].filter(Boolean).join(" · ")
      : "目前沒有進行中的案件調查"}</div>
    {rows.map(group =>
      <div className="caseStatus investigationGroup" key={group.id} data-owner={group.id}>
        {[group, ...group.shared].map(row =>
          <button key={row.id} type="button" className="caseStatusJump investigationJump"
            data-investigation-id={row.id} onClick={() => visit(row.id,group.id)}>
            <span className="statusObject"><small>{row.alert ? "告警" : "工單"}</small><b>{row.id}</b>{row.title}</span>
            <span className="statusWork">{row === group
              ? <><strong>{group.waiting ? "等待人工補充" : group.resuming ? "等待接續" : group.executing ? "執行中" : "等待執行"}</strong>
                  {group.started > 0 && <span><Deadline at={group.started}/> 排入</span>}</>
              : <span>共用 {group.id} 的調查</span>}</span>
            <ChevronRight size={15} aria-hidden="true"/>
          </button>)}
      </div>)}
    {results.length > 0 && <section className="investigationResults" tabIndex={-1} aria-label="本視窗的調查結果">
      <div className="resultHeading">
        <strong>調查結果 · {results.length} 份</strong>
        <button type="button" className="clearResults" title="只清除這些結果捷徑，保留原案紀錄"
          onClick={e => {e.currentTarget.closest<HTMLElement>(".investigations")?.focus(); clear();}}>
          清除結果捷徑
        </button>
      </div>
      {!gap && <div className="resultTasks">
        {queue.tasks.length ? <>
          <span>本批可處理 {queue.tasks.length} 件{queue.reason && " · 首件" + queue.reason}</span>
          <div>{queue.tasks.map(({item, label, round}, index) =>
            <button type="button" className={index === 0 ? "firstResultTask" : undefined}
              key={JSON.stringify([item.id, round.generation])} data-next-id={item.id}
              onClick={() => visit(item.id, round.owner)}>
              {index === 0 ? "先看" : index + 1 + "."} <b>{item.id}</b> · {label}
            </button>)}</div>
        </> : <span>本批目前沒有需要你處理的待辦</span>}
      </div>}
      {results.map(group => <div className="caseStatus resultGroup" key={group.id} data-owner={group.id}
        data-requested={group.requested || undefined}>
        {group.rows.map(row => <button type="button" key={row.id} className="caseStatusJump investigationResult"
          data-result-id={row.id} onClick={() => visit(row.id,group.id)}>
          <span className="statusObject"><small>{row.id === group.id && group.requested && "你發起 · "}
            {row.alert ? "告警" : "工單"}</small><b>{row.id}</b>{row.title}</span>
          <span className="statusWork">
            <strong>{row.id === group.id ? group.outcome : "共用 " + group.id + " 的調查"}</strong>
            <span>{row.stage}</span>
          </span>
          <ChevronRight size={15} aria-hidden="true"/>
        </button>)}
      </div>)}
    </section>}
    {!results.length && !rows.length && <div className="noRecentResults">本視窗尚無調查結果。可用「找案」查看其他工單。</div>}
    <small>不含對話追問、等待回覆或尚未到期的排程。</small>
  </section>;
}

export function CaseStatusCard({b, id, now, schedule, target, visit, sources, visible}: {
  b: Board; id: string; now: number; schedule: ScheduleRow[]; visible:boolean;
  target: (c: Item) => string; visit: (id: string) => void; sources: () => void;
}) {
  const status = caseStatus(b, id, now);
  if (!status) return null;
  const {main, related, unavailable, gap, reply} = status;
  const ticket = b.cases[id];
  const active = visible && b.unified && ticket.signal?.origin === "Jira";
  const preview = active && reply?.state === "comment" && !!ticket.comment_epoch;
  const sourceHint = active && !preview && !gap && !ticket.unlisted;
  return <section className="caseStatus" data-case={id} aria-label={id + " 目前案件狀態"}>
    {gap && <button type="button" className="statusGap" onClick={sources}>來源待確認，查看來源狀態</button>}
    {[main, ...related].map(row => {
      const timesDue = schedule.filter(s => s.id === row.id && s.at > 0);
      const progress = row.progress;
      return <React.Fragment key={row.id}><button type="button" className="caseStatusJump" data-status-id={row.id}
        data-target-kind={target(b.cases[row.id])} onClick={() => visit(row.id)}>
        <span className="statusObject"><small>{row.role}</small><b>{row.id}</b>{row.title}
          {row === main && reply && <span className="replyProgress" data-reply-state={reply.state}>
            {reply.text}{reply.at && <> · <Deadline at={reply.at}/></>}
            {sourceHint && <>{reply.at ? " · " : ""}原文請到 Jira 查看。</>}
          </span>}
        </span>
        <span className="statusWork"><strong>{row.label}</strong>
          {progress && progress.label !== row.label && <span>{progress.label}
            {!!progress.at && <> · <Deadline at={progress.at}/></>}</span>}
          {timesDue.map(s => <span key={s.kind}>{times[s.kind]} · <Deadline at={s.at}/></span>)}
        </span>
        <ChevronRight size={15} aria-hidden="true"/>
      </button>
      {row === main && preview && <ReplyCommentButton item={ticket}/>}
      </React.Fragment>;
    })}
    {unavailable && <div className="statusNote">目前無法核對原關聯，請查看本案。</div>}
  </section>;
}

import React from "react";
import {ChevronRight, RefreshCw} from "lucide-react";
import {shiftCard, shiftLabels} from "./shiftStatus";
import type {Board, Item} from "./main";
import type {nextOverviewTask, overviewPage} from "./workOverview";
import {Deadline} from "./ReminderDialog";
import {taskTitle} from "./dailyReplies";
import {AssignmentStatus} from "./AssignmentStatus";
import "./overview.css";

export function OverviewActions({page, next, gap, back, advance, sources}: {
  page: number;
  next: ReturnType<typeof nextOverviewTask>;
  gap: boolean;
  back: () => void;
  advance: (id: string) => void;
  sources: () => void;
}) {
  return <div className="overviewActions taskNavigation" role="group" aria-label="原頁待辦">
    <button type="button" className="backToList" onClick={back}>回到原清單第 {page} 頁</button>
    {gap && <button type="button" className="overviewGap taskGap" onClick={sources}>來源待確認</button>}
    {next
      ? <button type="button" className="nextOverviewTask nextTask" key={next.key} data-next-id={next.id}
          onClick={() => advance(next.id)}>
          <span>下一件 <b>{next.id}</b> · {next.reopened && "有新異動 · "}{next.label}</span>
          <ChevronRight size={15} aria-hidden="true"/>
        </button>
      : !gap && <small>本頁暫無下一件待辦</small>}
  </div>;
}

export function OverviewCard({board, now, page, latest, sending, target, visit, refresh, sources}: {
  board: Board;
  now: number;
  page: NonNullable<ReturnType<typeof overviewPage>>;
  latest: boolean;
  sending: boolean;
  target: (c: Item) => string;
  visit: (id: string) => void;
  refresh: (query: string) => void;
  sources: () => void;
}) {
  const {original, rows, label, command, changed, total, summary, gap, assignments} = page;
  const simple = !board.config.advanced_ui && page.query === "open";
  return <section className="workOverview" data-query={page.query} data-legacy={!original || undefined} aria-label={label + "的目前狀態"}>
    <header>
      <span>{original ? "查詢時 · " + label + (page.showOriginalCount ? "共 " + original.total + " 件" : "") : "舊版清單 · " + label}
        {" · 第 " + (page.index + 1) + "/" + page.pages + " 頁"}</span>
      <button type="button" className="refreshOverview" disabled={sending} onClick={() => refresh(command)}
        title={"重新查詢「" + command + "」，從第一頁列出"}>
        <RefreshCw size={13} aria-hidden="true"/>重新列出
      </button>
    </header>
    {original?.restarted && <div>清單已變動，從第一頁重新列出。</div>}
    {assignments && <AssignmentStatus status={assignments}/>}
    {page.totalLabel && <div className="overviewNow">
      <b>{page.totalLabel}</b>{!simple && summary && <span>{summary}</span>}
    </div>}
    {gap || (assignments && !assignments.ready)
      ? <button className="overviewGap" type="button" onClick={sources}>來源不完整，查看來源狀態</button>
      : original?.gap && <div>查詢時來源不完整，現已恢復。</div>}
    {page.relist && rows.length > 0 && <div>件數已變動，本頁保留原順序。按「重新列出」查看最新清單。</div>}
    {rows.length > 0 && <>
      <div className="overviewHint">
        <span>{latest ? "可問「第 1 張查狀態」" + (rows[0].c.alert ? "" : "或「第 1 張可以轉回嗎？」")
          : "保留原順序，請點選單號查看現況"}</span>
        {!!changed && <strong>本頁 {changed} 件已更新</strong>}
      </div>
      <div className="topicLinks">
        {rows.map(({c, label, changed, owner, until, follow, registered, inactive}, index) =>
          <button type="button" key={c.id} data-topic={c.id} data-target-kind={target(c)}
            data-updated={changed || undefined} onClick={() => visit(c.id)}>
            <span className="overviewIndex">{index + 1}</span>
            <span className="overviewTicket">
              <b>{c.id}</b>{changed && <strong>已更新</strong>}
              <span>{taskTitle(c, gap)}</span>
              {registered && <small className="replyRegistration"><Deadline at={registered}/> 登記外部回覆</small>}
              {inactive && <small className="replyInactive">已移出回覆後待辦</small>}
              {owner && <small>關聯 {owner}</small>}
              {!c.closed && c.observation.reason && <small>停止觀察 · {c.observation.reason}</small>}
            </span>
            <span className="overviewAction">{simple ? shiftLabels[shiftCard(board,c,now).status] : label}
              {!!until && <small><Deadline at={until}/> {follow ? "跟進" : "提醒"}</small>}
            </span>
            <ChevronRight size={15} aria-hidden="true"/>
          </button>)}
      </div>
    </>}
    {!rows.length && !!total && <div>原頁沒有案件，請重新列出目前清單。</div>}
  </section>;
}

import React, { useState } from "react";
import type { Board } from "./main";
import { localMidnight, replyPage, replyStates, taskTitle, type ReplyDay, type ReplyFilter } from "./dailyReplies";
import { Deadline } from "./ReminderDialog";
import { workStage } from "./workOverview";
import { sourceGap } from "./workPriority";

export type ReplyLinks = {
  replies?: ReplyDay;
  now: number;
  visitReply: (id: string, button: HTMLButtonElement) => void;
};

const labels = {all: "全部", due: "待跟進", changed: "需再確認", waiting: "等待更新", closed: "已結案"};

export function DailyReplies({b, start, replies, now, visitReply}: ReplyLinks & {b: Board; start: number}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<ReplyFilter>("all");
  const [page, setPage] = useState(0);
  if (localMidnight(start) !== start)
    return <small>總結的起始時間與本機午夜不符，請重新開啟每日總結核對回覆。</small>;
  const result = open && replies ? replyPage(replies, filter, page) : undefined;
  const counts = replies?.counts;
  const gap = sourceGap(b, now);
  return <details className="dailyReplies" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>當日已登記外部回覆 · {counts?.all ?? 0} 張
      {!!counts?.due && <b>待跟進 {counts.due}</b>}
      {!!counts?.changed && <b>需再確認 {counts.changed}</b>}
    </summary>
    <small>{new Date(start * 1000).toLocaleDateString("zh-TW")} · 依本機最新登記即時更新，每張工單只列一次。送達情形請查 Jira。</small>
    {counts && result && <>
      {gap && <p>來源資料待確認，跟進時間沿用本機紀錄。</p>}
      <div className="dailyReplyFilters" role="group" aria-label="依回覆後的狀態篩選">
        {(["all", ...replyStates] as const).map(key =>
          <button type="button" key={key} data-filter={key} aria-pressed={key === filter}
            onClick={() => {setFilter(key); setPage(0);}}>{labels[key]} {counts[key]}</button>)}
      </div>
      {!result.rows.length && <p role="status">目前沒有「{labels[filter]}」的工單。</p>}
      {result.rows.map(({c, at, next, state}) =>
        <div key={c.id} className="dailyReply" data-reply-id={c.id} data-state={state}>
          <button type="button" onClick={e => visitReply(c.id, e.currentTarget)}>
            <strong>{c.id} · {labels[state]}{state === "changed" && " · " + workStage(b, c, now).label} →</strong>
            <span>{taskTitle(c, gap)}</span>
            <small>登記於 <Deadline at={at}/>
              {state === "waiting" && next != null && <> · <Deadline at={next}/> 跟進</>}
            </small>
          </button>
        </div>)}
      {result.pages > 1 && <div className="dailyReplyPages activityPages" role="group" aria-label="當日回覆翻頁">
        <button type="button" disabled={!result.index} onClick={() => setPage(result.index - 1)}>上一頁回覆</button>
        <small>第 {result.index + 1} / {result.pages} 頁</small>
        <button type="button" disabled={result.index + 1 >= result.pages}
          onClick={() => setPage(result.index + 1)}>下一頁回覆</button>
      </div>}
    </>}
  </details>;
}

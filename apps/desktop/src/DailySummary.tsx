import React, { useState } from "react";
import type { Board, Item } from "./main";
import { dailyPage, type Day } from "./dailyActivity";

export function DailySummary({b, day, text, time, jump}: {
  b: Board;
  day: Day;
  text: string;
  time: (at: number) => string;
  jump: (id: string, button: HTMLButtonElement) => void;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const data = open ? dailyPage(b, day, page) : undefined;
  const [totals, ...work] = text.split("\n");
  function link(c: Item, label: string) {
    return <button type="button" key={c.id} data-daily-target={c.id}
      onClick={e => jump(c.id, e.currentTarget)}>
      {c.id} · {label} →
    </button>;
  }
  return <>
    <p>{totals}</p>
    <details className="dailyActivity" onToggle={e => {
      if (e.currentTarget === e.target) setOpen(e.currentTarget.open);
    }}>
      <summary>查看當日查證與解除告警</summary>
      {data && <>
        <small>統計至 {time(day.at)}。僅列目前可見的案件，展開各輪可看當時的依據。</small>
        {!data.count && <p>目前沒有可查看的紀錄。</p>}
        {data.rows.map(({c, rounds, related, recovered}) =>
          <section className="dailyEntry" data-daily-id={c.id} key={c.id}>
            <header>
              {c.closed && !c.alert ? <strong>{c.id} · 目前已結案</strong>
                : link(c, c.closed ? "查看解除紀錄" : c.unlisted ? "待核對" : "查看現況")}
              {rounds.length > 0 && <b>{rounds.length} 輪</b>}
              {recovered && <b>告警解除 · {time(c.updated)}</b>}
              {c.closed && c.alert && !recovered && <small>目前已解除</small>}
            </header>
            <div>{c.title}</div>
            {recovered && !c.severity && <small>監控資料恢復，服務狀態仍需確認。</small>}
            {!!related.length && <div className="dailyRelated">
              <span>目前關聯工單</span>
              {related.map(ticket => link(ticket, ticket.unlisted ? "待核對" : "未結"))}
            </div>}
            {rounds.map(r =>
              <details key={r.session + "-" + r.index} className="dailyRound"
                data-session={r.session} data-index={r.index}>
                <summary>{time(r.time)} · {r.session === "personal" ? "個人查證" : "標準查證"}
                  {" · "}原紀錄 #{r.index + 1} · {r.evidence.length ? r.evidence.length + " 筆依據" : r.note}
                </summary>
                {!!r.evidence.length && r.note && <small>{r.note}</small>}
                {r.evidence.map((line, i) => <div key={i} className="proofRow">{line}</div>)}
              </details>)}
          </section>)}
        {data.pages > 1 && <div className="activityPages" role="group" aria-label="當日查證與解除告警翻頁">
          <button type="button" className="activityPrev" disabled={!data.index}
            onClick={() => setPage(data.index - 1)}>上一頁明細</button>
          <small>第 {data.index + 1} / {data.pages} 頁</small>
          <button type="button" className="activityNext" disabled={data.index + 1 >= data.pages}
            onClick={() => setPage(data.index + 1)}>下一頁明細</button>
        </div>}
      </>}
    </details>
    <p>{work.join("\n")}</p>
  </>;
}

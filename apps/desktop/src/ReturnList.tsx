import React, {useLayoutEffect, useRef} from "react";
import {ChevronRight} from "lucide-react";
import type {ReturnCases} from "./returnCases";
import {Deadline} from "./ReminderDialog";
import "./returnList.css";

export function returnAnchor(root: HTMLElement, id: string) {
  const rows = Array.from(root.querySelectorAll<HTMLButtonElement>(".returnJump"));
  return rows.find(row => row.dataset.case === id) ?? rows[0] ??
    root.querySelector<HTMLElement>(".returnHeading, .openReturns");
}

const groups = [
  ["ready", "可轉回", "核對草稿後由你轉回給報單人"],
  ["check", "確認是否已回覆", "Jira 已看到你的公開留言，請先核對，避免重貼"],
  ["later", "稍後提醒", "依你設定的時間提醒"],
] as const;

export function ReturnList({list, visit, panel}: {
  list: ReturnCases;
  visit: (id: string) => void;
  panel?: {restore?: string};
}) {
  const root = useRef<HTMLElement>(null);
  const restore = panel?.restore;
  useLayoutEffect(() => {
    if (!restore || !root.current) return;
    const target = returnAnchor(root.current, restore);
    target?.focus({preventScroll: true});
    target?.scrollIntoView({block: "nearest"});
  }, [restore]);
  const count = list.ready.length + list.check.length + list.later.length;
  return <section ref={root} className={"returnList " + (panel ? "returnPanel" : "returnCard")}
    aria-label="已覆核工單的轉回清單">
    <div className="returnHeading" role="status" tabIndex={-1}>
      {list.gap ? "來源不完整，暫停顯示轉回建議。"
        : !count ? "目前沒有待核對的轉回草稿。"
        : "目前有 " + count + " 件已覆核工單待核對"}
    </div>
    {groups.map(([kind, label, hint]) => list[kind].length > 0 &&
      <div key={kind} data-group={kind} className="returnSection">
        <div className="returnLabel">
          <strong>{label} {list[kind].length} 件</strong><span>{hint}</span>
        </div>
        {list[kind].map(row =>
          <button type="button" className="returnJump" data-case={row.id} data-kind={kind}
            key={JSON.stringify([row.id, row.revision, row.own, row.until])}
            onClick={() => visit(row.id)}>
            <b>{row.id}</b>
            <span>{row.title}</span>
            <small>{row.until ? <>{row.own ? "核對回覆" : "核對草稿"} · <Deadline at={row.until}/></>
              : <>覆核於 <Deadline at={row.at}/></>}</small>
            <ChevronRight size={14} aria-hidden="true"/>
          </button>)}
      </div>)}
  </section>;
}

import React from "react";
import {ChevronRight} from "lucide-react";
import type {Board, Item} from "./main";
import {Deadline} from "./ReminderDialog";
import {returnStatus} from "./returnStatus";
import {linkedAlerts} from "./reviewFacts";
import {sourceGap} from "./workPriority";

export function ReturnStatus({b, c, now, visit, sources}: {
  b: Board; c: Item; now: number; visit: (id: string) => void; sources: () => void;
}) {
  const status = returnStatus(b, c, now);
  if (!status) return null;
  const {state, label, reason, action, until} = status;
  const active = state === "blocked" ? linkedAlerts(b, c).filter(a => !a.closed) : [];
  return <section className="returnStatus" data-case={c.id} data-state={state} aria-label={c.id + " 目前轉回狀態"}>
    <div className="returnTicket">{c.id} · {c.title}</div>
    <div role="status">
      <strong>{label}</strong>
      {!!until && <span> · <Deadline at={until}/> {state === "waiting" ? "跟進" : "提醒"}</span>}
      <div>{reason}</div>
    </div>
    <div className="contextActions">
      <button type="button" className="returnStatusJump" data-return-id={c.id} onClick={() => visit(c.id)}>
        {action}<ChevronRight size={14} aria-hidden="true"/>
      </button>
      {active.map(a => <button type="button" key={a.id} data-return-id={a.id} onClick={() => visit(a.id)}>
        查看未解除告警 {a.id}
      </button>)}
      {!c.closed && sourceGap(b, now) && <button type="button" onClick={sources}>查看來源狀態</button>}
    </div>
  </section>;
}

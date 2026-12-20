import React, {useLayoutEffect, useRef, useState} from "react";
import {AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Clock3, Inbox, Sparkles} from "lucide-react";
import type {Board, Item} from "./main";
import {companyAssignments} from "./companyAssignments";
import {visibleCase} from "./laterUpdates";
import {sourceGap, taskOrder} from "./workPriority";
import {shiftCard, shiftLabels, type ShiftCard, type ShiftStatus} from "./shiftStatus";
import "./shiftHome.css";

const sections = [
  ["mine", Inbox, "目前沒有需要你處理的案件"],
  ["ai", Sparkles, "目前沒有進行中的調查"],
  ["waiting", Clock3, "目前沒有等待回覆的案件"],
  ["done", CheckCircle2, "還沒有已完成的案件"],
] as const;
type Entry = {c: Item; card: ShiftCard};

function order(a: Entry, b: Entry) {
  const x = a.c, y = b.c;
  if (a.card.urgent !== b.card.urgent) return a.card.urgent ? -1 : 1;
  if (a.card.status === "done") return y.updated - x.updated;
  if (a.card.status === "waiting") return (x.contact?.next ?? 0) - (y.contact?.next ?? 0);
  return taskOrder(x,y);
}

export function ShiftPreview({c, card, visit}: Entry & {visit: (id:string) => void}) {
  return <button type="button" className="shiftEntry" data-shift-id={c.id}
    data-urgent={card.urgent || undefined} onClick={() => visit(c.id)}>
    <span className="shiftTitle">
      {card.urgent && <AlertTriangle size={16} aria-label="嚴重告警"/>}
      <b>{c.id}</b><span title={c.title}>{c.title}</span>
    </span>
    <span className="shiftAction"><span>你要做</span><strong>{card.action}</strong></span>
    <span className="shiftSystem"><span>系統已做</span><span>{card.system}</span></span>
    <ChevronRight className="shiftInspect" size={17} aria-hidden="true"/>
  </button>;
}

// Display the live, authorized board, not a numbered query page or a model response.
// Opening a group must not change the meaning of a saved "第 N 張" draft.
export function ShiftHome({b, now, active, visit, sources}: {
  b: Board; now: number; active: boolean; visit: (id:string) => void; sources: () => void;
}) {
  const [expanded, setExpanded] = useState<Record<ShiftStatus, boolean>>({
    mine:true, ai:false, waiting:false, done:false,
  });
  const root = useRef<HTMLElement>(null);
  const last = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!active || !last.current || !root.current) return;
    const row = [...root.current.querySelectorAll<HTMLButtonElement>("[data-shift-id]")]
      .find(el => el.dataset.shiftId === last.current);
    last.current = undefined;
    row?.focus({preventScroll:true});
    row?.scrollIntoView({block:"nearest"});
  }, [active]);
  const assignments = companyAssignments(b,now);
  const warning = assignments && !assignments.ready ? assignments.title :
    sourceGap(b,now) ? "來源不完整，僅列已知案件" : undefined;
  const groups: Record<ShiftStatus, Entry[]> = {mine:[], ai:[], waiting:[], done:[]};
  for (const [id,c] of Object.entries(b.cases)) {
    if (!visibleCase(c) || c.id !== id) continue;
    const card = shiftCard(b,c,now);
    groups[card.status].push({c,card});
  }
  const urgent = groups.mine.filter(entry => entry.card.urgent).length;
  return <section ref={root} className="shiftHome scroll" aria-label="值班工作總覽" hidden={!active}>
    <div className="chatWidth">
      {warning && <button className="shiftWarning" type="button" onClick={sources}>
        <AlertTriangle size={16}/>{warning} · 查看來源
      </button>}
      {sections.map(([key, Icon, empty]) => {
        const items = groups[key], show = expanded[key];
        return <section key={key} className="shiftGroup" data-section={key}>
          <h2><button type="button" className="shiftHeading" data-shift-group={key}
            aria-expanded={show} aria-controls={"shift-" + key}
            onClick={() => setExpanded(old => ({...old, [key]:!old[key]}))}>
            <Icon size={17} aria-hidden="true"/>{shiftLabels[key]}
            <span className="shiftCount">{items.length}</span>
            {key === "mine" && !show && urgent > 0 && <span role="status">嚴重告警 {urgent}</span>}
            <ChevronDown className="shiftCaret" size={17} aria-hidden="true"/>
          </button></h2>
          <div id={"shift-" + key} hidden={!show}>
            {show && (items.length
              ? items.sort(order).map(({c,card}) => <ShiftPreview key={c.id} c={c} card={card}
                  visit={id => {last.current=id; visit(id);}}/>)
              : <p>{warning ? "暫無可顯示的資料" : empty}</p>)}
          </div>
        </section>;
      })}
    </div>
  </section>;
}

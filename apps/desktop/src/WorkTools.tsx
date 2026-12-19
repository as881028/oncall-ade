import React, { useEffect, useRef } from "react";
import { Activity, ChevronDown } from "lucide-react";
import { ChangePanel, type Brief, type BriefVisit } from "./ChangeBrief";
import { ScheduleList, type ScheduleVisit } from "./ScheduleList";
import type { ScheduleRow } from "./schedule";
import type { Action, Board } from "./main";

export type Panel = "more" | "schedule" | "changes" | "returns" | null;

export function WorkTools({ b, send, sources, watch, visible, brief, panel, setPanel, act, visit, restore,
  rows, now, openSchedule }: {
  b: Board;
  send: (text: string) => void;
  sources: () => void;
  watch: () => void;
  rows: ScheduleRow[];
  now: number;
  openSchedule: (origin: ScheduleVisit) => void;
  visible: boolean;
  brief: Brief;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  act: Action;
  visit: (origin: BriefVisit) => void;
  restore?: BriefVisit | ScheduleVisit | {returnId: string};
}) {
  const strip = useRef<HTMLDivElement>(null);
  const tracking = rows.filter(row => row.role === "assistant");
  const unavailable = tracking.filter(row => b.model.follows[row.id].last === "unavailable").length;

  useEffect(() => {
    if (!panel) return;
    if (!visible) {
      setPanel(null);
      return;
    }
    // The return list expands inside the task bar, outside this toolbar.
    if (panel === "returns") return;
    const outside = (e: Event) => {
      if (!strip.current?.contains(e.target as Node) && !strip.current?.querySelector("dialog[open]")) setPanel(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || strip.current?.querySelector("dialog[open]")) return;
      strip.current?.querySelector<HTMLButtonElement>("[aria-expanded=true]")?.focus();
      setPanel(null);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [panel, visible]);

  function command(text: string) {
    setPanel(null);
    send(text);
  }
  return (
    <div className="workStrip" ref={strip}>
      <button onClick={() => command("工作總覽")}>工作總覽</button>
      <button className="changesButton" aria-expanded={panel === "changes"}
        onClick={() => setPanel(panel === "changes" ? null : "changes")}>
        異動摘要 <b>{brief.total}</b>
      </button>
      {panel === "changes" && <ChangePanel brief={brief} act={act}
        restore={restore && "owner" in restore ? restore : undefined}
        select={origin => {setPanel(null); visit(origin);}}
        close={() => setPanel(null)} history={() => command("異動摘要")}/>}
      <button className={unavailable ? "scheduleToggle waiting" : "scheduleToggle"} data-tracking={tracking.length}
        title={unavailable ? "部分追蹤資料不完整，無法比對" : "查看值班排程，包含提醒、回覆跟進與定時追蹤"}
        aria-expanded={panel === "schedule"} onClick={() => setPanel(panel === "schedule" ? null : "schedule")}>
        排程 {rows.length}{unavailable > 0 && " · " + unavailable + " 件不全"} <ChevronDown size={14}/>
      </button>
      {panel === "schedule" && <ScheduleList b={b} rows={rows} now={now} act={act}
        visit={origin => {setPanel(null); openSchedule(origin);}}
        panel={{close: () => setPanel(null), restore: restore && "filter" in restore ? restore : undefined}}/>}
      <button className="moreTools" aria-expanded={panel === "more"}
        onClick={() => setPanel(panel === "more" ? null : "more")}>
        更多 <ChevronDown size={14}/>
      </button>
      {panel === "more" && (
        <section className="workPanel workCommands" aria-label="更多值班操作">
          <button className="askFirstTask" onClick={() => command("優先建議")}>先處理哪一件？</button>
          <button className="askUnfinished" onClick={() => command("未完成編輯")}>未完成編輯</button>
          {["進行中調查", "優先處理", "待覆核", "轉回清單", "回覆後待辦", "等待更新", "觀察中", "未結工單", "未結告警", "每日總結"].map(text =>
            <button key={text} onClick={() => command(text)}>{text}</button>
          )}
          <button className="sourceStatus" onClick={() => { setPanel(null); sources(); }}>
            <Activity size={15}/>{b.sample || b.jira_at ? "來源狀態" : "來源未連線"}
          </button>
          {b.kuma && <button onClick={() => { setPanel(null); watch(); }}>
            {b.unified ? "多來源" : "Uptime Kuma"} · {b.unknown ? "狀態未知" : "巡檢中"}
          </button>}
        </section>
      )}
    </div>
  );
}

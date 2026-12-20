import React, { useEffect, useRef } from "react";
import { Activity, ChevronDown } from "lucide-react";
import { ChangePanel, type Brief, type BriefVisit } from "./ChangeBrief";
import { ScheduleList, type ScheduleVisit } from "./ScheduleList";
import type { ScheduleRow } from "./schedule";
import type { Action, Board } from "./main";

export type Panel = "more" | "schedule" | "changes" | "returns" | null;

export function WorkTools({ b, send, sources, watch, visible, brief, panel, setPanel, act, visit, restore, home, changeHome,
  rows, now, openSchedule }: {
  b: Board;
  home: boolean;
  changeHome: (active: boolean) => void;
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
  const advanced = b.config.advanced_ui;
  const tracking = rows.filter(row => row.role === "assistant");
  const unavailable = tracking.filter(row => b.model.follows[row.id].last === "unavailable").length;
  // A shortcut can open a panel even when its usual trigger is hidden.
  const showChanges = advanced || brief.total > 0 || panel === "changes";
  const showSchedule = advanced || unavailable > 0 || panel === "schedule";
  const temporary = !advanced && ((panel === "changes" && !brief.total) || (panel === "schedule" && !unavailable));

  function closePanel() {
    // Return focus to the overview if closing also removes the trigger.
    strip.current?.querySelector<HTMLButtonElement>(temporary ? "button" : "[aria-expanded=true]")?.focus();
    setPanel(null);
  }

  useEffect(() => {
    if (!panel) return;
    if (!visible || (!advanced && panel === "more")) {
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
      closePanel();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [panel, visible, advanced, temporary]);

  function command(text: string) {
    setPanel(null);
    send(text);
  }
  return (
    <div className="workStrip" ref={strip}>
      {advanced
        ? <button title="列出待辦與目前進度" onClick={() => command("工作總覽")}>工作總覽</button>
        : <>
          <button type="button" className="shiftHomeButton" aria-pressed={home}
            onClick={() => {setPanel(null); changeHome(true);}}>工作總覽</button>
          <button type="button" className="shiftChatButton" aria-pressed={!home}
            onClick={() => {setPanel(null); changeHome(false);}}>對話紀錄</button>
        </>}
      {!advanced && <button className="dailyShortcut" title="查看今天的處理紀錄和未結工作"
        onClick={() => command("每日總結")}>每日總結</button>}
      {showChanges && <button className="changesButton" aria-expanded={panel === "changes"}
        onClick={() => panel === "changes" ? closePanel() : setPanel("changes")}>
        異動摘要 <b>{brief.total}</b>
      </button>}
      {panel === "changes" && <ChangePanel brief={brief} act={act}
        restore={restore && "owner" in restore ? restore : undefined}
        select={origin => {setPanel(null); visit(origin);}}
        close={closePanel} history={() => command("異動摘要")}/>}
      {showSchedule && <button className={unavailable ? "scheduleToggle waiting" : "scheduleToggle"} data-tracking={tracking.length}
        title={unavailable ? "部分追蹤資料不完整，無法比對" : "查看值班排程，包含提醒、回覆跟進與定時追蹤"}
        aria-expanded={panel === "schedule"} onClick={() => panel === "schedule" ? closePanel() : setPanel("schedule")}>
        排程 {rows.length}{unavailable > 0 && " · " + unavailable + " 件不全"} <ChevronDown size={14}/>
      </button>}
      {panel === "schedule" && <ScheduleList b={b} rows={rows} now={now} act={act}
        visit={origin => {setPanel(null); openSchedule(origin);}}
        panel={{close: closePanel, restore: restore && "filter" in restore ? restore : undefined}}/>}
      {advanced && <button className="moreTools" aria-expanded={panel === "more"}
        onClick={() => setPanel(panel === "more" ? null : "more")}>
        更多 <ChevronDown size={14}/>
      </button>}
      {advanced && panel === "more" && (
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

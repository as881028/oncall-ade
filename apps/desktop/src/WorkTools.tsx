import React, { useEffect, useRef } from "react";
import { Activity, ChevronDown } from "lucide-react";
import { ChangePanel, type Brief, type BriefVisit } from "./ChangeBrief";
import { StopFollow } from "./FollowControl";
import type { Action, Board } from "./main";

const followStates = {
  waiting: "尚未比對",
  busy: "調查中，略過本輪",
  unavailable: "資料不完整，無法比對",
  same: "來源未變",
  recheck: "已排入重查",
};

export type Panel = "more" | "follow" | "changes" | null;

export function WorkTools({ b, send, sources, watch, time, visible, brief, panel, setPanel, act, visit, restore }: {
  b: Board;
  send: (text: string) => void;
  sources: () => void;
  watch: () => void;
  time: (seconds: number) => string;
  visible: boolean;
  brief: Brief;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  act: Action;
  visit: (origin: BriefVisit) => void;
  restore?: BriefVisit;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const follows = Object.entries(b.model.follows);
  const unavailable = follows.filter(([, w]) => w.last === "unavailable").length;

  useEffect(() => {
    if (!panel) return;
    if (!visible || (panel === "follow" && !follows.length)) {
      setPanel(null);
      return;
    }
    const outside = (e: Event) => {
      if (!strip.current?.contains(e.target as Node)) setPanel(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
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
  }, [panel, visible, follows.length]);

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
      {panel === "changes" && <ChangePanel brief={brief} act={act} restore={restore}
        select={origin => {setPanel(null); visit(origin);}}
        close={() => setPanel(null)} history={() => command("異動摘要")}/>}
      {follows.length > 0 && (
        <>
          <button title={unavailable ? "部分追蹤資料不完整，無法比對" : "查看追蹤排程"}
            className={unavailable ? "followToggle waiting" : "followToggle"}
            aria-expanded={panel === "follow"} onClick={() => setPanel(panel === "follow" ? null : "follow")}>
            追蹤 {follows.length}{unavailable > 0 && " · " + unavailable + " 件不全"} <ChevronDown size={14}/>
          </button>
          {panel === "follow" && (
            <section className="workPanel followList" aria-label="定時追蹤">
              {follows.map(([id, w]) => (
                <div key={id}>
                  <strong>{id}</strong>
                  <span>每 {w.interval / 60} 分鐘
                    {w.next < w.until ? " · 下次 " + time(w.next) : " · 等待到期"}
                    {" · 截止 " + time(w.until)}
                  </span>
                  {w.checked > 0 && <span className="followResult">
                    {time(w.checked)} · {followStates[w.last]}
                    {w.unchanged > 0 && " · 累計略過 " + w.unchanged + " 次相同結果"}
                  </span>}
                  <StopFollow id={id} schedule={w} act={act} done={() => setPanel(null)}/>
                </div>
              ))}
            </section>
          )}
        </>
      )}
      <button className="moreTools" aria-expanded={panel === "more"}
        onClick={() => setPanel(panel === "more" ? null : "more")}>
        更多 <ChevronDown size={14}/>
      </button>
      {panel === "more" && (
        <section className="workPanel workCommands" aria-label="更多值班操作">
          {["優先處理", "待覆核", "等待更新", "觀察中", "未結工單", "未結告警", "每日總結"].map(text =>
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

import React, { useEffect, useState } from "react";
import { AlarmClock, ArrowDown, ChevronDown, ChevronUp } from "lucide-react";
import type { Action, Board, Item } from "./main";
import { Deadline, ReminderDialog } from "./ReminderDialog";
import { replyCheckLabel, type taskPriority } from "./workOverview";
import { taskTitle } from "./dailyReplies";
import { shiftCard } from "./shiftStatus";
import { initialTicketLabel } from "./ticketInvestigation";
export { sourceGap } from "./workPriority";

export const labels = {
  alert: "查看未解除告警",
  start: "待查證",
  retry: "需重新查證",
  review: "確認影響",
  draft: "核對轉回草稿",
  follow_up: "跟進回覆",
  check: "確認工單狀態",
};
export type Prompt = {
  kind: keyof typeof labels;
  until: number;
  severity: number;
  revision: number;
  updated: number;
};
export type Task = Item & { prompt: Prompt };

const checkStates = [
  ["retry", "待補查"],
  ["running", "查證中"],
  ["tracked", "定時追蹤"],
] as const;

// The host selects a single representative per incident. Related IDs are
// context only and never become separate requests or inflate the counts.
function SourceChecks({items, replyChecks, jump}: {
  items: Item[]; replyChecks: ReadonlySet<string>; jump: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const groups = checkStates.map(([state, label]) => ({
    state, label, rows: items.filter(c => c.source_check === state)
      .sort((a, b) => b.severity - a.severity || a.opened - b.opened),
  })).filter(group => group.rows.length);
  const counts = groups.map(g => g.label + " " + g.rows.length + " 件").join(" · ");
  const related = new Map<string, string[]>();
  if (open) {
    for (const c of items) {
      const key = c.signal?.owner || c.id;
      const ids = related.get(key) ?? [];
      ids.push(c.id);
      related.set(key, ids);
    }
  }
  return <>
    <button className="sourceChecksToggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span role="status">來源已恢復 · {counts}</span>
      {open ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
    </button>
    {open && <div className="sourceChecks" role="group" aria-label="來源恢復後的查證">
      {groups.map(({state, label, rows}) => rows.map(c => {
        const others = related.get(c.signal?.owner || c.id)!.filter(id => id !== c.id);
        return <button key={c.id} data-source-check={c.id} data-state={state}
          onClick={() => {setOpen(false); jump(c.id);}}>
          <strong>{replyChecks.has(c.id) ? replyCheckLabel : label}</strong>
          <span><b>{c.id}</b> {taskTitle(c, false)}
            {others.length > 0 && <small>關聯 {others.join("、")}</small>}
          </span>
          <ArrowDown size={14}/>
        </button>;
      }))}
    </div>}
  </>;
}

export function NextAction({b, now, quiet, act, jump, sources, priority, summary, returnPanel, toggleReturns, replyTasks}: {
  b: Board;
  now: number;
  quiet?: boolean;
  act: Action;
  jump: (id: string) => void;
  sources: () => void;
  summary: string;
  priority: ReturnType<typeof taskPriority>;
  returnPanel?: React.ReactNode;
  toggleReturns: () => void;
  replyTasks?: {count: number; sending: boolean; open: () => void};
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<{id: string; prompt: Prompt}>();
  const [saved, setSaved] = useState("");
  useEffect(() => {
    if (!saved) return;
    const timeout = window.setTimeout(() => setSaved(""), 7000);
    return () => window.clearTimeout(timeout);
  }, [saved]);
  const {items, tasks, pick, gap, replyChecks} = priority;
  const following = tasks.filter(c => c.prompt.kind === "follow_up" && c.prompt.until > 0).length;
  const waiting = tasks.filter(c => c.prompt.until > 0).length - following;
  const watching = tasks.filter(c => c.observation.since > 0).length;
  const active = tasks.length - waiting - watching - following;
  const checks = !gap && items.some(c => checkStates.some(([state]) => c.source_check === state));
  const reminder = tasks.find(c => c.id === saved && !c.observation.since &&
    c.prompt.kind !== "follow_up" && c.prompt.until > 0);
  if (!tasks.length && !gap && !checks && !editing && !returnPanel) return null;
  if (quiet && !checks && !replyTasks && !reminder && !editing) return null;
  const counts = !b.config.advanced_ui
    ? `待我處理 ${items.filter(c => shiftCard(b,c,now).status === "mine").length} 件`
    : `待處理 ${active} 件` + (waiting ? ` · 稍後 ${waiting} 件` : "") +
    (following ? ` · 等待更新 ${following} 件` : "") +
    (watching ? ` · 觀察中 ${watching} 件` : "");
  const compact = !gap && !summary && !returnPanel && !replyTasks && !checks && !waiting && !watching && !following && !(expanded && tasks.length > 1);
  // An unrelated urgent task must stay visible while reviewing drafts.
  const visibleTasks = returnPanel
    ? tasks.filter(c => c.prompt.kind !== "draft" && !c.prompt.until && !c.observation.since).slice(0, 1)
    : expanded ? tasks : pick ? [pick.item] : tasks.slice(0, 1);
  const onlyCheck = replyChecks.size === 1 ? replyChecks.values().next().value : undefined;
  return <><section className={compact ? "nextAction compact" : "nextAction"} aria-label="值班待辦"
    onKeyDown={e => {
      if (returnPanel && e.key === "Escape") {
        e.preventDefault();
        e.currentTarget.querySelector<HTMLButtonElement>(".returnToggle")?.focus();
        toggleReturns();
      }
    }}>
    <div className="nextSummary">
      {quiet ? null : tasks.length > 1 ? (
        <button className="toggleTasks" aria-expanded={expanded && !returnPanel} onClick={() => {
          if (returnPanel) toggleReturns();
          setExpanded(!!returnPanel || !expanded);
        }} title={expanded && !returnPanel ? "收合待辦" : "顯示全部待辦"}>
          <span role="status">{counts}</span>
          {expanded && !returnPanel ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
        </button>
      ) : <span role="status">{counts}</span>}
      {replyTasks && <button type="button" className="replyTasksShortcut" disabled={replyTasks.sending}
        title="從待處理工單找出已登記外部回覆的案件，包含先前日期"
        onClick={() => {setExpanded(false); replyTasks.open();}}>
        回覆後待辦 {replyTasks.count} 件
      </button>}
      {!quiet && (summary || returnPanel) && <button type="button" className="returnToggle" aria-expanded={!!returnPanel}
        onClick={() => {setExpanded(false); toggleReturns();}}>
        <span role="status" title={summary}>{b.config.advanced_ui ? summary || "轉回清單" : "回覆草稿"}</span>
        {returnPanel ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
      </button>}
      {!quiet && gap && <button className="gap" onClick={sources}>來源不完整，查看連線</button>}
      {reminder && <span className="reminderNotice" role="status">
        {reminder.id} · 已設定 <Deadline at={reminder.prompt.until}/> 提醒
      </span>}
      {checks && <SourceChecks items={items} replyChecks={replyChecks} jump={jump}/>}
      {replyChecks.size > 1 && <span className="replyCheckSummary">回覆後待辦中有 {replyChecks.size} 件待補查</span>}
      {onlyCheck && onlyCheck !== visibleTasks[0]?.id &&
        <span className="replyCheckSummary">{replyCheckLabel} · <b>{onlyCheck}</b></span>}
    </div>
    <div className="taskRows">
      {!quiet && visibleTasks.map(c => {
        const {kind, until} = c.prompt;
        const later = until > 0;
        const obs = c.observation;
        const title = taskTitle(c, gap);
        const label = obs.since ? "助手觀察中" : later
          ? <><Deadline at={until} compact/>{kind === "follow_up" ? " 跟進" : " 提醒"}</>
          : replyChecks.has(c.id) ? replyCheckLabel
          : kind === "draft" && c.reply_base ? "確認是否已回覆" : initialTicketLabel(b, c) ?? labels[kind];
        return <div className="taskRow" data-task={c.id} data-kind={kind} key={c.id}>
          <button className="jumpTask" title={"前往對話 · " + title}
            onClick={() => {if (returnPanel) toggleReturns(); setExpanded(false); jump(c.id);}}>
            <strong>{label}</strong><b>{c.id}</b><span>{title}</span><ArrowDown size={14}/>
          </button>
          {kind === "follow_up" ? null : obs.since > 0 ?
            <button className="takeBack" onClick={() => void act("take_back", c.id, String(obs.version))}>
              現在接回
            </button> : (b.config.advanced_ui || later) && <>
          {b.config.advanced_ui && obs.available && <button className="observeTask"
            title="沿用現有巡檢，升級、資料變更、失聯或恢復時回報。可隨時接回。"
            onClick={() => void act("observe", c.id, String(obs.version))}>有變化再提醒</button>}
          <div className="reminderButtons">
            <button type="button" className="deferTask" aria-label={c.id + (later ? " 取消稍後提醒" : " 10 分鐘後提醒")}
              onClick={() => void act(later ? "resume_prompt" : "snooze", c.id, JSON.stringify(c.prompt))}>
              <AlarmClock size={14}/>{later ? "現在處理" : "10 分鐘後"}
            </button>
            {b.config.advanced_ui && <button type="button" className="customReminder" aria-haspopup="dialog"
              aria-label={c.id + (later ? " 調整提醒時間" : " 自訂提醒時間")}
              onClick={() => {setSaved(""); setEditing({id: c.id, prompt: c.prompt});}}>
              {later ? "改期" : "自訂"}
            </button>}
          </div>
          </>}
          {obs.reason && !obs.since && <small className="observationReason">上次停止觀察 · {obs.reason}</small>}
        </div>;
      })}
    </div>
    {returnPanel}
  </section>
    {editing && <ReminderDialog id={editing.id} shown={editing.prompt} item={b.cases[editing.id]}
      act={act} finish={ok => {if (ok) setSaved(editing.id); setEditing(undefined);}}/>}
  </>;
}

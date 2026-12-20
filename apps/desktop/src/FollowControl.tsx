import React, { useLayoutEffect, useRef, useState } from "react";
import type { Action, Board, FollowResult, Item } from "./main";

type Schedule = Board["model"]["follows"][string];

export function FollowSummary({result, time}: {result: FollowResult; time: (t: number) => string}) {
  const {schedule: w, running, needs_review, gap, rechecked} = result;
  const {busy, unavailable, rechecks, missed, partial} = w.stats;
  const counts = [
    w.unchanged && "未變 " + w.unchanged + " 次",
    rechecks && "排入重查 " + rechecks + " 次",
    busy && "調查中略過 " + busy + " 次",
    unavailable && "缺少資料 " + unavailable + " 次",
    missed && "未執行 " + missed + " 次",
  ].filter(Boolean);
  const finding = running ? "處理到期時仍有查證進行中，未重複派工。"
    : !w.checked ? "這段時間沒有執行比對，請核對最新資料。"
    : gap ? "處理到期時來源不完整，請核對缺少的資料。"
    : w.next < w.until ? "最後一段時間未能比對，請核對最新資料。"
    : w.last === "unavailable" ? "最後一次缺少來源資料，無法完成比對。"
    : w.last === "busy" && !rechecked ? "最後一次因調查中略過，請查看查證結果。"
    : w.last === "recheck" && !rechecked ? "已排入重查，期限內沒有可確認的結果。"
    : needs_review ? "到期時仍有更新待核對。"
    : w.last === "same" ? "最後一次比對的來源與上次查證相同。"
    : "這次追蹤排入的重查已在期限內取得查證依據。";
  return <div className="followSummary" data-gap={needs_review || undefined}>
    <p>{finding}</p>
    {gap && (running || !w.checked) && <small>處理到期時來源不完整。</small>}
    {!!counts.length && <span>{counts.join(" · ")}</span>}
    <small>截止 {time(w.until)}{w.checked > 0 && " · 最後檢查 " + time(w.checked)}</small>
    {partial && <small>舊排程只保留部分紀錄，以上為可確認的次數。</small>}
  </div>;
}

export function StopFollow({id, schedule, act, done}: {
  id: string; schedule: Schedule; act: Action; done?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  async function stop() {
    if (saving) return;
    setSaving(true);
    try {
      if (await act("set_follow", id, JSON.stringify({action:"stop", serial:schedule.serial}))) done?.();
    } finally {
      setSaving(false);
    }
  }
  return <button type="button" className="stopFollow" aria-label={"停止追蹤 " + id}
    disabled={saving} onClick={stop}>停止追蹤</button>;
}

function StartFollow({id, act}: {id: string; act: Action}) {
  const [editing, setEditing] = useState(false);
  const [interval, setIntervalMinutes] = useState("10");
  const [duration, setDuration] = useState("60");
  const [saving, setSaving] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const step = Number(interval), total = Number(duration);
  // The host expires the schedule before comparing at the deadline.
  const count = Math.floor((total - 1) / step);
  const error = !Number.isInteger(step) || step < 1 || step >= 1440
    ? "比對間隔請填 1 到 1439 的整數。"
    : !Number.isInteger(total) || total <= step || total > 1440
      ? "追蹤時間須為整數、大於間隔，最多 1440 分鐘。"
      : count > 24 ? "最多比對 24 次，請拉長間隔或縮短追蹤時間。" : "";
  useLayoutEffect(() => {
    if (editing) {
      form.current?.querySelector("input")?.focus({preventScroll:true});
      form.current?.scrollIntoView({block:"nearest"});
    }
  }, [editing]);
  function cancel() {
    if (saving) return;
    setEditing(false);
    setIntervalMinutes("10");
    setDuration("60");
    toggle.current?.focus();
  }
  async function start() {
    if (error || saving) return;
    setSaving(true);
    try {
      await act("set_follow", id, JSON.stringify({
        action:"start", interval_minutes:step, duration_minutes:total,
      }));
    } finally {
      setSaving(false);
    }
  }
  return <>
    <button type="button" ref={toggle} className="trackCase" aria-expanded={editing}
      disabled={saving} onClick={() => editing ? cancel() : setEditing(true)}>定時追蹤</button>
    {editing && <form className="followSetup" ref={form} aria-label={id + " 定時追蹤"}
      onSubmit={e => e.preventDefault()} onKeyDown={e => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          cancel();
        }
      }}>
      <strong>{id} · 定時追蹤</strong>
      <label>每 <input type="number" className="followInterval" aria-label={id + " 比對間隔（分鐘）"}
        min={1} max={1439} required value={interval} disabled={saving}
        onChange={e => setIntervalMinutes(e.target.value)}/> 分鐘比對</label>
      <label>持續 <input type="number" className="followDuration" aria-label={id + " 追蹤時間（分鐘）"}
        min={Number.isInteger(step) && step > 0 && step < 1440 ? step + 1 : 2}
        max={1440} required value={duration} disabled={saving}
        onChange={e => setDuration(e.target.value)}/> 分鐘</label>
      <small className="followPreview" role="status" data-invalid={!!error || undefined}>
        {error || step + " 分鐘後首次比對，最多 " + count + " 次，" + total + " 分鐘後停止。"}
      </small>
      <small>程式執行時才會比對。排程只更新來源摘要，不會呼叫模型或重查 AI 使用的 MCP 工具。</small>
      <button type="button" className="confirmFollow" disabled={!!error || saving}
        onClick={start}>{saving ? "設定中…" : "確認追蹤"}</button>
      <button type="button" className="cancelFollow" disabled={saving} onClick={cancel}>取消</button>
    </form>}
  </>;
}

export function FollowControl({c, b, act}: {c: Item; b: Board; act: Action}) {
  if (!b.model.enabled || c.closed || c.unlisted || c.contact?.next != null) return null;
  const schedule = b.model.follows[c.id];
  if (!schedule) return <StartFollow key={c.id} id={c.id} act={act}/>;
  return <span className="caseSchedule">
    <span role="status">{schedule.next < schedule.until
      ? "追蹤中 · 每 " + schedule.interval / 60 + " 分鐘" : "追蹤中 · 本期已無下一輪"}</span>
    <StopFollow id={c.id} schedule={schedule} act={act}/>
  </span>;
}

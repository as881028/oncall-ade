import React, { useLayoutEffect, useRef, useState } from "react";
import type { Action, Board, Item } from "./main";

type Schedule = Board["model"]["follows"][string];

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
      <small>程式執行時才會比對。來源有變或缺少查證時由平台重查，不使用 ChatGPT 額度。</small>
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

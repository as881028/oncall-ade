import React, { useLayoutEffect, useRef, useState } from "react";
import type { Action, Item } from "./main";
import type { Prompt } from "./NextAction";
import { reminderMinutes, reminderTime, sameReminder } from "./reminderTime";
import "./reminder.css";

export function Deadline({at, compact = false}: {at: number; compact?: boolean}) {
  const date = new Date(at * 1000);
  return <time dateTime={date.toISOString()} title={date.toLocaleString("zh-TW")}>
    {reminderTime(at, compact)}
  </time>;
}

export function ReminderReceipt({at, item}: {at: number; item: Item}) {
  const current = item.prompt?.kind !== "follow_up" && !item.observation.since
    ? item.prompt?.until ?? 0 : 0;
  return <div className="reminderReceipt">
    {at > 0 && <span>當時設定 <Deadline at={at}/></span>}
    {current > 0
      ? current === at ? <strong>目前仍排定</strong> : <strong>目前排定 <Deadline at={current}/></strong>
      : <span>目前沒有稍後提醒</span>}
  </div>;
}

export function ReminderDialog({id, shown, item, act, finish}: {
  id: string;
  shown: Prompt;
  item?: Item;
  act: Action;
  finish: (saved: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const [text, setText] = useState(() => shown.until
    ? String(Math.max(1, Math.ceil((shown.until - Date.now() / 1000) / 60))) : "30");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const now = Math.floor(Date.now() / 1000);
  const minutes = reminderMinutes(text);
  const stale = !sameReminder(item, shown, now);
  const editing = shown.until > 0;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    field.current?.select();
    return () => el.close();
  }, []);

  async function save() {
    if (locked.current || stale || !minutes) return;
    locked.current = true;
    setSaving(true);
    const ok = await act("remind_prompt", id, JSON.stringify({prompt: shown, minutes}));
    if (ok) return finish(true);
    locked.current = false;
    setSaving(false);
    setFailed(true);
  }
  function cancel() {
    if (!locked.current) finish(false);
  }
  return <dialog className="reminderDialog" aria-labelledby="reminderHeading" ref={dialog}
    onKeyDown={e => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      cancel();
    }}
    onCancel={e => {e.preventDefault(); cancel();}}>
    <form onSubmit={e => {e.preventDefault(); void save();}}>
      <h2 id="reminderHeading">{editing ? "調整提醒時間" : "稍後提醒我"}</h2>
      {stale ? <p role="alert">待辦狀態已變更，請關閉後重新確認。</p> : <>
        <div className="reminderCase"><strong>{id}</strong> {item?.title}</div>
        {editing && <span>目前排定 <Deadline at={shown.until}/></span>}
        <label>從確認起
          <input className="reminderMinutes" ref={field} value={text} inputMode="numeric"
            aria-label="提醒間隔（分鐘）" aria-describedby="reminderPreview" disabled={saving}
            aria-invalid={!minutes} onChange={e => {setText(e.currentTarget.value); setFailed(false);}}/>
          分鐘後提醒
        </label>
        <div className="reminderOptions" role="group" aria-label="常用時間">
          {[15, 30, 60, 120].map(n => <button type="button" key={n} disabled={saving}
            aria-pressed={minutes === n} onClick={() => {setText(String(n)); setFailed(false);}}>
            {n < 60 ? n + " 分鐘" : n / 60 + " 小時"}
          </button>)}
        </div>
        <div id="reminderPreview" className="reminderPreview" role="status" data-invalid={!minutes || undefined}>
          {minutes ? <>{id} · {minutes} 分鐘後提醒，預計 <Deadline at={now + minutes * 60}/></>
            : "請輸入 1 到 1440 的整數分鐘。"}
        </div>
        <small>只提醒一次，不會啟動查證。工單更新或告警升級時會提前回到待辦。</small>
        {failed && <p role="alert">提醒未儲存，請核對待辦狀態後再試。</p>}
      </>}
      <div className="reminderActions">
        <button type="button" className="cancelReminder" disabled={saving} onClick={cancel}>{stale ? "關閉" : "取消"}</button>
        {!stale && <button type="submit" className="saveReminder" disabled={!minutes || saving}>
          {saving ? "儲存中…" : editing ? "確認改期" : "設定提醒"}
        </button>}
      </div>
    </form>
  </dialog>;
}

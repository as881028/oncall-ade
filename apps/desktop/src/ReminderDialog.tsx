import React, { useLayoutEffect, useRef, useState } from "react";
import type { Action, Item } from "./main";
import type { Prompt } from "./NextAction";
import { followupTime, reminderMinutes, reminderTime, sameFollowup, sameReminder, type FollowupTime } from "./reminderTime";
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
  shown: Prompt | FollowupTime;
  item?: Item;
  act: Action;
  finish: (saved: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const followup = "expected" in shown;
  const until = followup ? shown.expected.next : shown.until;
  const action = followup ? "跟進" : "提醒";
  const [text, setText] = useState(() => until
    ? String(Math.max(1, Math.ceil((until - Date.now() / 1000) / 60))) : followup ? "60" : "30");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const now = Math.floor(Date.now() / 1000);
  const minutes = reminderMinutes(text);
  const stale = followup ? !sameFollowup(followupTime(item, now), shown) : !sameReminder(item, shown, now);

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
    const ok = followup
      ? await act("track_reply", id, JSON.stringify({...shown, action: "extend", minutes}))
      : await act("remind_prompt", id, JSON.stringify({prompt: shown, minutes}));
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
      <h2 id="reminderHeading">{followup ? "重新設定跟進時間" : until ? "調整提醒時間" : "稍後提醒我"}</h2>
      {stale ? <p role="alert">{followup ? "工單或跟進時間已變更，請關閉後重新確認。" : "待辦狀態已變更，請關閉後重新確認。"}</p> : <>
        <div className="reminderCase"><strong>{id}</strong> {item?.title}</div>
        {followup && <span>登記外部回覆 <Deadline at={shown.expected.at}/></span>}
        {until > 0 ? <span>目前排定 <Deadline at={until}/></span> : followup && <span>目前待跟進</span>}
        <label>從確認起
          <input className="reminderMinutes" ref={field} value={text} inputMode="numeric"
            aria-label={action + "間隔（分鐘）"} aria-describedby="reminderPreview" disabled={saving}
            aria-invalid={!minutes} onChange={e => {setText(e.currentTarget.value); setFailed(false);}}/>
          分鐘後{action}
        </label>
        <div className="reminderOptions" role="group" aria-label="常用時間">
          {[15, 30, 60, 120].map(n => <button type="button" key={n} disabled={saving}
            aria-pressed={minutes === n} onClick={() => {setText(String(n)); setFailed(false);}}>
            {n < 60 ? n + " 分鐘" : n / 60 + " 小時"}
          </button>)}
        </div>
        <div id="reminderPreview" className="reminderPreview" role="status" data-invalid={!minutes || undefined}>
          {minutes ? <>{id} · {minutes} 分鐘後{action}，預計 <Deadline at={now + minutes * 60}/></>
            : "請輸入 1 到 1440 的整數分鐘。"}
        </div>
        <small>{followup ? "只調整本機跟進時間，保留原回覆紀錄。不會送出留言或啟動查證。"
          : "只提醒一次，不會啟動查證。工單更新或告警升級時會提前回到待辦。"}</small>
        {failed && <p role="alert">{action}未儲存，請核對待辦狀態後再試。</p>}
      </>}
      <div className="reminderActions">
        <button type="button" className="cancelReminder" disabled={saving} onClick={cancel}>{stale ? "關閉" : "取消"}</button>
        {!stale && <button type="submit" className="saveReminder" disabled={!minutes || saving}>
          {saving ? "儲存中…" : followup ? "確認重新計時" : until ? "確認改期" : "設定提醒"}
        </button>}
      </div>
    </form>
  </dialog>;
}

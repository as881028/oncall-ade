import React, { useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import type { Action, Board, Item } from "./main";
import { JiraTicket } from "./JiraTicket";
import { Evidence } from "./Activity";
import { sourceGap } from "./NextAction";
import { hasReturnDraft } from "./returnCases";
import { followupTime, sameFollowup, type FollowupTime } from "./reminderTime";
import { linkedAlerts, reviewHistory, type ReviewHistory } from "./reviewFacts";
import { currentReviewEdits, editReviewText, resumeKind, unfinishedEdits, type ReviewEdits } from "./reviewEdits";

const Editors = React.createContext<{
  edits: ReviewEdits;
  groups: ReturnType<typeof unfinishedEdits>;
  edit: (c: Item, text: string) => void;
} | null>(null);

// Keep unfinished text in this window, separate from the board, chat drafts
// and model requests. Drop invalid versions before any editor can reuse them.
export function ReviewEditors({b, now, children}: {b: Board; now: number; children: React.ReactNode}) {
  const [saved, setSaved] = useState<ReviewEdits>(() => new Map());
  const edits = currentReviewEdits(b, saved, now);
  if (edits !== saved) setSaved(edits);
  function edit(c: Item, text: string) {
    setSaved(previous => editReviewText(previous, c, text));
  }
  return <Editors.Provider value={{edits, edit, groups:unfinishedEdits(b, edits)}}>{children}</Editors.Provider>;
}

const resumeLabels = {review:"繼續覆核", draft:"已改寫的轉回草稿", check:"確認是否已回覆"};

// Consumers outside the editors only need navigation metadata.
export function useUnfinishedEdits() {
  return React.useContext(Editors)!.groups;
}

export function ResumeReviews({visit}: {visit: (id: string) => void}) {
  const groups = useUnfinishedEdits();
  if (!groups.length) return null;
  return <div className="resumeDrafts resumeReviews" role="group" aria-label="未完成的覆核與轉回草稿">
    {groups.map(([kind, rows]) => <React.Fragment key={kind}>
      <span>{resumeLabels[kind]}</span>
      {rows.map(({id, key}) => <button type="button" key={key}
        className={kind === "review" ? "resumeReview" : "resumeReply"} data-kind={kind}
        data-review-id={kind === "review" ? id : undefined} data-reply-id={kind !== "review" ? id : undefined}
        aria-label={resumeLabels[kind] + " " + id} onClick={() => visit(id)}>{id}</button>)}
    </React.Fragment>)}
  </div>;
}

export function UnfinishedEdits({b, gap, sources, visit}: {
  b: Board; gap: boolean; sources: () => void; visit: (id: string) => void;
}) {
  const groups = useUnfinishedEdits();
  const count = groups.reduce((n, [, rows]) => n + rows.length, 0);
  return <section className="unfinishedEdits" tabIndex={-1} aria-label="目前視窗的未完成編輯">
    <div role="status" className={count ? "editCount" : "unfinishedEmpty"}>
      {gap ? <>來源待確認，未完成編輯不會保留。請先核對最新資料。<button type="button" onClick={sources}>查看來源</button></>
        : count ? <>共 {count} 件 · 關閉視窗或來源失效後不保留未送出的文字</>
        : "這個視窗目前沒有寫到一半的筆記或改寫中的草稿。"}
    </div>
    {!gap && groups.map(([kind, rows]) =>
      <div key={kind} data-group={kind}>
        <strong>{resumeLabels[kind]} · {rows.length} 件</strong>
        {kind === "check" && <small>Jira 已有你的公開留言，請先核對，避免重貼。</small>}
        {rows.map(({id, key}) =>
          <button type="button" className="unfinishedJump" data-edit-id={id} data-kind={kind} key={key}
            aria-label={resumeLabels[kind] + " " + id + " " + b.cases[id].title} onClick={() => visit(id)}>
            <b>{id}</b><span>{b.cases[id].title}</span><ChevronRight size={14} aria-hidden="true"/>
          </button>)}
      </div>)}
  </section>;
}

export function Reply({
  c,
  draft,
  edit,
  modified = false,
  action,
}: {
  c: Item;
  draft: string;
  edit: (s: string) => void;
  modified?: boolean;
  action?: React.ReactNode;
}) {
  const [copied, set] = useState(false),
    [manual, fallback] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(draft);
      set(true);
      fallback(false);
    } catch {
      ref.current?.focus();
      ref.current?.select();
      set(false);
      fallback(true);
      if (ref.current) ref.current.title = "已選取，請手動複製";
    }
  }
  return (
    <div className="proposal">
      <div>
        <b>{modified ? "已改寫的轉回草稿" : c.reply_base ? "原轉回草稿" : "建議回覆"}</b>
        <small>{c.reply_base != null ? "請先核對外部留言" : "可編輯 · 未送出"}</small>
        <button disabled={!draft.trim()} onClick={copy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "已複製" : "複製"}
        </button>
        {action}
      </div>
      <textarea
        ref={ref}
        aria-label={"建議回覆 " + c.id}
        rows={3}
        value={draft}
        onChange={(e) => {
          edit(e.target.value);
          set(false);
        }}
      />
      {manual && <small>已選取文字，請使用系統複製快捷鍵。</small>}
    </div>
  );
}
function when(at: number) {
  return new Date(at * 1000).toLocaleString("zh-TW", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

function FollowupControls({c, act, follow}: {
  c: Item; act: Action; follow?: Board["model"]["follows"][string];
}) {
  const [duration, setDuration] = useState("60");
  const [saving, setSaving] = useState(false);
  const minutes = Number(duration);
  const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;
  const active = c.prompt?.kind === "follow_up";
  const live = active ? followupTime(c, Math.floor(Date.now() / 1000)) : undefined;
  const [editing, setEditing] = useState<FollowupTime>();
  const stale = !!editing && !sameFollowup(live, editing);
  const stop = follow && {
    serial:follow.serial, interval:follow.interval, next:follow.next, until:follow.until,
  };
  async function change(action: "record" | "extend" | "now" | "undo") {
    if (saving) return;
    const shown = editing ?? live;
    if ((action === "extend" || action === "now") && (stale || !shown)) return;
    const request = action === "record" ? {revision: c.review?.revision, action, minutes, stop_follow: stop}
      : action === "undo" ? {revision: c.review?.revision, action}
      : {...shown, action, minutes: action === "extend" ? minutes : undefined};
    setSaving(true);
    try {
      await act("track_reply", c.id, JSON.stringify(request));
    } finally {
      setSaving(false);
    }
  }
  return <div className="followupControls">
    {follow && <small className="existingFollow" role="status">
      <strong>{c.id} 定時查證中</strong> · 每 {follow.interval / 60} 分鐘
      {follow.next < follow.until ? " · 下次 " + when(follow.next) : " · 本期已無下一輪"}
      {" · 截止 " + when(follow.until)}
    </small>}
    <label>下次跟進
      <input type="number" value={duration} min={1} max={1440} disabled={saving}
        onChange={e => {
          if (!editing && live) setEditing(live);
          setDuration(e.target.value);
        }} aria-label={c.id + " 幾分鐘後跟進"}/>
      分鐘後</label>
    <button key={JSON.stringify(stop ?? live)}
      className={active ? "extendReply" : follow ? "recordReply switchFollow" : "recordReply"}
      disabled={!valid || saving || active && (!live || stale)}
      onClick={() => change(active ? "extend" : "record")}>
      {active ? "重新計時" : follow ? "已在外部回覆，停止定時查證並等待更新" : "已在外部回覆，登記跟進"}
    </button>
    {!!live?.expected.next && <button key={"now" + JSON.stringify(live)}
      disabled={saving || stale} onClick={() => change("now")}>提前跟進</button>}
    {active && <button className="undoReply" disabled={saving} onClick={() => change("undo")}>撤銷回覆紀錄</button>}
    {stale && live && <small role="alert">工單已更新，請核對目前的跟進時間。
      <button type="button" onClick={() => setEditing(live)}>已核對，繼續編輯</button>
    </small>}
    {!valid && <small role="alert">請填 1 至 1440 的整數</small>}
    {follow && <small>若要保留定時查證，請略過這一步。</small>}
    {active && c.contact?.stopped_follow && <small className="switchedFollow" role="status">
      已停止這張單的定時查證。撤銷回覆紀錄不會恢復原排程。
    </small>}
    <small>{active ? "有其他更新會提早提醒，撤銷只影響本機紀錄。" :
      "請在外部實際回覆後再記錄。系統不會送出、改派或結案。"}</small>
  </div>;
}

type Facts = {alerts: Item[]; history?: ReviewHistory};

export function reviewFacts(b: Board, c: Item): Facts | undefined {
  if (c.prompt?.kind !== "review" || !canReview(c) || sourceGap(b)) return;
  const alerts = linkedAlerts(b, c);
  return {alerts, history: reviewHistory(b, c, alerts)};
}

function reading(b: Board, alert: Item) {
  const origin = alert.signal?.origin;
  if (!origin) return;
  const at = b.source_times[origin];
  if (!at || at < alert.updated || at > b.sample) return;
  if (alert.kuma_id) {
    const up = b.kuma?.monitors[alert.kuma_id]?.up;
    if (up != null) return when(at) + (up ? " 探測正常" : " 探測異常");
  } else if (b.source_checks[origin]) {
    return when(at) + " " + b.source_checks[origin];
  }
}

function ReviewFacts({b, facts}: {b: Board; facts: Facts}) {
  const {alerts, history} = facts;
  const labels = {ticket: "本單查證", linked: "本單與告警查證", alert: "關聯告警查證"};
  return (
    <div className="reviewFacts" data-scope={history?.scope ?? "none"} data-source-id={history?.id}
      role="group" aria-label="覆核依據">
      <div className="reviewNow">
        {alerts.length === 0 ? "目前沒有明確關聯的告警" : alerts.map(a => {
          const sample = reading(b, a);
          return <div key={a.id}>
            <b>{a.signal?.origin} {a.id}</b> · {a.closed ? when(a.updated) + " 已解除" : "尚未解除"}
            {sample && <span>最近巡檢 · {sample}</span>}
          </div>;
        })}
      </div>
      <div className="reviewHistory">
        {history ? <>
          <b>{labels[history.scope]}</b> · {history.id} · {when(history.time)}
          {history.scope === "alert" && <span>尚無本單查證依據，告警狀態無法確認使用者端影響。</span>}
          {history.gap && <span className="reviewGap">當時待確認 · {history.gap}</span>}
          <Evidence key={history.scope + history.id + history.time} rows={history.evidence} raw/>
        </> : "尚無可核對的本單查證依據，請另外確認影響。"}
      </div>
    </div>
  );
}

export function ReviewPanel({b, c, act, facts, onEdit, onConfirm}: {
  b: Board; c: Item; act: Action; facts?: Facts; onEdit?: (item: Item) => void; onConfirm?: () => void;
}) {
  const {edits, edit} = React.useContext(Editors)!;
  const entry = edits.get(c.id);
  const note = entry?.kind === "review" ? entry.text : "";
  const review = c.review;
  if (!review) return null;
  const edited = () => onEdit?.(c);
  if (c.prompt?.kind === "follow_up" && c.contact) return <div className="reviewPanel replyWait" onChangeCapture={edited}>
    <strong>{c.contact.next ? "等待更新 · " + when(c.contact.next) + " 跟進" : "跟進時間已到，請查看工單現況"}</strong>
    <small>{when(c.contact.at)} 記錄已在外部回覆</small>
    {c.reply_base && <small className="ownComment">Jira 最近一次更新只有你的公開留言，已保留原跟進時間。</small>}
    {review.reason && <small role="status">{review.reason}</small>}
    <JiraTicket b={b} c={c}/>
    <FollowupControls c={c} act={act}/>
  </div>;
  if (review.reason) return <small className="reviewBlock">暫不建議轉回 · {review.reason}</small>;
  if (!canReview(c)) return null;
  if (sourceGap(b)) return <small className="reviewBlock">來源尚未確認，請等候最新巡檢。</small>;
  if (review.at) return <div className="reviewPanel" onChangeCapture={edited}>
    <strong>{c.reply_base ? "確認是否已回覆" : b.model.company ? "可回覆 User" : "可轉回給報單人"}</strong>
    {c.reply_base
      ? <small className="ownComment" role="status">Jira 顯示你新增了公開留言。若已回覆這張單，可直接登記跟進，無須重貼。</small>
      : <small>{b.model.company ? "影響已確認解除。請核對草稿，在 Jira 公開回覆後再登記跟進。"
        : "已確認影響解除 · 尚未轉單"}</small>}
    <Reply c={c} draft={entry?.kind === "draft" ? entry.text : review.draft}
      action={<JiraTicket b={b} c={c}/>}
      modified={entry?.kind === "draft" && !!resumeKind(c, entry)} edit={text => edit(c, text)}/>
    <FollowupControls c={c} act={act} follow={b.model.follows[c.id]}/>
  </div>;
  if (!facts) return <small className="reviewBlock">來源尚未確認，請等候最新巡檢。</small>;
  return <div className="reviewPanel" onChangeCapture={edited}>
    <strong>影響已解除嗎？</strong>
    <ReviewFacts b={b} facts={facts}/>
    <label>請先核對使用者端與服務現況
      <textarea rows={2} maxLength={240} value={note}
        onChange={e=>edit(c, e.target.value)} placeholder="填入實際確認結果，勿包含敏感資訊"/>
    </label>
    <button disabled={!note.trim()} onClick={() => {
      onConfirm?.();
      void act("confirm_review", c.id, JSON.stringify({revision:review.revision,note}));
    }}>確認影響解除並準備草稿</button>
    <small>只記錄在本機，不會自動轉單</small>
  </div>;
}

// Only the platform's current prompt and revision authorize an editor. A
// recovered monitor alone says nothing about the impact on the reporter.
export function canReview(c: Item) {
  if (c.prompt?.kind === "follow_up") return !!c.review && c.contact?.next != null;
  if (c.review?.at) return hasReturnDraft(c);
  return !!c.review && !c.review.reason && c.prompt?.kind === "review";
}

// Use only explicit incident membership, never a title or service-name match.
// One editor per ticket, even when several alerts in the group have recovered.
export function recoveryGroups(visible: Item[]) {
  const latest = new Map<string, Item>();
  for (const alert of visible) {
    if (!alert.alert || !alert.closed || !alert.signal?.owner) continue;
    const old = latest.get(alert.signal.owner);
    if (!old || old.updated < alert.updated || (old.updated === alert.updated && old.id < alert.id))
      latest.set(alert.signal.owner, alert);
  }
  const byAlert = new Map<string, Item[]>();
  const hosted = new Set<string>();
  for (const c of visible) {
    if (c.alert || c.closed || !c.signal?.owner) continue;
    const anchor = latest.get(c.signal.owner);
    if (!anchor) continue;
    const list = byAlert.get(anchor.id) ?? [];
    list.push(c);
    byAlert.set(anchor.id, list);
    if (canReview(c)) hosted.add(c.id);
  }
  return { byAlert, hosted };
}

export function RecoveryTicket({ b, c, act, inspect, back, footer, onEdit, checkReturn }: {
  b: Board;
  onEdit: (item: Item) => void;
  back: React.ReactNode;
  footer: React.ReactNode;
  checkReturn: React.ReactNode;
  c: Item;
  act: Action;
  inspect: () => void;
}) {
  const previousApproval = useRef(c.review?.at);
  const focusAtConfirmation = useRef<Element | null>(null);
  const editor = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    // The confirmation can replace its own focused button, or complete
    // after the operator has already moved to another ticket or draft.
    const unchanged = document.activeElement === focusAtConfirmation.current;
    if (c.review?.at && !previousApproval.current && editor.current?.open &&
        (unchanged || document.activeElement === document.body)) {
      const draft = editor.current.querySelector("textarea");
      draft?.focus({ preventScroll: true });
      draft?.scrollIntoView({ block: "nearest" });
    }
    focusAtConfirmation.current = null;
    previousApproval.current = c.review?.at;
  }, [c.review?.at]);
  const following = c.prompt?.kind === "follow_up";
  const until = c.prompt?.until;
  const later = until ? new Date(until * 1000).toLocaleTimeString("zh-TW", {
    hour: "2-digit", minute: "2-digit", hour12: false,
  }) : "";
  return (
    <div className="recoveryTicket" data-ticket={c.id}>
      <div className="recoveryTitle">
        <button data-topic={c.id} onClick={inspect} title="查看工單對話">{c.id} ↑</button>
        <span>{c.title}</span>
        {checkReturn}
        {back}
      </div>
      {canReview(c) ? (
        <details ref={editor} open={following ? !until : c.review?.at ? true : undefined} onToggle={e => {
          if (e.target === e.currentTarget && e.currentTarget.open && !c.review?.at)
            e.currentTarget.scrollIntoView({ block: "nearest" });
        }}>
          <summary>
            {following ? (until ? "已在外部回覆 · 等待更新" : "已在外部回覆 · 待跟進") :
              c.reply_base ? "已看到你的公開留言 · 確認是否已回覆" :
              c.review?.at ? "已覆核 · 核對轉回草稿" : "待人工覆核 · 確認使用者影響"}
            {later && " · " + (following ? when(until!) + " 跟進" : later + " 提醒")}
          </summary>
          <ReviewPanel key={c.review?.revision} b={b} c={c} act={act} facts={reviewFacts(b, c)} onEdit={onEdit}
            onConfirm={() => {focusAtConfirmation.current = document.activeElement;}}/>
        </details>
      ) : (
        <div className="recoveryHold">
          {c.sessions.standard?.state === "running"
            ? "正在查證，完成後再確認影響。"
            : c.review?.reason || "請先核對工單現況。"}
          {(c.prompt?.kind === "retry" || c.prompt?.kind === "start") &&
            <button onClick={inspect}>查看查證內容</button>}
        </div>
      )}
      {footer}
    </div>
  );
}

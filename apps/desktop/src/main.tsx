import {AdoptionDetails, LocalFinalReply, OpenCodeFinalReply} from "./OpenCodeFinalReply";
import {SafeDiagnostics} from "./SafeDiagnostics";
import {
  Activity,
  Inbox,
  Ticket,
  Archive,
  History as Recent,
  Settings,
  Search,
  Radio,
  MessagesSquare,
  Link2,
  Bell,
  Terminal,
} from "lucide-react";
import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { tw, ActivityFeed, Evidence, InvestigationBrief } from "./Activity";
import { AnswerText } from "./AnswerText";
import { useRequests } from "./Requests";
import { UpdateBadge, UpdateCenter, useUpdates } from "./UpdateCenter";
import { OpenCodeCase, OpenCodeSettings, openCodeStatus, useOpenCode } from "./OpenCode";
import { sourceGap, unreadCase } from "./workPriority";
import { assignmentComment } from "./dailyReplies";
import { JiraTicket } from "./JiraTicket";
import { shiftCard, shiftLabels } from "./shiftStatus";
import { AgentChat } from "./AgentChat";
import { companyAssignments, type AssignmentSnapshot } from "./companyAssignments";
import { cancelDispatchHint, initialTicketLabel, investigationRequest, ticketInvestigation, ticketOpenCode } from "./ticketInvestigation";
import { AssignmentStatus } from "./AssignmentStatus";
import { receiveWorkspace, type ViewedInvestigations, type Workspace } from "./investigationResults";
import { canResumeDetail, otherCase, updateQuestions, type QuestionEvent } from "./questionReturn";
import { editDraft, type DraftEdit, type QuestionDrafts } from "./questionDrafts";
import { rememberDetail, type DetailVisit } from "./detailVisit";
import { FollowControl } from "./FollowControl";
import { lastInvestigation } from "./reviewFacts";
import { ReviewEditors, ReviewPanel, reviewFacts as buildReviewFacts } from "./Review";
import { returnStatus as ticketReturnStatus } from "./returnStatus";

export type Advice = { gap: string; next: string };
export type Turn = {
  automatic?: boolean;
  chat_message?: number;
  after_message?: number;
  sop?: boolean;
  answer: string;
  advice?: Advice;
  question: string;
  time: number;
  evidence: string[];
};
type Session = {
  issue?: {received?: boolean; summary: string; text: string; chat_message: number | null};
  agent_dispatch?: boolean;
  generation: number;
  model?: string;
  runtime: string;
  draft: string;
  started: number;
  partial: string;
  events: string[];
  budget: number;
  question: string;
  skill: string;
  id: string;
  state: string;
  tries: number;
  turns: Turn[];
};
type Follow = {
  serial: number; interval: number; next: number; until: number; checked: number; unchanged: number;
  last: "waiting" | "busy" | "unavailable" | "same" | "recheck";
};
export type FollowResult = {
  at: number;
  after_message: number;
  running: boolean;
  gap: boolean;
  rechecked: boolean;
  needs_review: boolean;
  schedule: Follow & {
    stats: {busy: number; unavailable: number; missed: number; rechecks: number; partial: boolean};
  };
};
export type Item = {
  kuma_id: number;
  observation: {since:number;available:boolean;version:number;reason:string};
  update?: {seq:number;at:number;events:string[];reminder_due_at?:number};
  prompt?: import("./NextAction").Prompt;
  contact?: {at:number; next:number|null; stopped_follow?:boolean};
  reply_comment?: {registered:number; from:string; through:string; at:number};
  assignment_comment?: {from:number; through:number; at:number; received:number; prior_turns:number; prior_registration?:number};
  comment_epoch?: number;
  follow_result?: FollowResult;
  source_version?: string;
  source_check?: "pending" | "retry" | "running" | "tracked";
  reply_base?: string;
  unlisted: boolean;
  review?: {at:number;note:string;reason:string;draft:string;revision:number};
  signal?: {origin:string; symptom:string; owner:string} | null;
  closed_after_message: number;
  updated: number;
  assignee: string;
  description: string;
  id: string;
  title: string;
  env: string;
  service: string;
  team: string;
  opened: number;
  closed: boolean;
  changed: boolean;
  alert: boolean;
  severity: number;
  sources: string[];
  previous: string;
  related: string;
  comparison?: string;
  sessions: Record<string, Session>;
};
import { PreviewTools } from "./PreviewTools";
type QuestionPosition = {time: number; after_message: number; cases?: string[]; automatic?: boolean};
export type Board = {
  unified:boolean;
  assignments?: AssignmentSnapshot;
  can_open_jira?: boolean;
  kuma: null | {
    interval: number;
    monitors: Record<string, {name: string; up: boolean | null; active: string | null}>;
  };
  demo_outage: boolean;
  notice_times: number[];
  model: {
    enabled: boolean;
    generation: number;
    subscription: boolean;
    executing?: [string, number];
    requested?: [string, number];
    answer_comments?: Record<number, string>;
    final_keys?: string[];
    question_links?: {active?: number; queued: number[]; replies: [number, number][]; interrupted?:number; volatile?:string[]};
    progress?: {role: string; stale: boolean; readings: Record<string, string>};
    company: boolean; cloud_chat: boolean;
    analysis_engine?: "opencode" | "";
    initial_paused?: boolean;
    initial_queue?: string[];
    queued: {question: string; sent: QuestionPosition}[];
    follows: Record<string, Follow>;
    question: string;
    since: number;
    sent?: QuestionPosition;
    status: string;
    reset_at: number;
    restored: boolean;
    runner: boolean;
  };
  agent: {
    removed_page?: number;
    recent: string[];
    comparing: boolean;
    choices: string[];
    messages: {
      number: number;
      reminder_at?: number;
      schedule_view?: boolean;
      first_task?: boolean;
      unfinished_edits?: boolean;
      investigations?: boolean;
      return_view?: boolean;
      return_status?: boolean;
      case_status?: boolean;
      sent?: QuestionPosition;
      retry?: {scope: string | null; prefixed: boolean; company: boolean; volatile?: boolean};
      through?: number;
      page?: [string, number];
      page_state?: import("./workOverview").PageState;
      pages?: number;
      daily_start?: number;
      page_owners?: string[];
      daily_activity?: import("./dailyActivity").DayCase[];
      daily_answers?: number[];
      sop?: boolean;
      evidence: string[];
      time: number;
      question: string;
      title: string;
      text: string;
      advice?: Advice;
      topics: string[];
    }[];
  };

  watch: Watch;
  acknowledged: string[];
  journal: string[];
  cases: Record<string, Item>;
  jira_at: number;
  sample: number;
  jira_error: string;
  monitor_error: string;
  notices: string[];
  unknown: boolean;
  pending: { id: string }[];
  feedback_error: string;
  source_checks: Record<string, string>;
  source_times: Record<string, number>;
  history: {
    local_seq: number;
    id: string;
    kind: string;
    time: number;
    data: unknown;
  }[];
  report: {
    metrics?: {
      count: number;
      adoption: number | null;
      correctness: number | null;
      pending: number;
      unrated: number;
    };
    scores?: unknown[];
    revisions?: unknown[];
  } | null;
  config: {
    native: boolean;
    notify_completed: boolean;
    advanced_ui: boolean;
    ai: boolean;
    auto: boolean;
    logs: boolean;
    scenario: string;
    jira: string;
    team: string;
    skill: string;
    feedback: boolean;
    onboarded: boolean;
  };
};
declare global {
  interface Window {
    __TAURI__: {
      core: { invoke: <T>(cmd: string, args?: object) => Promise<T> };
    };
  }
}
const call = window.__TAURI__.core.invoke;
const isMac = navigator.platform.startsWith("Mac");
const clock = (t: number) =>
  t
    ? new Date(t * 1000).toLocaleTimeString("zh-TW", { hour12: false })
    : "尚未取得";
const pct = (x: number | null) =>
  x === null ? "待評估" : Math.round(x * 100) + "%";
const states: Record<string, string> = {
  done: "已查證",
  running: "查證中",
  cancelled: "已取消",
  interrupted: "中斷 · 請核對",
  blocked: "調查受阻",
  timeout: "預算耗盡",
};
export type Action = (
  op: string,
  id?: string,
  value?: string,
) => Promise<boolean>;
function Details({
  item: c,
  drafts,
  changeDraft,
  native,
  nativeEntry,
  resultSlot,
  board: b,
  act,
  open,
}: {
  item: Item;
  drafts: QuestionDrafts;
  changeDraft: (edit: DraftEdit) => void;
  native: ReturnType<typeof useOpenCode>;
  nativeEntry?: {id: string};
  resultSlot: React.Ref<HTMLSpanElement>;
  board: Board;
  act: Action;
  open: (id: string) => void;
}) {
  const [selectedRound, setRound] = useState<"standard" | "personal">("standard"),
    [tab, show] = useState("調查"),
    [reply, setReply] = useState("");
  const investigation = ticketInvestigation(b, c, native.records[c.id]?.state === "running", drafts.standard.get(c.id)?.text);
  const comment = assignmentComment(c, sourceGap(b));
  const handback = b.model.company && !c.alert ? ticketReturnStatus(b, c) : undefined;
  const [submitting, setSubmitting] = useState(false);
  const advanced = b.config.advanced_ui;
  const showPersonal = (advanced && ((!b.model.company && !investigation) || !!c.sessions.personal))
    || c.sessions.personal?.state === "running";
  const round = showPersonal ? selectedRound : "standard";
  const draft = drafts[round].get(c.id);
  const q = draft?.text ?? "";
  const s = c.sessions[round],
    active = s?.state === "running",
    ready =
      c.closed &&
      !Object.values(c.sessions).some((x) => x.state === "running") &&
      !b.pending.some((r) => r.id === c.id) &&
      (b.acknowledged.includes(c.id) ||
        b.history.some((r) => r.id === c.id && r.kind === "closed"));
  const [checked, check] = useState(false);
  // In OpenCode mode the ordinary investigation form is the only new
  // dispatch entry. Keep existing manual work and unsent drafts reachable.
  const historyOnly = b.model.company || (b.model.cloud_chat && !native.draft(c)?.text);
  const legacy = native.records[c.id];
  const resumeNative = native.draft(c)?.text || legacy?.state === "running" ||
    legacy?.state === "received" || legacy?.state === "interrupted" || (legacy?.state === "done" && !legacy.reviewed);
  const nativeTicket = b.model.enabled && !c.alert && (!historyOnly || !!legacy) &&
    (advanced || !!resumeNative || nativeEntry?.id === c.id);
  React.useLayoutEffect(() => {
    if (!nativeTicket) show(old => old === "OpenCode" ? "調查" : old);
    else if (nativeEntry?.id === c.id) show("OpenCode");
  }, [nativeEntry, nativeTicket, c.id]);
  const related = advanced || !c.alert || !!c.related || !!c.signal ||
    (c.alert && Object.values(b.cases).some(t => t.related === c.id));
  const submitLabel = investigation?.label ?? (
    b.model.enabled && (!b.model.cloud_chat || (c.alert && !b.kuma)) ? "查看來源摘要" :
    s?.turns.length ? q ? "追問" : "重新查證" :
    s ? "手動重試" : "開始調查"
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || investigation?.reason) return;
    setSubmitting(true);
    try {
      const ok = investigation ? await act(...investigationRequest(c, q))
        : await act(round, c.id, q.trim() ||
          (s && s.state !== "done" ? s.question : "重新查證"));
      if (ok && draft) changeDraft({id:c.id,round,submitted:draft});
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <>
      <div className="hero">
        <div>
          <small>
            {c.id}　/　{c.env} · {c.service}
          </small>
          <h2>{c.title}</h2>
          <p>{c.description}</p>
          <span>
            {c.closed ? "已結束" : c.unlisted ? "指派狀態待確認" : c.contact?.next != null
              ? (c.contact.next ? "等待回覆 · " + clock(c.contact.next) + " 再確認" : "請查看最新回覆")
              : "進行中"}　·　值班者　·　
            {clock(c.opened)}
          </span>
          <JiraTicket b={b} c={c}/>
        </div>
      </div>
      {c.previous && (
        <button onClick={() => open(c.previous)}>上次事件 {c.previous}</button>
      )}
      {c.unlisted ? <p className="warning">{c.review?.reason}</p>
        : comment ? <p className="warning">{new Date(comment.at * 1000).toLocaleString("zh-TW")} {comment.label}。
          {c.sessions.standard?.state === "running" ? "正在核對最新資料。" : "請核對留言後再回覆。"}</p>
        : c.changed && <p className="warning">案件已更新，可手動重新查證。</p>}
      <nav className="tabs">
        {!nativeTicket && !related && tab === "調查" ? <strong className="detailHeading">告警調查</strong> : (
          [
            ["調查", MessagesSquare],
            ["OpenCode", Terminal],
            ["關聯與回覆", Link2],
          ] as const
        ).map(([title, Icon]) => (title !== "OpenCode" || nativeTicket) &&
          (title !== "關聯與回覆" || related || tab === title) && (
          <button
            key={String(title)}
            aria-pressed={title === tab}
            onClick={() => show(String(title))}
          >
            <Icon size={15} />
            {title === "OpenCode" && historyOnly ? "過往 OpenCode 紀錄" : title === "關聯與回覆" && !advanced && !c.alert && !c.related && !c.signal ? "回覆 User" : title}
          </button>
        ))}
        <span className="detailResults" role="status" aria-atomic="true" ref={resultSlot}/>
      </nav>
      <div className="detailBody" key={tab}>
        {nativeTicket && tab === "OpenCode" && <OpenCodeCase client={native} item={c} historyOnly={historyOnly}
          sourceReady={!b.jira_error && !b.unknown && (companyAssignments(b)?.ready ?? true)}/>}
        {tab === "調查" && (
          <div className="investigation">
            <div className="scroll">
              <section>
                {showPersonal && <div className="row">
                  {(["standard", "personal"] as const).map((v, i) => (
                    <button
                      key={v}
                      className={round === v ? "active" : ""}
                      onClick={() => setRound(v)}
                    >
                      {b.model.enabled
                        ? i
                          ? b.model.company || investigation ? "過往個人紀錄" : "另外查一次"
                          : "調查紀錄"
                        : i
                          ? "個人獨立查證"
                          : "標準分析"}
                      {v !== round && drafts[v].has(c.id) && " · 有草稿"}
                    </button>
                  ))}
                </div>}
                <p>
                  <small>
                    {s
                      ? b.model.enabled
                        ? (s.runtime || "平台") + " · " + (s.issue?.received ? "回覆已收到" : states[s.state])
                        : s.id + " · " + s.skill + " · " + states[s.state]
                      : initialTicketLabel(b, c) ?? (investigation ? "待調查" : "尚未建立對話")}
                    　
                    {active && s.tries > 0 && !s.events.length
                      ? "等待限流重試"
                      : ""}
                  </small>
                </p>
                {round === "standard" && (advanced || b.model.follows[c.id]) && <FollowControl c={c} b={b} act={act}/>}
                {round==="standard" && s?.agent_dispatch && !c.alert && b.model.analysis_engine==="opencode" &&
                  <OpenCodeFinalReply id={c.id} generation={s.generation} running={active}/>}
                {round === "standard" && c.alert && s && b.model.final_keys?.includes(`alert-${c.id}-${s.generation}`) &&
                  <LocalFinalReply key={`alert-${c.id}-${s.generation}`} replyKey={`alert-${c.id}-${s.generation}`}/>}
                {s?.state === "blocked" && s.issue && (
                  <article aria-live="polite">
                    <small>{s.issue.received ? "已收到回覆，證據待核對" : "本次調查未完成"}　{s.question}</small>
                    <AdoptionDetails separate={!!s.issue.received}>
                      <AnswerText text={s.issue.text}/>
                    </AdoptionDetails>
                  </article>
                )}
                {s?.turns.map((t, i) => (
                  <article
                    key={i}
                    id={i === s.turns.length - 1 ? "evidence" : undefined}
                  >
                    <small>
                      {clock(t.time)}　{t.chat_message && "主 Agent 派工 · "}
                      {t.automatic ? "自動初查" : t.question === "首次唯讀查證" ? "首次調查" : t.question}
                    </small>
                    <AdoptionDetails separate={round === "standard" && s.state === "done" &&
                        (s.agent_dispatch || !!b.model.final_keys?.includes(`alert-${c.id}-${s.generation}`)) &&
                        i === s.turns.length - 1}>
                      {t.advice
                        ? <InvestigationBrief conclusion={t.answer} advice={t.advice}/>
                        : <AnswerText text={s.runtime?.startsWith("OpenCode") ? t.answer : tw(t.answer)}/>}
                    </AdoptionDetails>
                    {b.model.enabled &&
                      s.draft && c.contact?.next == null && !c.review?.at &&
                      t === lastInvestigation(s.turns) &&
                      !c.changed &&
                      s.state === "done" && (
                        <div className="proposal">
                          <b>建議回覆</b>
                          <p>{tw(s.draft)}</p>
                        </div>
                      )}
                    {advanced && i === s.turns.length - 1 && s.state === "done" && s.runtime?.startsWith("OpenCode") &&
                      <small data-tools="">{s.model} · 本輪工具紀錄　{s.events.join("、") || "未取得工具事件"}</small>}
                    <Evidence
                      expanded={!t.advice && i === s.turns.length - 1}
                      raw={!!t.advice}
                      rows={t.evidence}
                    />
                  </article>
                ))}
                {s && (active || (s.state !== "done" && (s.events.length > 0 || s.partial))) && (
                  <article aria-live="polite">
                    <small>
                      {active
                        ? b.model.enabled
                          ? s.agent_dispatch
                            ? b.model.progress?.stale ? "來源已變更，請核對最新資料"
                              : b.model.progress ? "AI 正在核對來源…" : "主 Agent 正在安排調查…"
                            : c.alert && investigation ? "正在核對監控狀態…" : "平台正在彙整來源…"
                          : "串流回覆 · " + s.budget + " 秒預算"
                        : "未完成 · 以下為部分結果"}
                      　{b.model.sent?.automatic && b.model.sent.cases?.[0] === c.id ? "自動初查" : s.question}
                    </small>
                    {s.events.map((e, i) => (
                      <p className="evidence" key={i}>
                        {e}
                      </p>
                    ))}
                    <p>
                      {s.partial}
                      {active ? " ▌" : ""}
                    </p>
                  </article>
                )}
                {c.comparison && <p className="warning">{c.comparison}</p>}
              </section>
            </div>
            <div className="compose">
              {active ? <>
                <button onClick={() => b.model.enabled && round === "standard"
                  ? act("cancel_standard", c.id, String(s.generation))
                  : act("cancel", c.id, round)}>
                  取消調查
                </button>
                {(s.agent_dispatch || (c.alert && investigation)) && <small>　{cancelDispatchHint}</small>}
              </> : (b.model.company || investigation) && round === "personal" ? (
                <button onClick={() => setRound("standard")}>{c.alert ? "回到告警調查" : "回到 Ticket 調查"}</button>
              ) : !c.closed && canResumeDetail(c) && <>
                {investigation && <small className="dispatchHint" role="status">
                  {investigation.reason ?? (advanced ? "主 Agent · " + investigation.provider + " · 可留白或輸入調查重點"
                    : "可直接送查，或輸入想確認的問題。")}
                </small>}
                <form onSubmit={submit}>
                  <input
                    aria-label={"調查 " + c.id}
                    placeholder="輸入問題，請勿貼入敏感資料"
                    maxLength={900}
                    disabled={submitting}
                    value={q}
                    onChange={(e) => changeDraft({id:c.id,round,value:{text:e.target.value}})}
                  />
                  <button className="primary" disabled={submitting || !!investigation?.reason}
                    data-investigate={investigation ? c.id : undefined}>{submitLabel}</button>
                </form>
              </>}
            </div>
          </div>
        )}
        {tab === "關聯與回覆" && (
          <aside className="scroll">
            {(advanced || c.related || c.signal || c.alert) && <section>
              <h3>關聯事件</h3>
              {c.signal && <>
                <p>{c.signal.origin} · {c.service} · {c.env} · {c.signal.symptom}</p>
                {Object.values(b.cases).filter(v => v.id !== c.id && v.signal?.owner === c.signal?.owner).map(v =>
                  <button key={v.id} onClick={()=>open(v.id)}>{v.signal?.origin} · {v.id} · {v.closed ? "已結束" : "未結束"} ↗</button>)}
              </>}
              {b.cases[c.related] && <p>已確認關聯，各案的調查紀錄仍分開。</p>}
              {c.alert &&
                Object.values(b.cases)
                  .filter((t) => t.related === c.id)
                  .map((t) => (
                    <button key={t.id} onClick={() => open(t.id)}>
                      已關聯 {t.id}
                    </button>
                  ))}
              {c.alert ? (
                <div>
                  {c.sources.length
                    ? c.sources.map((s) => (
                        <details key={s}>
                          <summary>
                            {s} · 最後有效 {clock(b.source_times[s])}
                          </summary>
                          來源事件 {c.id} · 服務 {c.service} · 首次觸發{" "}
                          {clock(c.opened)}
                        </details>
                      ))
                    : "事件已恢復"}
                </div>
              ) : c.related ? (
                <button onClick={() => open(c.related)}>{c.related}</button>
              ) : (
                !c.closed &&
                Object.values(b.cases)
                  .filter(
                    (a) =>
                      a.alert &&
                      !a.closed &&
                      a.env === c.env &&
                      a.service === c.service,
                  )
                  .map((a) => (
                    <button
                      key={a.id}
                      onClick={() => act("related", c.id, a.id)}
                    >
                      確認關聯 {a.id}
                    </button>
                  ))
              )}
            </section>}
            {handback && <section>
              <h3>回覆 User</h3>
              <p role="status"><strong>{handback.label}</strong>　{handback.reason}</p>
              {c.contact?.next == null && !c.reply_base && !c.closed &&
                <p>請在值班對話核對影響和草稿，確認後到 Jira 公開回覆 User，再回來設定提醒。</p>}
              <small>ADE 不會代為送出、轉單或結案。若已公開回覆，請勿重複貼文。</small>
            </section>}
            {!c.alert && !b.model.company && (
              <section>
                <h3>記錄你實際送出的回覆</h3>
                <input
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="補登已送出的回覆"
                />
                <button
                  disabled={!reply.trim()}
                  onClick={async () => {
                    if (await act("reply", c.id, reply)) setReply("");
                  }}
                >
                  補登回覆
                </button>
                {advanced && <>
                <p>人工更正採用判定</p>
                {["Adopt", "Modify", "Reject"].map((v) => (
                  <button key={v} onClick={() => act("correction", c.id, v)}>
                    {v}
                  </button>
                ))}
                {c.closed && (
                  <p>
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!ready}
                        onChange={(e) => check(e.target.checked)}
                      />
                      清除已完整回傳的本機副本
                    </label>
                    <button
                      disabled={!ready || !checked}
                      onClick={() => act("clear", c.id)}
                    >
                      確認清除
                    </button>
                  </p>
                )}
                </>}
              </section>
            )}
          </aside>
        )}
      </div>
    </>
  );
}
function Notifications({ act, enabled }: { act: Action; enabled: boolean }) {
  const [status, setStatus] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    const update = async () => {
      const result = await call<number>("notification_status");
      if (!stop) setStatus(result);
    };
    void update();
    const timer = setInterval(update, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [enabled]);
  return (
    <div>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          onChange={() => act("native")}
        />{" "}
        桌面通知
      </label>
      <p>
        <small>
          {enabled
            ? [
                "檢查中",
                "等待系統授權",
                "桌面會顯示通知類別和件數，案件內容只在程式內顯示。",
                "請到系統設定的「通知」允許 Oncall ADE 傳送通知。",
                "系統無法送出通知",
                "請從支援桌面通知的應用程式啟動",
                "已啟用，請在桌面通知設定確認是否允許顯示。",
                "找不到 notify-send，請安裝 libnotify-bin。",
              ][status]
            : "目前只在程式裡通知你。開啟後，切到其他視窗也能看到提醒。"}
        </small>
      </p>
    </div>
  );
}
function History({ latest }: { latest: Board["history"] }) {
  const [rows, setRows] = useState<Board["history"]>(),
    [id, input] = useState(""),
    [filter, select] = useState(""),
    [error, setError] = useState("");
  const visible = rows ?? latest;
  async function load(key: string, before?: number) {
    try {
      const page = await call<Board["history"]>("history_page", {
        id: key || null,
        before: before ?? null,
      });
      setError("");
      select(key);
      setRows(before ? [...visible, ...page] : page);
    } catch {
      setError("無法讀取本機歷史");
    }
  }
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(id.trim());
        }}
      >
        <input
          placeholder="輸入完整案件或事件 ID"
          value={id}
          onChange={(e) => input(e.target.value)}
        />
        <button>查詢本機歷史</button>
        <button
          type="button"
          onClick={() => {
            input("");
            select("");
            setRows(undefined);
            setError("");
          }}
        >
          回到最新
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!visible.length && <p>沒有符合的歷史紀錄</p>}
      {visible.map((r) => (
        <details key={r.local_seq}>
          <summary>
            {r.id} · {r.kind} · {clock(r.time)}
          </summary>
          <pre>{JSON.stringify(r.data, null, 2)}</pre>
        </details>
      ))}
      {visible.length > 0 && visible.length % 50 === 0 && (
        <button onClick={() => load(filter, visible.at(-1)?.local_seq)}>
          載入更早 50 筆
        </button>
      )}
    </>
  );
}
type Watch = {
  threshold: number;
  minutes: number;
  next: number;
  triggered: number | null;
  recovered: number | null;
  finding: string;
  blocked: boolean;
  gap: boolean;
  samples: {
    queue: number;
    free: number;
    offline: number;
    wait: number;
    at: number;
    valid: boolean;
  }[];
};
function Overview({
  board: b,
  act,
  open,
}: {
  board: Board;
  act: Action;
  open: (id: string) => void;
}) {
  const w = b.watch,
    running = !!w.next,
    n = w.samples.length,
    last = w.samples[n - 1],
    high = w.triggered != null,
    recovered = w.recovered != null;
  const level = w.threshold || 30,
    scale = Math.max(80, level * 1.2);
  const state = !last
    ? "等待資料"
    : !last.valid
      ? "資料未知"
      : recovered
        ? "已恢復"
        : high
          ? "已觸發"
          : !running
            ? "已結束"
            : last.queue > level
              ? "確認中"
              : "門檻內";
  const active = Object.values(b.cases).filter((c) => !c.closed);
  const samples = w.samples;
  const result = !n
    ? "尚未收到 Runner Queue 的取樣資料。"
    : !last.valid
      ? "缺少有效樣本，無法確認狀態。連續計時已中斷。"
      : recovered
        ? "連續兩筆樣本回到門檻內。佇列已回落，原因仍需查證。"
        : high
          ? running
            ? "已觸發一次，繼續觀察佇列是否回落。"
            : "觀察結束，尚未確認恢復。"
          : !running
            ? "觀察結束，未達觸發條件。"
            : last.queue > level
              ? "已超過門檻，等待更多樣本確認。"
              : "持續取樣中，尚未觸發調查。";
  return (
    <div className="overview">
      <div className="watchHead">
        <div>
          <small>值班總覽　/　單人 Sprint</small>
          <h1>主動巡檢</h1>
        </div>
        <span>{b.config.auto ? "自動調查" : "手動調查"}</span>
      </div>
      <div className="watchGrid">
        <section className="runner">
          <div className="watchHead">
            <h2>Runner Queue</h2>
            <b
              className={
                state === "門檻內" || state === "已恢復" ? "good" : "watchState"
              }
            >
              {state}
            </b>
          </div>
          <div className="metrics">
            {[
              ["排隊工作", last?.queue],
              ["可用台數", last?.free],
              ["離線台數", last?.offline],
              ["最久等待", last?.wait],
            ].map(([label, v], i) => (
              <div key={label}>
                <small>{label}</small>
                <strong>
                  {last?.valid ? v : "—"}
                  {i === 3 && last?.valid && <small> 分</small>}
                </strong>
              </div>
            ))}
          </div>
          {n > 0 && (
            <>
              <div className="bars" aria-label="每五分鐘排隊工作數">
                <div
                  className="rule"
                  style={{ bottom: (level / scale) * 100 + "%" }}
                >
                  <small>門檻 {level}</small>
                </div>
                {Array.from({ length: 10 }, (_, i) => {
                  const s = samples[i];
                  return (
                    <div key={i} className="slot">
                      {s?.valid ? (
                        <i
                          className={s.queue > level ? "over" : ""}
                          style={{ height: (s.queue / scale) * 100 + "%" }}
                        >
                          <b>{s.queue}</b>
                        </i>
                      ) : (
                        <small>{s ? "缺" : "·"}</small>
                      )}
                      <small>+{i * 5}</small>
                    </div>
                  );
                })}
              </div>
              <div className="watchHead">
                <small>取樣時間軸</small>
                <small>
                  {last && clock(last.at) + " · "}
                  {n}/10 筆
                </small>
              </div>
            </>
          )}
          <p role="status">{result}</p>
        </section>
        <section className="timeline">
          <h3>調查進度</h3>
          {w.finding ? (
            <p className="finding">
              <b>查證結果</b>
              <br />
              {tw(w.finding)}
            </p>
          ) : (
            <p>
              {w.blocked
                ? "觸發時 AI 不可用，未產生分析。"
                : high
                  ? "本輪尚無查證結果。"
                  : "巡檢只讀取數據。達到條件才啟動查證。"}
            </p>
          )}
          {running && high && !recovered && !w.finding && (
            <button
              disabled={!last.valid || !b.config.ai}
              onClick={() => act("watch_check")}
            >
              手動查證
            </button>
          )}
          {samples
            .map((s, i) => (
              <div className="event" key={i}>
                <small>+{i * 5} 分</small>
                <span>
                  {!s.valid
                    ? "取樣中斷"
                    : w.triggered === i
                      ? "持續超標 · 觸發"
                      : w.recovered === i
                        ? "確認恢復"
                        : "排隊 " + s.queue + " · 離線 " + s.offline}
                </span>
              </div>
            ))
            .reverse()}
        </section>
      </div>
      <section className="other">
        <div className="watchHead">
          <h3>正式告警與 Jira</h3>
        </div>
        {active
          .sort((a, b) => b.severity - a.severity)
          .slice(0, 4)
          .map((c) => (
            <button key={c.id} onClick={() => open(c.id)}>
              <small>{c.alert ? "監控" : c.id}</small>
              <span>{c.title}</span>
              <small>{c.sessions.standard?.issue?.received ? "回覆已收到" : states[c.sessions.standard?.state] || "待調查"}　›</small>
            </button>
          ))}
        {!active.length && <p>目前沒有未結事件或待辦，請一併核對來源狀態。</p>}
      </section>
      <small>
        {isMac
          ? "關閉視窗後仍在背景巡檢。點 Dock 圖示返回，⌘Q 結束程式。"
          : "關閉視窗會最小化並繼續巡檢。從工作列返回，Ctrl+Q 結束程式。"}
        電腦休眠或離線期間無法保證取樣。
      </small>
    </div>
  );
}

function App() {
  const requests = useRequests();
  const updates = useUpdates();
  const chatSearch = React.useRef<HTMLButtonElement>(null);
  const [changingDisplay, setChangingDisplay] = useState(false);
  const [bucket, pick] = useState("全部待辦"),
    searchBox = React.useRef<HTMLInputElement>(null);
  const [workspace, setWorkspace] = useState<Workspace>(),
    [err, error] = useState(""),
    [route, go] = useState<string | DetailVisit>("值班對話"),
    [resultSlot, setResultSlot] = useState<HTMLSpanElement | null>(null),
    [id, select] = useState(""),
    [filter, team] = useState("全部"),
    [env, setEnv] = useState("全部"),
    [keyword, search] = useState("");
  const b = workspace?.board;
  const changeDraft = (edit: DraftEdit) => {
    const origin = b?.cases[edit.id];
    setWorkspace(old => {
      if (!old) return old;
      const drafts = editDraft(old.drafts, old.board, origin, edit);
      return drafts === old.drafts ? old : {...old,drafts};
    });
  };
  const native = useOpenCode(b);
  const [nativeEntry, enterNative] = useState<{id: string}>();
  const visit = typeof route === "string" ? undefined : route;
  const page = typeof route === "string" ? route : route.returning ? "值班首頁" : "值班對話";
  React.useLayoutEffect(() => {
    if (!visit?.returning) return;
    visit.restore();
    go("值班首頁");
  }, [visit]);
  const changeQuestions = React.useCallback((event?:QuestionEvent) => {
    if (event) setWorkspace(old => old && {...old, questions:updateQuestions(old.board,old.questions,event)});
  }, []);
  const changeView = React.useCallback((update: (view:ViewedInvestigations) => ViewedInvestigations) => {
    setWorkspace(old => {
      if (!old) return old;
      const view = update(old.view);
      return view === old.view ? old : {...old, view};
    });
  }, []);
  // Ignore reads issued before a more recent action response. An older
  // snapshot must not remove the reference to a newly accepted investigation.
  const lastResponse = React.useRef(0);
  const dispatchLock = React.useRef(false);
  const act: Action = async (op, id = "", value = "") => {
    const dispatch = op === "investigate" || op === "ask_shift" ||
      (op === "standard" && !!b?.model.cloud_chat && !!b.cases[id]?.alert && !!ticketOpenCode(b)) ||
      (b?.model.cloud_chat && ["ask_case", "ask_retry", "agent"].includes(op));
    if (dispatch && dispatchLock.current) return false;
    if (dispatch) dispatchLock.current = true;
    const before = lastResponse.current;
    const atClick = b?.model.question_links?.active;
    try {
      const data = await call<Board>("action", { op, id, value });
      if (op === "read" && before !== lastResponse.current) return true;
      lastResponse.current++;
      setWorkspace(old => receiveWorkspace(old, data, op, atClick));
      if (op !== "read") error("");
      return true;
    } catch (e) {
      error(String(e));
      return false;
    } finally {
      if (dispatch) dispatchLock.current = false;
    }
  };
  useEffect(() => {
    void act("read");
    const h = setInterval(() => act("read"), 400);
    return () => clearInterval(h);
  }, []);
  const lastRead = React.useRef("");
  const latest = b?.notices.join("|") || "";
  if (page === "值班對話") lastRead.current = latest;
  const selectCase = (key:string) => {
    enterNative(undefined);
    if (b) changeQuestions(otherCase(b,key));
    select(key);
  };
  const open = (key: string) => {
    search("");
    team("全部");
    setEnv("全部");
    pick(b?.cases[key]?.closed ? "已結束" : "全部待辦");
    selectCase(key);
    go("值班首頁");
  };
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !(e.metaKey || e.ctrlKey)) return;
      if (!isMac && e.ctrlKey && e.key === "q") {
        e.preventDefault();
        void call("quit_desktop");
        return;
      }
      if (document.querySelector("dialog.reminderDialog[open], dialog.replyCommentDialog[open]")) return;
      if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (page === "值班對話" && chatSearch.current) {
          chatSearch.current.click();
          return;
        }
        go("值班首頁");
        requestAnimationFrame(() => searchBox.current?.focus());
      }
      if (e.key === ",") {
        e.preventDefault();
        go("設定");
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [page]);
  if (!b) return <section>{err || "載入本機資料…"}</section>;
  const advanced = b.config.advanced_ui;
  const assignments = companyAssignments(b);
  const ticketAI = ticketOpenCode(b);
  const uncertain = assignments && !assignments.ready;
  const cfg = b.config,
    cases = Object.values(b.cases),
    matches = (c: Item) =>
      (!advanced || filter === "全部" || c.team === filter) &&
      (!advanced || env === "全部" || c.env === env) &&
      (c.id + c.title + c.service)
        .toLowerCase()
        .includes(keyword.trim().toLowerCase());
  const unreadAway = b.model.enabled && page !== "值班對話" ? cases.filter(unreadCase).length : 0;
  const active = cases.filter((c) => !c.closed),
    tickets = active.filter((c) => !c.alert),
    alerts = active
      .filter((c) => c.alert)
      .sort((a, b) => b.severity - a.severity || a.opened - b.opened),
    urgent = alerts[0],
    critical = alerts.filter((c) => c.severity === 3),
    blocked = active.filter((c) =>
      Object.values(c.sessions).some((s) =>
        ["timeout", "interrupted", "blocked"].includes(s.state) && !s.issue?.received,
      ),
    ),
    filtered = !!keyword.trim() || (advanced && (filter !== "全部" || env !== "全部")),
    m = b.report?.metrics;
  const ticketGroup = assignments ? "Jira Ticket" : b.unified ? "來源待辦" : "Jira 待辦";
  const groups = [
    ["全部待辦", Inbox, [...tickets, ...alerts]],
    [ticketGroup, Ticket, tickets],
    ["監控事件", Radio, alerts],
    ["查證受阻", MessagesSquare, blocked],
    ["已結束", Archive, cases.filter((c) => c.closed)],
  ] as const;
  const list = groups.find(([k]) => k === bucket)![2].filter(matches),
    current = list.find((c) => c.id === id) ?? list[0],
    inbox = page === "值班首頁",
    keepInbox = inbox || !!visit;
  // Discard a lost destination before painting, even on the render where
  // the user requests a return. A later reassignment cannot revive it.
  if (visit && (!cfg.onboarded || !canResumeDetail(current, visit.origin))) {
    go("值班對話");
    return null;
  }
  const detailShortcut = inbox && resultSlot && current && canResumeDetail(current)
    ? {slot:resultSlot, ticket:current, open:() => {
        const host = resultSlot.closest<HTMLElement>(".workspace");
        if (!host) return;
        select(current.id);
        go(rememberDetail(current, host));
      }}
    : undefined;
  async function changeDisplay(enabled: boolean) {
    if (changingDisplay) return;
    setChangingDisplay(true);
    try {
      if (await act("advanced_ui", "", String(enabled)) && !enabled) {
        team("全部");
        setEnv("全部");
        if (bucket !== "監控事件") pick("全部待辦");
      }
    } finally {
      setChangingDisplay(false);
    }
  }
  const render = (c: Item) => (
    <button
      key={c.id}
      className={c.severity === 3 && !c.closed ? "ticket critical" : "ticket"}
      aria-current={inbox && current === c}
      onClick={() => (inbox ? selectCase(c.id) : open(c.id))}
    >
      <div>
        {c.alert ? <Radio size={14} color="#df812a" /> : <Ticket size={14} />}
        {c.id}
        <small>{clock(c.opened)}</small>
      </div>
      <h3>{c.title}</h3>
      <small>
        {c.service} · {c.env} · {c.team}
        {(workspace.drafts.standard.has(c.id) || (advanced && workspace.drafts.personal.has(c.id))) &&
          " · 有追問草稿"}
      </small>
      {advanced && !c.unlisted && native.records[c.id] && <div><small className="ocTicket">
        {b.model.company ? "過往 OpenCode" : "OpenCode"} · {openCodeStatus(native.records[c.id])}
      </small></div>}
      <div>
        <small>
          {!advanced && b.model.enabled ? shiftLabels[shiftCard(b,c,Math.floor(Date.now()/1000)).status] :
            initialTicketLabel(b, c) ?? (c.closed ? "已結束" : c.changed ? "有更新"
            : c.prompt?.kind === "review" && c.sessions.standard?.state === "done" ? "待人工覆核"
            : c.sessions.standard?.issue?.received ? "回覆已收到" : states[c.sessions.standard?.state] || (native.records[c.id] && !b.model.company ? "" : "待調查"))}
        </small>
        {c.alert && (
          <b>
            {c.closed
              ? "已恢復"
              : c.severity === 3
                ? "嚴重"
                : c.severity
                  ? "告警"
                  : "未知"}
          </b>
        )}
        {c.related && <small>↔ {c.related}</small>}
      </div>
    </button>
  );
  const kumaPanel = b.kuma && (
    <section>
      <h2>{b.unified ? "多來源主動巡檢" : "Uptime Kuma · 主動巡檢"}</h2>
      {b.unified && <>
        <p>Grafana · {b.source_checks.Grafana || "尚未取得樣本"}</p>
        <p>Jira · {b.jira_error || clock(b.jira_at)}　GitLab · {clock(b.source_times.GitLab)}　Harbor · {clock(b.source_times.Harbor)}</p>
        {b.source_checks.observations && <p role="status">{b.source_checks.observations}</p>}
        <h3>Uptime Kuma</h3>
      </>}
      <p>每 {b.kuma.interval} 秒讀取一次 · 上次取得資料 {clock(b.sample)}</p>
      {b.monitor_error && <p role="status">{b.monitor_error}</p>}
      {Object.entries(b.kuma.monitors).map(([key, monitor]) => (
        <div className="sourceRow" key={key}>
          <span>#{key}　{monitor.name}</span>
          <strong>{monitor.up == null ? "未知" : monitor.up ? "正常" : "異常"}</strong>
          {monitor.active && <button onClick={() => open(monitor.active!)}>{monitor.active} ↗</button>}
        </div>
      ))}
      <p>資料來自本機監控指標，無法確認每次心跳的時間。巡檢只讀取來源資料，不使用模型。</p>
    </section>
  );
  const status = (
    <section>
      <h2>連線狀態</h2>
      {b.model.enabled && (
        <div className="sourceRow">
          <b>{b.model.cloud_chat ? ticketAI?.provider ?? "OpenCode" : "平台 · 來源摘要"}</b>
          <small>{b.model.status}</small>
        </div>
      )}
      {cfg.jira === "preview" && !b.kuma && (
        <p>工單和監控使用本機範例，不會寫入公司系統。</p>
      )}
      {assignments ? <>
        <AssignmentStatus status={assignments}/>
        <p>{assignments.state === "unconfigured"
          ? "請在公司設定中指定唯讀清單工具。單次查證不會匯入工單。"
          : "自動同步指派給你的未結工單。工作總覽的「重新列出」只更新本機清單順序。"}</p>
      </> : <div className="sourceRow">
        <span>Jira · {b.jira_error || (b.jira_at ? "已更新" : "未連線")}</span>
        <small>{b.jira_at ? clock(b.jira_at) : "還沒有工單資料"}</small>
      </div>}
      <div className="sourceRow">
        <span>
          監控 · {b.monitor_error || (b.sample ? "已更新" : "未連線")}
        </span>
        <small>{b.sample ? clock(b.sample) : "還沒有監控資料"}</small>
      </div>
      {Object.entries(b.source_times).map(([name, t]) => (
        <div className="sourceRow" key={name}>
          <span>{name}</span>
          <small>上次收到資料　{clock(t)}</small>
        </div>
      ))}
    </section>
  );
  const teams = (
    <label>
      值班團隊
      <select
        value={cfg.team}
        onChange={(e) => act("team", "", e.target.value)}
      >
        <option>平台</option>
        <option>交付</option>
      </select>
    </label>
  );
  return (
    <>
      <div className="shell" data-display={advanced ? "advanced" : "simple"}>
        <nav className="sidebar">
          <h2>
            <Activity /> Oncall ADE
          </h2>
          <button
            disabled={!cfg.onboarded}
            className={page === "值班對話" ? "active" : ""}
            onClick={() => { if (page !== "值班對話") go("值班對話"); }}
          >
            <MessagesSquare size={17} />
            值班對話
            {requests.count > 0 && page !== "值班對話" ? (
              <small>{requests.count} 待答</small>
            ) : unreadAway > 0 ? (
              <small aria-label={unreadAway + " 筆未讀"}>{unreadAway > 99 ? "99+" : unreadAway} 未讀</small>
            ) : (
              latest !== lastRead.current && <small>新訊息</small>
            )}
          </button>
          {(advanced || page === "主動巡檢" || (b.watch.triggered != null && b.watch.recovered == null)) && <button
            disabled={!cfg.onboarded}
            className={page === "主動巡檢" ? "active" : ""}
            onClick={() => go("主動巡檢")}
          >
            <Activity size={17} />
            主動巡檢
            <small
              className={
                b.watch.triggered != null && b.watch.recovered == null
                  ? "attention"
                  : ""
              }
            >
              {b.kuma ? (b.unknown ? "待確認" : "執行中") : b.watch.triggered != null && b.watch.recovered == null
                ? "待確認"
                : b.watch.next
                  ? "執行中"
                  : ""}
            </small>
          </button>}
          {advanced && <small>所有團隊</small>}
          {groups.map(([k, Icon, items]) => (advanced || k === "全部待辦" || k === "監控事件" ||
            (inbox && k === bucket)) && (
            <button
              disabled={!cfg.onboarded}
              key={k}
              className={inbox && bucket === k ? "active" : ""}
              onClick={() => {
                search("");
                team("全部");
                setEnv("全部");
                pick(k);
                go("值班首頁");
              }}
            >
              <Icon size={17} />
              {k}
              <small
                className={k === "查證受阻" && items.length ? "attention" : ""}
              >
                {uncertain && (k === "全部待辦" || k === ticketGroup)
                  ? items.length ? "已知 " + items.length : "待確認"
                  : items.length}
              </small>
            </button>
          ))}
          {advanced && <small>紀錄</small>}
          {(
            [
              ["通知與來源", Bell],
              ["歷史與評估", Recent],
              ["設定", Settings],
            ] as const
          ).map(([k, Icon]) => (advanced || k === "設定" || k === page) && (
            <button
              key={k}
              data-page={k}
              disabled={!cfg.onboarded}
              className={page === k ? "active" : ""}
              onClick={() => go(k)}
            >
              <Icon size={17} />
              {k}
              {k === "設定" && <UpdateBadge updates={updates}/>}
            </button>
          ))}
          <footer>
            <b>{cfg.team} · 值班</b>
            <br />
            {assignments ? <span className={uncertain ? "attention" : ""}>
              {uncertain ? assignments.title : "公司工單　" + clock(assignments.at)}
            </span> : <span className={b.jira_error ? "attention" : ""}>
              Jira　
              {b.jira_error
                ? "同步異常"
                : b.jira_at
                  ? clock(b.jira_at)
                  : "未連線"}
            </span>}
            <br />
            <span className={b.monitor_error || b.unknown ? "attention" : ""}>
              監控　
              {b.unknown
                ? "未知"
                : b.monitor_error
                  ? "資料不全"
                  : b.sample
                    ? clock(b.sample)
                    : "未連線"}
            </span>
          </footer>
        </nav>
        <main>
          {cfg.onboarded && page !== "值班對話" && (
            <div className="priority" aria-label="全局監控">
              {urgent ? (
                <button
                  className={
                    critical.length
                      ? "critical"
                      : urgent.severity
                        ? "alert"
                        : "gap"
                  }
                  onClick={() => open(urgent.id)}
                  title={urgent.title}
                >
                  <Radio size={17} />
                  <b>
                    {critical.length
                      ? "嚴重 " + critical.length + " 件"
                      : urgent.severity
                        ? "告警"
                        : "狀態未知"}
                  </b>
                  <span>
                    {urgent.env} / {urgent.service}　{urgent.title}
                  </span>
                  <small>
                    已開啟{" "}
                    {Math.max(
                      0,
                      Math.floor((Date.now() / 1000 - urgent.opened) / 60),
                    )}{" "}
                    分鐘
                  </small>
                </button>
              ) : (
                <span>
                  {b.monitor_error || b.unknown || !b.sample
                    ? "監控資料待確認"
                    : "監控範圍內未見正式告警"}
                </span>
              )}
              <button
                onClick={() => {
                  search("");
                  team("全部");
                  setEnv("全部");
                  pick("監控事件");
                  go("值班首頁");
                }}
              >
                全部事件 {alerts.length} ›
              </button>
            </div>
          )}
          {cfg.onboarded && assignments && inbox && <AssignmentStatus status={assignments}/>}
          {cfg.onboarded && ((!assignments && b.jira_error) || b.monitor_error) && (
            <div className="warning">
              {!assignments && b.jira_error} {b.monitor_error} {b.unknown ? "· 狀態未知" : ""}
            </div>
          )}
          {err && (
            <p role="alert" className="warning">
              {err}
            </p>
          )}
          {cfg.onboarded && (
            <div
              className="chatPane"
              style={{ display: page === "值班對話" ? "flex" : "none" }}
            >
              <AgentChat
                native={native}
                openNative={id => { open(id); enterNative({id}); }}
                searchButton={chatSearch}
                sources={() => go("通知與來源")}
                requests={requests}
                visible={page === "值班對話"}
                workspace={workspace}
                changeDraft={changeDraft}
                changeView={changeView}
                changeQuestions={changeQuestions}
                detailShortcut={detailShortcut}
                returnToDetail={visit && !visit.returning &&
                  <button type="button" className="returnToDetail" title={"回到 " + visit.origin.id}
                    onClick={() => go({...visit,returning:true})}>
                    ← 回到 {visit.origin.id}
                  </button>}
                act={act}
                open={open}
                watch={() => go("主動巡檢")}
              />
            </div>
          )}
          <div
            style={
              cfg.onboarded && page === "值班對話"
                ? { display: "none" }
                : undefined
            }
            className={cfg.onboarded && keepInbox ? "workspace" : "pane scroll"}
          >
            {page === "主動巡檢" ? (
              kumaPanel ?? (assignments ? status : <Overview board={b} act={act} open={open} />)
            ) : page === "設定" ? (
              <div className="preferences">
                <SafeDiagnostics/>
                <section className="displaySettings">
                  <h2>工作區設定</h2>
                  <label>
                    顯示進階功能
                    <input type="checkbox" className="advancedUI" checked={advanced}
                      disabled={changingDisplay} aria-describedby="displayHelp"
                      onChange={e => void changeDisplay(e.currentTarget.checked)}/>
                  </label>
                  <small id="displayHelp">開啟後顯示排程、更多指令、篩選和歷史紀錄。切換畫面不會停止巡檢或調查。</small>
                  {b.model.enabled && (
                    <div className="setting">
                      <label>對話模式
                        <select className="chatModel" aria-label="對話模式"
                          disabled={!!b.model.question || !!b.model.queued.length || !!b.model.executing || native.running}
                          value={b.model.cloud_chat ? "opencode" : "platform"}
                          onChange={e => void act("chat_model", "", e.target.value)}>
                          <option value="platform">來源摘要（無模型）</option>
                          <option value="opencode">{ticketAI?.provider ?? "OpenCode"}</option>
                        </select>
                      </label>
                      <small>{b.model.company
                        ? "AI 分析依 OpenCode 設定傳送問題、案件摘要與證據。工作清單和狀態查詢直接讀取本機資料。"
                        : "AI 分析會依 OpenCode 設定傳送問題、案件摘要與證據，可能使用模型額度。範例 Ticket 僅在你要求時送查。"}
                        {" "}此選擇只適用本次啟動。</small>
                    </div>
                  )}
                  {!isMac && (
                    <p>
                      <button onClick={() => void call("quit_desktop")}>
                        結束程式並停止巡檢
                      </button>
                    </p>
                  )}
                  {b.kuma ? <p>{b.unified ? "多來源主動巡檢" : "Uptime Kuma 主動巡檢"} · 讀取監控指標不使用模型</p>
                    : !assignments && teams}
                  <div className="setting">
                    <Notifications enabled={cfg.native} act={act} />
                    {b.model.enabled && <>
                      <label>
                        <input className="notifyCompleted" type="checkbox" checked={cfg.notify_completed}
                          onChange={e => void act("notify_completed","",String(e.target.checked))}/>
                        桌面也通知一般查證完成
                      </label>
                      <small>收到新單、嚴重告警、服務恢復或需要你確認時，桌面會提醒你。一般調查結果會留在對話裡。</small>
                    </>}
                  </div>
                  <div className="setting">
                    <label>
                      <input type="checkbox" checked={cfg.auto} onChange={() => act("auto")}/>{" "}
                      {assignments ? (b.kuma ? "Ticket 自動初查與告警自動調查" : "Ticket 自動初查")
                        : b.kuma ? "告警自動調查" : b.model.enabled ? "自動整理範例來源" : "自動調查"}
                    </label>
                    <small>
                      {b.model.enabled && !assignments && !b.kuma
                        ? "只在本機整理範例 Ticket 與告警的來源摘要，不會自動送至 OpenCode。"
                        : ticketAI?.hint ?? (cfg.auto
                        ? "收到派單或告警時，Agent 會主動查詢並在對話裡回報。"
                        : "可從值班對話或案件詳情手動調查。")}
                      {assignments && b.kuma && cfg.auto && b.model.cloud_chat &&
                        !ticketAI?.paused && " 新的 Uptime Kuma 告警也會自動調查。"}
                    </small>
                  </div>
                  {advanced && cfg.jira === "preview" && !b.kuma && (
                    <PreviewTools board={b} pending={requests.count} go={go} />
                  )}{" "}
                </section>
                {b.model.enabled && <OpenCodeSettings client={native} board={b}/>}
                <UpdateCenter updates={updates} board={b} nativeRunning={native.running}/>
                {(advanced || b.jira_error || b.monitor_error || uncertain || b.unknown) && status}
              </div>
            ) : page === "歷史與評估" ? (
              <>
                <h1>歷史與評估</h1>
                <section>
                  {m ? (
                    <>
                      <h3>
                        採用率 {pct(m.adoption)}　正確率 {pct(m.correctness)}
                      </h3>
                      共 {m.count} 件 · 未評價 {m.unrated} · 正確性待確認{" "}
                      {m.pending}
                      <pre>{JSON.stringify(b.report?.scores, null, 2)}</pre>
                      <details>
                        <summary>查看重算歷程</summary>
                        <pre>
                          {JSON.stringify(b.report?.revisions, null, 2)}
                        </pre>
                      </details>
                    </>
                  ) : (
                    <p>尚無評估結果。</p>
                  )}
                  <details>
                    <summary>最近本機稽核</summary>
                    <pre>{b.journal.join("\n")}</pre>
                  </details>
                  <p>
                    待回傳 {b.pending.length} 筆　{b.feedback_error}
                  </p>
                  <History latest={b.history} />
                </section>
                <h2>本機已結束</h2>
                {cases.filter((c) => c.closed).map(render)}
              </>
            ) : (
              <>
                {keepInbox ? (
                  <>
                    <div className="queue">
                      <header>
                        <b>
                          {bucket}
                          {filtered && " · " + list.length}
                        </b>
                        {filtered && (
                          <button
                            onClick={() => {
                              search("");
                              team("全部");
                              setEnv("全部");
                            }}
                          >
                            清除篩選
                          </button>
                        )}
                      </header>
                      <label className="search">
                        <Search size={15} />
                        <input
                          type="search"
                          ref={searchBox}
                          placeholder="搜尋單號、服務或標題"
                          value={keyword}
                          onChange={(e) => search(e.target.value)}
                        />
                        <small>{isMac ? "⌘F" : "Ctrl+F"}</small>
                      </label>
                      {advanced && <div className="filters">
                        <select
                          aria-label="團隊"
                          value={filter}
                          onChange={(e) => team(e.target.value)}
                        >
                          <option value="全部">所有團隊</option>
                          <option>平台</option>
                          <option>交付</option>
                        </select>
                        <select
                          aria-label="環境"
                          value={env}
                          onChange={(e) => setEnv(e.target.value)}
                        >
                          <option value="全部">所有環境</option>
                          <option>stage</option>
                        </select>
                      </div>}
                      <div
                        className="scroll"
                        onKeyDown={(e) => {
                          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                            e.preventDefault();
                            const i =
                              list.indexOf(current) +
                              (e.key === "ArrowUp" ? -1 : 1);
                            if (list[i]) {
                              selectCase(list[i].id);
                              e.currentTarget
                                .querySelectorAll("button")
                                [i].focus();
                            }
                          }
                        }}
                      >
                        {list.map(render)}
                        {!list.length && <p>{uncertain && (bucket === "全部待辦" || bucket === ticketGroup)
                          ? "目前可見的資料中無符合案件，公司工單仍待確認。" : "目前篩選範圍沒有案件"}</p>}
                      </div>
                    </div>
                    <div className="detail">
                      {current ? (
                        <Details
                          key={JSON.stringify([current.id, current.opened])}
                          item={current}
                          drafts={workspace.drafts}
                          changeDraft={changeDraft}
                          native={native}
                          nativeEntry={nativeEntry}
                          resultSlot={setResultSlot}
                          board={b}
                          act={act}
                          open={open}
                        />
                      ) : (
                        <p>請切換清單或調整篩選條件</p>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="preferences">
                    <ActivityFeed b={b} go={go} open={open} />
                    {status}
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

// Only the integration runner sets ADE_TEST_HOME. All writes go to its temporary DB.
void call<boolean>("testing").then(async (enabled) => {
  if (!enabled) return;
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 150; i++) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("Smoke timeout");
  };
  if (await call<boolean>("source_lab")) {
    const log = () =>
      document.querySelector<HTMLElement>(".messages")?.innerText ?? "";
    const steps = [
      ["付款 API · 正常", "有 2 件排隊"],
      ["Runner Queue · 超標", "有 42 件排隊"],
      ["付款 API · 服務中斷"],
      ["LAB-101 已派給你", "付款 API 探測失敗，正在確認"],
      ["查詢限流", "HTTP 429"],
      ["查詢恢復"],
      ["Runner Queue · 資料未知"],
      ["付款 API · 已恢復", "Runner Queue · 已回落", "有 3 件排隊"],
    ];
    for (const [i, labels] of steps.entries()) {
      await wait(() => labels.every((v) => log().includes(v)));
      if (i === 1 && log().includes("已派給你")) throw Error("unexpected Jira");
      if (i === 6 && log().includes("已回落")) throw Error("false recovery");
      if (i === 7 && log().split("已派給你").length !== 2)
        throw Error("duplicate assignment");
      await call("rendered", { step: i });
    }
    await call("smoke_done");
    return;
  }
  const find = (label: string) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.getClientRects().length > 0 && b.innerText.includes(label),
    );
  await wait(() => !!document.querySelector(".composer input"));
  const initial = await call<Board>("action", {
    op: "read",
    id: "",
    value: "",
  });
  if (initial.model.enabled) {
    const done = async (predicate: () => boolean | Promise<boolean>) => {
      for (let i = 0; i < 360; i++) {
        if (await predicate()) return;
        await new Promise((r) => setTimeout(r, 500));
      }
      throw Error("platform timeout");
    };
    const enterText = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", {bubbles: true}));
    };
    const readWorkspace = () => call<Board>("action",{op:"read",id:"",value:""});
    if (await call<boolean>("native_ui_test")) {
      try {
        if (!initial.model.company && !initial.model.cloud_chat) {
          const {setDisplay} = await import("./testDisplayMode");
          await setDisplay(true, wait);
        }
        const {testOpenCode} = await import("./testOpenCode");
        await testOpenCode(wait, readWorkspace, enterText);
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    const updateScenario = await call<string>("update_scenario");
    if (updateScenario) {
      try {
        const {testUpdates} = await import("./testUpdates");
        await testUpdates(updateScenario, initial, wait, done, readWorkspace, enterText);
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (initial.model.company) {
      try {
        const {testCompanyAssignments} = await import("./testCompanyAssignments");
        await testCompanyAssignments(initial, wait, readWorkspace, enterText, step => call<void>("rendered", {step}));
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    const {testDisplayMode, setDisplay} = await import("./testDisplayMode");
    if (initial.config.scenario === "shift-home") {
      try {
        const {testShiftHome} = await import("./testShiftHome");
        await testShiftHome(initial, wait, readWorkspace, enterText);
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (initial.config.scenario === "display-mode") {
      try {
        await testDisplayMode(initial, wait, readWorkspace, enterText);
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    // Exercise existing advanced controls through the same opt-in as a user.
    if (!initial.config.advanced_ui && initial.config.scenario !== "reply-tasks") await setDisplay(true, wait);
    if (["detail-result","detail-result-baseline"].includes(initial.config.scenario)) {
      try {
        await call("action", {op:"chat_model", id:"", value:"opencode"});
        const {testDetailResult} = await import("./testDetailResult");
        await testDetailResult(initial, wait, readWorkspace, enterText, done, step => call<void>("rendered", {step}));
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (["interrupted-command","interrupted-case","interrupted-rejected","interrupted-reopen"].includes(initial.config.scenario)) {
      try {
        if (initial.config.scenario !== "interrupted-reopen")
          await call("action", {op:"chat_model", id:"", value:"opencode"});
        const {testInterruptedQuestion} = await import("./testInterruptedQuestion");
        await testInterruptedQuestion(initial, wait, readWorkspace, enterText, done, step => call<void>("rendered", {step}));
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (["question-return", "question-return-reopen", "question-queue", "question-queue-away", "question-queue-detail"].includes(initial.config.scenario)) {
      try {
        if (initial.config.scenario === "question-return")
          await call("action", {op:"chat_model", id:"", value:"opencode"});
        const {testQuestionReturn} = await import("./testQuestionReturn");
        await testQuestionReturn(initial, wait, readWorkspace, enterText, done,
          step => call<void>("rendered", {step}),
          value => call("action", {op:"local_command", id:"", value}));
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (["result-sequence", "result-sequence-baseline"].includes(initial.config.scenario)) {
      try {
        const {testResultSequence} = await import("./testResultSequence");
        const steps = await testResultSequence(initial, wait, readWorkspace, enterText, done);
        for (const step of steps) await call("rendered", {step});
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (["requested-investigations","requested-details"].includes(initial.config.scenario)) {
      try {
        const {testRequestedInvestigations} = await import("./testRequestedInvestigations");
        await testRequestedInvestigations(wait, readWorkspace, enterText, done, initial.config.scenario === "requested-details");
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (initial.config.scenario === "investigations-reopen") {
      try {
        const {testInvestigationsReopen} = await import("./testInvestigations");
        await testInvestigationsReopen(wait, readWorkspace);
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (["investigations", "investigations-clear"].includes(initial.config.scenario)) {
      try {
        await call("action", {op:"chat_model", id:"", value:"opencode"});
        const {testInvestigations} = await import("./testInvestigations");
        await testInvestigations(wait, readWorkspace, enterText, done, step => call<void>("rendered", {step}),
          initial.config.scenario === "investigations-clear");
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (initial.config.scenario === "case-status") {
      const {testCaseStatus} = await import("./testCaseStatus");
      await testCaseStatus(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "work-overview") {
      const {testWorkOverview} = await import("./testWorkOverview");
      await testWorkOverview(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (["work-sequence", "work-sequence-baseline",
      "work-sequence-priority", "work-sequence-priority-baseline"].includes(initial.config.scenario)) {
      const {testWorkSequence} = await import("./testWorkSequence");
      const step = await testWorkSequence(initial, wait, readWorkspace, enterText);
      await call("rendered", {step});
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "daily-replies") {
      const {testDailyReplies} = await import("./testDailyReplies");
      await testDailyReplies(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "reply-tasks") {
      try {
        const {testReplyTasks} = await import("./testReplyTasks");
        await testReplyTasks(initial, wait, readWorkspace, enterText);
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (["priority-read", "priority-read-baseline", "priority-read-expiry", "priority-read-expiry-after-read"].includes(initial.config.scenario)) {
      const {testPriorityRead} = await import("./testPriorityRead");
      try {
        const steps = await testPriorityRead(initial, wait, readWorkspace, enterText, done);
        for (const step of steps) await call("rendered", {step});
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (["priority-resume", "priority-resume-baseline"].includes(initial.config.scenario)) {
      const {testPriorityResume} = await import("./testPriorityResume");
      try {
        const steps = await testPriorityResume(initial, wait, readWorkspace, enterText);
        for (const step of steps) await call("rendered", {step});
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (initial.config.scenario === "first-task") {
      const {testFirstTask} = await import("./testFirstTask");
      await testFirstTask(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (["resume-review", "resume-review-baseline"].includes(initial.config.scenario)) {
      const {testResumeReview} = await import("./testResumeReview");
      const step = await testResumeReview(initial, wait, readWorkspace, enterText);
      await call("rendered", {step});
      await call("smoke_done");
      return;
    }
    if (["resume-reply", "resume-reply-baseline"].includes(initial.config.scenario)) {
      const {testResumeReply} = await import("./testResumeReply");
      try {
        const step = await testResumeReply(initial, wait, readWorkspace, enterText);
        await call("rendered", {step});
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (initial.config.scenario === "unfinished-edits") {
      const {testUnfinishedEdits} = await import("./testUnfinishedEdits");
      try {
        await testUnfinishedEdits(initial, wait, readWorkspace, enterText);
        await call("smoke_done");
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
      }
      return;
    }
    if (initial.config.scenario === "return-status") {
      const {testReturnStatus} = await import("./testReturnStatus");
      await testReturnStatus(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "return-list") {
      const {testReturnList} = await import("./testReturnList");
      await testReturnList(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "schedule") {
      const { testSchedule } = await import("./testSchedule");
      await testSchedule(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "return-hint" || initial.config.scenario === "return-expiry") {
      const { testReturnHint } = await import("./testReturnHint");
      await testReturnHint(initial, initial.config.scenario === "return-expiry" ? done : wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "reminder-unread") {
      const { testReminderUnread } = await import("./testReminderUnread");
      await testReminderUnread(initial, wait, readWorkspace, enterText);
      await call("smoke_done");
      return;
    }
    const startTracking = async (id: string, interval: number, duration: number, other?: string) => {
      const before = await readWorkspace();
      const input = document.querySelector<HTMLInputElement>(".composer input")!;
      const row = document.querySelector(`.msg[data-current][data-case="${id}"]`)!;
      const setup = () => row.querySelector<HTMLFormElement>("form.followSetup");
      const open = async () => {
        row.querySelector<HTMLButtonElement>(".trackCase:enabled")!.click();
        await wait(() => !!setup()?.getClientRects().length);
        const form = setup()!;
        const step = form.querySelector<HTMLInputElement>(".followInterval")!;
        const total = form.querySelector<HTMLInputElement>(".followDuration")!;
        const confirm = form.querySelector<HTMLButtonElement>(".confirmFollow")!;
        const preview = () => form.querySelector(".followPreview")?.textContent ?? "";
        if (!form.textContent?.includes(id) || step.value !== "10" || total.value !== "60" ||
            confirm.disabled || !/\b5\s*次/.test(preview()))
          throw Error("Missing case or incorrect tracking defaults for " + id);
        return {form, step, total, confirm, preview};
      };
      const idle = (b: Board) => b.model.generation === before.model.generation &&
        !b.model.question && !b.model.queued.length && !b.pending.length;
      const unsaved = async () => {
        const b = await readWorkspace();
        if (!idle(b) || Object.keys(b.model.follows).length ||
            JSON.stringify(b.agent) !== JSON.stringify(before.agent))
          throw Error("Unconfirmed tracking changed the conversation or scheduled work");
      };
      const general = "下一個優先處理哪張單？", question = "另案還有哪些待辦？";
      const checkDraft = (scope?: string) => {
        const selected = document.querySelector<HTMLElement>(".composer .routing")?.dataset.scope;
        if (!input.isConnected || selected !== scope || input.value !== (scope ? question : general))
          throw Error("Tracking changed the draft or selected case");
      };
      enterText(input, general);
      await wait(() => !sendButton().disabled);
      const first = await open();
      checkDraft();
      enterText(first.step, "1");
      await wait(() => first.confirm.disabled); // 59 checks exceed the 24-check limit.
      enterText(first.step, "10");
      await wait(() => !first.confirm.disabled);
      enterText(first.total, "10");
      await wait(() => first.confirm.disabled); // First check would be at the deadline.
      first.form.querySelector<HTMLButtonElement>(".cancelFollow")!.click();
      await wait(() => !setup());
      checkDraft();
      await unsaved();
      if (other) {
        enterText(await selectCase(other), question);
        await wait(() => !sendButton().disabled);
      }
      const form = await open();
      enterText(form.step, String(interval));
      enterText(form.total, String(duration));
      const count = Math.floor((duration - 1) / interval);
      await wait(() => !form.confirm.disabled && new RegExp(`\\b${count}\\s*次`).test(form.preview()));
      checkDraft(other);
      await unsaved();
      form.confirm.click();
      await wait(() => !!document.querySelector('.scheduleToggle:not([data-tracking="0"])') && !setup());
      const after = await readWorkspace();
      const schedule = after.model.follows[id];
      const message = after.agent.messages.at(-1);
      if (!idle(after) || Object.keys(after.model.follows).length !== 1 ||
          after.agent.messages.length !== before.agent.messages.length + 1 ||
          message?.question !== `追蹤 ${id} 每 ${interval} 分鐘 共 ${duration} 分鐘` ||
          message.title !== "追蹤排程" || schedule?.serial !== message.number ||
          schedule.interval !== interval * 60 || schedule.next !== message.time + interval * 60 ||
          schedule.until !== message.time + duration * 60)
        throw Error("Incorrect initial schedule for " + id);
      checkDraft(other);
      if (other) {
        enterText(input, "");
        await leaveCase(general);
      }
      checkDraft();
      enterText(input, "");
      await wait(() => sendButton().disabled);
      return schedule;
    };
    const switchButton = (row: Element, interval: number) => {
      const notice = row.querySelector(".followupControls .existingFollow")?.textContent;
      const action = row.querySelector<HTMLButtonElement>(".recordReply.switchFollow");
      if (!notice || !new RegExp(`每\\s*${interval}\\s*分鐘`).test(notice) || !notice.includes("截止") ||
          action?.textContent?.trim() !== "已在外部回覆，停止定時查證並等待更新" ||
          row.querySelector(".recordReply:not(.switchFollow)"))
        throw Error("Switching reminders did not disclose the existing schedule");
      return action;
    };
    const keydown = (el: Element, key: string, options: KeyboardEventInit = {}) =>
      el.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true, ...options}));
    const finder = () => document.querySelector<HTMLDialogElement>(".caseFinder[open]");
    const hit = (id: string) => finder()?.querySelector<HTMLElement>(`.caseHit[data-hit="${id}"]`);
    const openFinder = async (via: "ctrl" | "meta" | "button") => {
      if (via === "button") document.querySelector<HTMLButtonElement>(".findCase")!.click();
      else keydown(document.activeElement ?? document.body, "f", {ctrlKey: via === "ctrl", metaKey: via === "meta"});
      await wait(() => document.activeElement === finder()?.querySelector(".caseQuery"));
      if (!document.querySelector(".composer input")?.getClientRects().length)
        throw Error("Finding a case left the conversation");
      return finder()!.querySelector<HTMLInputElement>(".caseQuery")!;
    };
    const searchOne = async (input: HTMLInputElement, text: string, id: string) => {
      enterText(input, text);
      await wait(() => finder()?.querySelectorAll(".caseHit").length === 1 && !!hit(id));
    };
    const findEvidence = async (id: string, proof: HTMLDetailsElement, recovered?: string) => {
      const before = await readWorkspace();
      const query = await openFinder("button");
      if (recovered) {
        await searchOne(query, recovered, recovered);
        if (hit(recovered)?.querySelector(".findAsk") || !hit(recovered)?.querySelector(".goCase:enabled"))
          throw Error("Recovered alert should offer navigation without follow-up");
      }
      await searchOne(query, id, id);
      hit(id)!.querySelector<HTMLButtonElement>(".findProof")!.click();
      await wait(() => !finder() && proof.open && document.activeElement === proof.querySelector("summary"));
      const after = await readWorkspace();
      if (after.model.generation !== before.model.generation || after.model.question ||
          after.model.queued.length || after.pending.length ||
          JSON.stringify(after.agent) !== JSON.stringify(before.agent))
        throw Error("Opening evidence from search changed the conversation for " + id);
    };
    const scopeOf = (id: string) =>
      document.querySelector(`.composer .routing[data-scope="${id}"]`)?.textContent?.includes(id);
    const sendButton = () => document.querySelector<HTMLButtonElement>(".composer button.primary")!;
    const selectCase = async (id: string, expected = "", resume = false) => {
      const input = document.querySelector<HTMLInputElement>(".composer input")!;
      const selector = resume ? `.composer [data-resume="${id}"]`
        : `.msg[data-current][data-case="${id}"] .askCase`;
      document.querySelector<HTMLButtonElement>(selector)!.click();
      await wait(() => !!scopeOf(id) && document.activeElement === input);
      if (input.value !== expected || sendButton().disabled !== !expected.trim())
        throw Error("Wrong draft or send state for " + id);
      return input;
    };
    const leaveCase = async (draft = "") => {
      document.querySelector<HTMLButtonElement>(".composer .leaveCase")!.click();
      await wait(() => !document.querySelector(".composer .leaveCase"));
      if (document.querySelector<HTMLInputElement>(".composer input")?.value !== draft)
        throw Error("General draft changed during a case follow-up");
    };
    const submitCase = async (id: string, question: string, typeAhead = false) => {
      const general = "還沒問完的一般問題";
      enterText(document.querySelector<HTMLInputElement>(".composer input")!, general);
      const input = await selectCase(id);
      enterText(input, question);
      await wait(() => !sendButton().disabled);
      sendButton().click();
      if (typeAhead) {
        const next = "另一個尚未送出的問題";
        enterText(input, next);
        await done(async () => (await readWorkspace()).agent.messages.at(-1)?.question === question);
        if (input.value !== next) throw Error("A late response erased the next edit");
        enterText(input, "");
      }
      await wait(() => input.value === "" && sendButton().disabled);
      if (!scopeOf(id)) throw Error("Lost selected case after sending");
      await leaveCase(general);
      enterText(input, "");
    };
    const reviewFacts = (row: Element, scope: "ticket" | "linked" | "alert", id: string, evidence: string[]) => {
      const facts = row.querySelector<HTMLElement>(".reviewPanel .reviewFacts");
      const proof = facts?.querySelector<HTMLDetailsElement>("details.proofList[data-raw]");
      if (!facts || facts.dataset.scope !== scope || facts.dataset.sourceId !== id ||
          !facts.querySelector(".reviewNow")?.textContent?.trim() ||
          !facts.querySelector(".reviewHistory")?.textContent?.trim() ||
          facts.querySelector(".reviewGap") || !proof || proof.open)
        throw Error("Incorrect review context for " + id);
      const rows = Array.from(proof.querySelectorAll(".proofRow"), r => r.textContent);
      if (!rows.length || JSON.stringify(rows) !== JSON.stringify(evidence))
        throw Error("Review evidence differs from the selected investigation for " + id);
      return {facts, proof, rows: rows.join("\n")};
    };
    const visitAndReturn = async (link: HTMLButtonElement, id: string, target: Element) => {
      link.click();
      await wait(() => document.activeElement === target);
      if (link.dataset.kind === "proof" &&
          !target.closest<HTMLDetailsElement>("details.proofList")?.open)
        throw Error("Latest evidence was not opened for " + id);
      const back = target.closest(".msg")?.querySelector<HTMLButtonElement>(".backToList");
      if (!back) throw Error("Missing return to answer from " + id);
      back.click();
      await wait(() => document.activeElement === link);
    };
    const visitFromAnswer = async (answer: Element, id: string, kind: string, target: Element) => {
      const link = answer.querySelector<HTMLButtonElement>(`.topicLinks [data-topic="${id}"]`);
      if (!link || link.dataset.targetKind !== kind)
        throw Error(`Expected ${kind} for ${id}, got ${link?.dataset.targetKind}`);
      await visitAndReturn(link, id, target);
    };
    const visitUpdate = async (answer: Element, id: string, kind: string, target: Element) => {
      const links = answer.querySelectorAll<HTMLButtonElement>(".laterUpdates [data-later]");
      if (links.length !== 1 || links[0].dataset.later !== id || links[0].dataset.kind !== kind ||
          !links[0].getClientRects().length)
        throw Error(`Expected only ${kind} for ${id} on the earlier answer`);
      const before = await readWorkspace();
      await visitAndReturn(links[0], id, target);
      const after = await readWorkspace();
      if (after.model.generation !== before.model.generation || after.model.question ||
          after.model.queued.length || after.pending.length ||
          JSON.stringify(after.agent) !== JSON.stringify(before.agent))
        throw Error("Following an update dispatched work or changed the conversation for " + id);
    };
    if (initial.config.scenario === "revise-question") {
      const id = "REV-101", general = "REV-101 目前進度？", scoped = "查證有哪些缺口？";
      const generalDraft = "原本的一般草稿", caseDraft = "原本的單案草稿";
      const input = () => document.querySelector<HTMLInputElement>(".composer input")!;
      const button = (n: number) => document.querySelector<HTMLButtonElement>(
        `.msg[data-line="agent-${n}"] .editFailure`);
      const editor = (scope: string) => document.querySelector(
        `.composer .editingQuestion[data-scope="${scope}"]`);
      const type = async (text: string) => {
        enterText(input(), text);
        await wait(() => input().value === text && !sendButton().disabled);
      };
      await call("action", {op:"chat_model", id:"", value:"opencode"});
      await wait(() => !!document.querySelector(".chatTop")?.textContent?.includes("主 Agent · OpenCode"));
      await type(general);
      sendButton().click();
      await wait(() => !!button(1));
      await type(generalDraft);
      await selectCase(id);
      await type(scoped);
      sendButton().click();
      await wait(() => !!button(2));
      await type(caseDraft);

      // Revisit each failed question from the other composer, keeping both drafts intact.
      for (const [n, scope, original, revised, saved] of [
        [1, "", general, "重查 REV-101", caseDraft],
        [2, id, scoped, "工作總覽", generalDraft],
      ] as const) {
        const before = await readWorkspace();
        const retry = before.agent.messages[n - 1].retry;
        if (!retry || retry.company || retry.scope !== (scope || null) || retry.prefixed !== !!scope)
          throw Error("Wrong source for failed question " + n);
        const unchanged = async () => {
          const b = await readWorkspace();
          if (b.model.question || b.model.subscription || b.model.queued.length || b.model.generation ||
              b.pending.length || JSON.stringify(b.agent) !== JSON.stringify(before.agent))
            throw Error("Editing or rejecting a revision changed the workspace");
        };
        const restored = () => !document.querySelector(".editingQuestion") && input().value === saved &&
          (scope ? !document.querySelector(".composer .leaveCase") : !!scopeOf(id));
        const edit = async (expected: string) => {
          button(n)!.click();
          await wait(() => !!editor(scope) && document.activeElement === input() && input().value === expected);
        };
        await edit(original);
        await type(revised);
        document.querySelector<HTMLButtonElement>(".composer .leaveEdit")!.click();
        await wait(restored);
        await edit(revised);
        await unchanged();
        if (!scope) {
          await type("改問 REV-102");
          sendButton().click();
          await wait(() => !!document.querySelector('[role="alert"]') && !sendButton().disabled);
          if (!editor(scope) || input().value !== "改問 REV-102") throw Error("Rejected edit was lost");
          await unchanged();
          await type(revised);
        }
        sendButton().click();
        await wait(() => restored() && !button(n) && !!button(n + 2));
        if (!scope) await leaveCase(generalDraft);
      }
      await selectCase(id, caseDraft);
      await leaveCase(generalDraft);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "question-history") {
      const row = (key: string) => document.querySelector<HTMLElement>(`.messages .msg[data-line="agent-${key}"]`);
      const question = "目前的調查進度如何？";
      if (row("4-q") || row("5-q") || !find("較早的訊息") ||
          document.querySelectorAll(".messages .originalQuestion").length !== 2)
        throw Error("Expected two delayed replies with their original questions outside the window");
      const general = "回看時的一般草稿", draft = "回看時的單案草稿";
      enterText(document.querySelector<HTMLInputElement>(".composer input")!, general);
      await wait(() => !sendButton().disabled);
      const input = await selectCase("HIST-142");
      enterText(input, draft);
      await wait(() => !sendButton().disabled);
      // Visit the newer question first. Equal text must never substitute for its message ID.
      for (const id of ["5", "4"]) {
        const link = row(id)?.querySelector<HTMLButtonElement>(".originalQuestion");
        if (!link?.textContent?.includes(question) || !link.getClientRects().length)
          throw Error("Missing original question on reply " + id);
        link.click();
        await wait(() => document.activeElement === row(id + "-q"));
        const original = row(id + "-q")!;
        const back = original.querySelector<HTMLButtonElement>(".backToList");
        if (!back || original.querySelector("p")?.textContent !== question)
          throw Error("Missing original question or return link for " + id);
        back.click();
        await wait(() => document.activeElement === link);
        if (!scopeOf("HIST-142") || input.value !== draft || !input.isConnected)
          throw Error("Looking up an earlier question changed the active draft");
      }
      find("較早的訊息")?.click();
      await wait(() => !!row("1-q"));
      const order = Array.from(document.querySelectorAll<HTMLElement>('.messages .msg[data-line^="agent-"]'),
        el => el.dataset.line!.slice("agent-".length));
      if (order.join() !== "1-q,1,4-q,2-q,2,5-q,3-q,3,4,5,6-q,6" ||
          document.querySelectorAll(".messages .msg[data-current]").length !== 42 ||
          row("6-q")?.querySelector("p")?.textContent !== "舊版提問" ||
          row("6")?.querySelector("p")?.textContent !== "舊版回答" || row("6")?.querySelector(".originalQuestion") ||
          /HIDDEN-1|已改派的提問|已改派的回覆/.test(document.querySelector(".messages")!.textContent!))
        throw Error("Incorrect same-second order, legacy pair or reassigned question visibility");
      await leaveCase(general);
      const after = await readWorkspace();
      if (after.model.generation !== initial.model.generation || after.model.question || after.model.queued.length ||
          after.pending.length || JSON.stringify(after.agent) !== JSON.stringify(initial.agent))
        throw Error("Following a question link changed the history or dispatched work");
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "busy-commands") {
      const input = () => document.querySelector<HTMLInputElement>(".composer input")!;
      const local = () => !!document.querySelector(".composer .localMode");
      const alert = () => document.querySelector('[role="alert"]');
      const question = "BUSY-101 目前進度如何？", draft = "重查 BUSY-102";
      const checkOrder = () => {
        const sent = Array.from(document.querySelectorAll(".messages .mine .msg > p"));
        const expected = [question, "值班有什麼", "重查 BUSY-102", "取消調查 BUSY-102", "查狀態 第 2 張"];
        if (sent.length !== expected.length || sent.some((p, i) => p.textContent !== expected[i]))
          throw Error("The initial question moved or was duplicated among the four commands");
        return sent[0].closest(".msg")!;
      };
      const sendText = async (text: string) => {
        enterText(input(), text);
        await wait(() => input().value === text && !sendButton().disabled);
        sendButton().click();
      };
      const checkBusy = async (count: number) => {
        const b = await readWorkspace();
        if (!b.model.cloud_chat || !b.model.subscription || b.model.question !== question ||
            b.model.queued.length || b.agent.messages.length !== count || b.pending.length ||
            b.cases["BUSY-101"].sessions.standard)
          throw Error("Local commands disturbed the pending question");
        return b;
      };
      const reject = async (text: string, count: number) => {
        await sendText(text);
        await wait(() => !!alert() && !sendButton().disabled);
        if (!local() || input().value !== text || (await checkBusy(count)).model.generation)
          throw Error("Unsupported input started work or lost the draft");
      };
      const command = async (text: string) => {
        if (!local()) throw Error("Not in local command mode");
        await sendText(text);
        await wait(() => !input().value && !alert());
      };
      await call("action", {op:"chat_model", id:"", value:"opencode"});
      await wait(() => !!document.querySelector(".chatTop")?.textContent?.includes("主 Agent · OpenCode"));
      enterText(await selectCase("BUSY-101"), draft);
      await wait(() => !sendButton().disabled);
      await leaveCase();
      await sendText(question);
      await wait(() => local() && !input().value);
      await done(async () => (await readWorkspace()).model.status === "OpenCode 調查中");
      await reject("還有哪些影響需要確認？", 0);
      await command("值班有什麼");
      const overview = (await checkBusy(1)).agent.messages[0];
      if (overview.title !== "工作總覽" || [...overview.topics].sort().join(",") !== "BUSY-101,BUSY-102")
        throw Error("The busy workspace did not show both cases");
      await reject("重查 BUSY-101 BUSY-102", 1);
      await reject("第一張和第二張可以轉回嗎？", 1);
      enterText(input(), "");
      document.querySelector<HTMLButtonElement>('.msg[data-current][data-case="BUSY-101"] .askCase')!.click();
      await wait(() => !local() && !!scopeOf("BUSY-101") && input().value === draft);
      if (!sendButton().disabled) throw Error("The scoped draft became a command");
      document.querySelector<HTMLButtonElement>(".composer .localToggle")!.click();
      await wait(() => local() && !input().value);
      document.querySelector<HTMLButtonElement>(".composer .leaveLocal")!.click();
      await wait(() => !!scopeOf("BUSY-101") && input().value === draft && sendButton().disabled);
      await leaveCase();
      if (!local()) document.querySelector<HTMLButtonElement>(".composer .localToggle")!.click();
      await wait(local);
      await command("重查 BUSY-102");
      const active = await checkBusy(2);
      if (active.model.generation !== 1 || active.cases["BUSY-102"].sessions.standard?.state !== "running")
        throw Error("Recheck did not start on the selected case");
      await command("取消調查 BUSY-102");
      const stopped = await checkBusy(3);
      if (stopped.model.generation !== 1 || stopped.cases["BUSY-102"].sessions.standard?.state !== "cancelled")
        throw Error("Cancellation missed the standard investigation");
      // Release the held request only after checking the pending conversation on screen.
      const nextDraft = "下一筆指令草稿";
      enterText(input(), "查狀態 第 2 張");
      await wait(() => local() && !sendButton().disabled &&
        !!document.querySelector(".pageReference")?.textContent?.includes("BUSY-102"));
      sendButton().click();
      enterText(input(), nextDraft);
      await wait(() => document.querySelectorAll(".messages .mine .msg > p").length === 5);
      checkOrder();
      await checkBusy(4);
      const status = document.querySelector<HTMLElement>('.caseStatus[data-case="BUSY-102"]');
      if (!status?.textContent?.includes("查證已取消") ||
          !status.querySelector('[data-status-id="BUSY-102"][data-target-kind="retry"]'))
        throw Error("Status lookup missed the cancelled investigation during a pending model reply");
      await call("rendered", {step: 4});
      await wait(() => !document.querySelector(".messages .checking") &&
        !!document.querySelector(".messages")?.textContent?.includes("OpenCode 未取得本輪可核對的工具證據"));
      if (!local() || input().value !== nextDraft || sendButton().disabled || alert())
        throw Error("The reply or command receipt stole the next command draft");
      const completed = await readWorkspace();
      const original = checkOrder();
      const receipt = (i: number) => document.querySelector<HTMLElement>(
        `.messages .msg[data-line="agent-${completed.agent.messages.at(i)!.number}"]`)!;
      const reply = receipt(-1);
      const link = reply.querySelector<HTMLButtonElement>(".originalQuestion");
      if (!(receipt(-2).compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING) ||
          !link?.textContent?.includes("BUSY-101") || !link.getClientRects().length)
        throw Error("The delayed reply did not follow the final receipt or identify its question");
      await visitAndReturn(link, "BUSY-101", original);
      reply.querySelector<HTMLButtonElement>(".editFailure")!.click();
      await wait(() => !!document.querySelector(".editingQuestion") && input().value === question);
      enterText(input(), "手動修改未送出");
      await wait(() => !!document.querySelector(".resetEdit"));
      document.querySelector<HTMLButtonElement>(".resetEdit")!.click();
      await wait(() => input().value === question && !document.querySelector(".resetEdit"));
      document.querySelector<HTMLButtonElement>(".leaveEdit")!.click();
      await wait(() => local() && input().value === nextDraft);
      const returned = await readWorkspace();
      if (!local() || input().value !== nextDraft || sendButton().disabled ||
          JSON.stringify(returned.agent) !== JSON.stringify(completed.agent) ||
          JSON.stringify(returned.model) !== JSON.stringify(completed.model))
        throw Error("Returning to a delayed reply changed the draft, conversation or model");
      sendButton().click();
      await wait(() => !!alert() && !sendButton().disabled);
      const rejected = await readWorkspace();
      if (!local() || input().value !== nextDraft || rejected.model.question || rejected.model.subscription ||
          rejected.model.queued.length || JSON.stringify(rejected.agent) !== JSON.stringify(completed.agent))
        throw Error("Local-only text escaped to the model after the reply");
      document.querySelector<HTMLButtonElement>(".composer .moveToGeneral")!.click();
      await wait(() => !local() && input().value === nextDraft && !sendButton().disabled);
      await selectCase("BUSY-101", draft);
      await leaveCase(nextDraft);
      const finished = await readWorkspace();
      if (finished.model.question || finished.model.subscription || finished.model.queued.length ||
          finished.pending.length || finished.agent.messages.length !== 5 || finished.model.generation !== 1)
        throw Error("The pending question did not finish exactly once");
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "follow-results") {
      const result = (id: string) => document.querySelector<HTMLElement>(`.msg[data-follow-result="${id}"]`);
      const summary = (id: string) => result(id)?.querySelector(".followSummary")?.textContent ?? "";
      const general = "稍後再送的一般問題", draft = "待核對的追問";
      enterText(document.querySelector<HTMLInputElement>(".composer input")!, general);
      await wait(() => !sendButton().disabled);
      const input = await selectCase("FOL-103");
      enterText(input, draft);
      await wait(() => !sendButton().disabled);
      await wait(() => !!result("FOL-104") && !!document.querySelector('.scheduleToggle[data-tracking="0"]'));
      if (document.querySelectorAll(".msg[data-follow-result]").length !== 5 ||
          !/未變\s*2\s*次/.test(summary("FOL-101")) || !/未執行\s*3\s*次/.test(summary("FOL-102")) ||
          !summary("FOL-101").includes("舊排程") || !summary("FOL-102").includes("沒有執行比對") ||
          !summary("FOL-105").includes("已在期限內取得查證依據") ||
          result("FOL-105")?.querySelector(".followSummary[data-gap]") ||
          !/未變\s*1\s*次/.test(summary("FOL-104")) ||
          ![/排入重查\s*1\s*次/, /調查中略過\s*1\s*次/, /缺少資料\s*1\s*次/].every(re => re.test(summary("FOL-103"))))
        throw Error("Incorrect or duplicated tracking results");
      if (!scopeOf("FOL-103") || input.value !== draft || document.activeElement !== input)
        throw Error("Tracking results interrupted the active draft");
      const target = (id: string, selector: string) =>
        document.querySelector(`.msg[data-current][data-case="${id}"] ${selector}`)!;
      await visitFromAnswer(result("FOL-101")!, "FOL-101", "review", target("FOL-101", ".reviewPanel textarea"));
      await visitFromAnswer(result("FOL-102")!, "FOL-102", "start", target("FOL-102", ".recheckCase"));
      if (!scopeOf("FOL-103") || input.value !== draft)
        throw Error("Opening a tracking result changed the active question");
      await leaveCase(general);
      await selectCase("FOL-103", draft, true);
      document.querySelector<HTMLButtonElement>(".changesButton")!.click();
      await wait(() => !!document.querySelector(".changePanel .briefJump"));
      const gaps = Array.from(document.querySelectorAll<HTMLElement>(".changePanel .briefJump"))
        .filter(row => row.querySelector(".briefEvents")?.textContent?.includes("定時追蹤有缺口"))
        .map(row => row.dataset.target).sort();
      if (gaps.join(",") !== "FOL-102,FOL-103")
        throw Error("Unread tracking gaps are missing or duplicated");
      const after = await readWorkspace();
      if (after.model.generation !== initial.model.generation || after.model.question || after.model.queued.length || after.pending.length ||
          JSON.stringify(after.agent) !== JSON.stringify(initial.agent))
        throw Error("Tracking results changed the conversation or dispatched work");
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "reminder-time") {
      const general = "提醒測試草稿 · 一般", draft = "提醒測試草稿 · 單案";
      const input = document.querySelector<HTMLInputElement>(".composer input")!;
      const row = (id: string) =>
        document.querySelector<HTMLElement>(`.taskRow[data-task="${id}"]`)!;
      const expand = async () => {
        document.querySelector<HTMLButtonElement>('.toggleTasks[aria-expanded="false"]')?.click();
        await wait(() => !!row("RM-101") && !!row("RM-102"));
      };
      const dialog = () => document.querySelector<HTMLDialogElement>("dialog.reminderDialog[open]");
      const at = (el: Element) => Date.parse(el.querySelector("time[datetime]")?.getAttribute("datetime") || "") / 1000;
      const now = () => Math.floor(Date.now() / 1000);
      const deadline = async (id: string, minutes: number, before: number) => {
        await expand();
        const actual = (await readWorkspace()).cases[id].prompt!.until;
        if (minutes ? actual < before + minutes * 60 || actual > now() + minutes * 60 : actual !== 0)
          throw Error("Incorrect reminder deadline for " + id);
        await wait(() => minutes ? at(row(id).querySelector(".jumpTask")!) === actual
          : !row(id).querySelector(".jumpTask time"));
        return actual;
      };
      const configure = async (id: string, minutes: number, cancel = false) => {
        const original = (await readWorkspace()).cases[id].prompt!.until;
        row(id).querySelector<HTMLButtonElement>(".customReminder")!.click();
        await wait(() => !!dialog());
        const field = dialog()!.querySelector<HTMLInputElement>(".reminderMinutes")!;
        const save = dialog()!.querySelector<HTMLButtonElement>(".saveReminder")!;
        const preview = () => dialog()!.querySelector(".reminderPreview")?.textContent ?? "";
        if (!original && field.value !== "30") throw Error("Wrong reminder default");
        if (cancel) {
          for (const invalid of ["0", "1441", "2.5"]) {
            enterText(field, invalid);
            await wait(() => save.disabled);
          }
        }
        enterText(field, String(minutes));
        await wait(() => !save.disabled && preview().includes(id) &&
          new RegExp(minutes + "\\s*分鐘").test(preview()) && /\d{1,2}:\d{2}/.test(preview()));
        const before = now();
        if (cancel) dialog()!.querySelector<HTMLButtonElement>(".cancelReminder")!.click();
        else save.click();
        await wait(() => !dialog());
        if (!cancel) return deadline(id, minutes, before);
        if ((await readWorkspace()).cases[id].prompt!.until !== original)
          throw Error("Closing reminder editor changed the deadline");
      };
      const command = async (text: string, minutes: number) => {
        enterText(input, text);
        await wait(() => !sendButton().disabled);
        const before = now();
        sendButton().click();
        await wait(() => !input.value && sendButton().disabled);
        return deadline("RM-102", minutes, before);
      };
      await expand();
      const stored = initial.cases["RM-101"].prompt!.until;
      if (initial.agent.messages.length) {
        // Optional third cold start exercises the host clock, without advancing SQLite timestamps.
        const when = await configure("RM-102", 1);
        const schedules = () => document.querySelector<HTMLButtonElement>(".scheduleToggle")!;
        const planned = () => document.querySelector('.schedulePanel .scheduleJump[data-case="RM-102"]');
        schedules().click();
        await wait(() => !!planned() && at(planned()!) === when);
        schedules().click();
        await wait(() => !document.querySelector(".schedulePanel"));
        document.querySelector<HTMLButtonElement>(".changesButton")!.click();
        const target = () => document.querySelector<HTMLButtonElement>('.briefJump[data-target="RM-102"]');
        await wait(() => !!target());
        target()!.click();
        await wait(() => !!document.querySelector('.ackViewedCase[data-case="RM-102"]:enabled'));
        // Let the host expire the timer while the operator is changing its time.
        schedules().click();
        const edit = () => document.querySelector<HTMLButtonElement>('.schedulePanel .scheduleEdit[data-case="RM-102"]');
        await wait(() => !!edit());
        edit()!.click();
        await wait(() => !!dialog()?.querySelector(".saveReminder:enabled"));
        await done(() => !row("RM-102")?.querySelector(".jumpTask time") &&
          !!document.querySelector(".nextSummary")?.textContent?.includes("待處理 1 件"));
        await wait(() => !planned() && !!dialog()?.querySelector("[role=alert]") && !dialog()?.querySelector(".saveReminder"));
        dialog()!.querySelector<HTMLButtonElement>(".cancelReminder")!.click();
        await wait(() => !dialog() && !!document.activeElement?.matches('.schedulePanel .scheduleFilter[aria-pressed="true"]'));
        schedules().click();
        await wait(() => !document.querySelector(".schedulePanel"));
        await wait(() => !document.querySelector(".ackViewedCase") &&
          !!document.querySelector(".viewedChange")?.textContent?.includes("已有新異動"));
        const after = await readWorkspace();
        if (!when || now() < when || after.cases["RM-102"].prompt?.until !== 0 ||
            after.cases["RM-102"].update?.reminder_due_at !== when ||
            after.notices.filter(n => n === "提醒到期 · RM-102").length !== 1)
          throw Error("Expected one on-time local notification");
        document.querySelector<HTMLButtonElement>(".backToBrief")!.click();
        const due = () => document.querySelector('.briefJump[data-target="RM-102"] .dueReason');
        await wait(() => !!due() && at(due()!) === when && document.activeElement === target());
        if (document.querySelectorAll(".briefJump .dueReason").length !== 1)
          throw Error("Expected only the expired reminder to be highlighted");
        document.querySelector<HTMLButtonElement>(".changesButton")!.click();
        await wait(() => !document.querySelector(".changePanel"));
        schedules().click();
        await wait(() => !!document.querySelector('.schedulePanel .scheduleJump[data-case="RM-101"]') && !planned());
        schedules().click();
        await wait(() => !document.querySelector(".schedulePanel"));
        const again = await configure("RM-102", 20);
        document.querySelector<HTMLButtonElement>(".changesButton")!.click();
        await wait(() => {
          const state = document.querySelector('.briefJump[data-target="RM-102"] .briefState');
          return !!due() && !!state && at(due()!) === when && at(state) === again;
        });
        document.querySelector<HTMLButtonElement>(".changesButton")!.click();
        await wait(() => !document.querySelector(".changePanel"));
        row("RM-102").querySelector<HTMLButtonElement>(".deferTask")!.click();
        await wait(() => !row("RM-102").querySelector(".jumpTask time"));
        await call("smoke_done");
        return;
      }
      enterText(input, general);
      await wait(() => !sendButton().disabled);
      enterText(await selectCase("RM-102"), draft);
      await wait(() => !sendButton().disabled);
      if (!stored) {
        for (const minutes of [10, 0]) {
          const before = now();
          row("RM-101").querySelector<HTMLButtonElement>(".deferTask")!.click();
          await wait(() => !!row("RM-101")?.querySelector(".jumpTask time") === !!minutes);
          await deadline("RM-101", minutes, before);
        }
        await configure("RM-101", 45, true);
        // A stale dialog must never overwrite another action on the same task.
        row("RM-101").querySelector<HTMLButtonElement>(".customReminder")!.click();
        await wait(() => !!dialog());
        const changed = await call<Board>("action", {op: "snooze", id: "RM-101",
          value: JSON.stringify((await readWorkspace()).cases["RM-101"].prompt)});
        await wait(() => !!dialog()?.querySelector("[role=alert]") && !dialog()?.querySelector(".saveReminder"));
        dialog()!.querySelector<HTMLButtonElement>(".cancelReminder")!.click();
        await wait(() => !dialog());
        const schedules = document.querySelector<HTMLButtonElement>(".scheduleToggle")!;
        schedules.click();
        const edit = () => document.querySelector<HTMLButtonElement>('.schedulePanel .scheduleEdit[data-case="RM-101"]');
        await wait(() => !!edit());
        edit()!.click();
        await wait(() => !!dialog()?.querySelector(".saveReminder:enabled"));
        const newer = await call<Board>("action", {op: "remind_prompt", id: "RM-101",
          value: JSON.stringify({prompt: changed.cases["RM-101"].prompt, minutes: 16})});
        await wait(() => !!dialog()?.querySelector("[role=alert]") && !dialog()?.querySelector(".saveReminder"));
        dialog()!.querySelector<HTMLButtonElement>(".cancelReminder")!.click();
        await wait(() => !dialog() && !!edit() && document.activeElement === edit());
        if (at(edit()!.closest(".scheduleEntry")!) !== newer.cases["RM-101"].prompt!.until)
          throw Error("Stale schedule editor did not preserve a newer reminder");
        schedules.click();
        await wait(() => !document.querySelector(".schedulePanel"));
        await call("action", {op: "resume_prompt", id: "RM-101", value: JSON.stringify(newer.cases["RM-101"].prompt)});
        await wait(() => !dialog() && !row("RM-101")?.querySelector(".jumpTask time"));
        await configure("RM-101", 37);
      } else {
        if (at(row("RM-101").querySelector(".jumpTask")!) !== stored)
          throw Error("Missing persisted reminder after restart");
        await configure("RM-101", 15, true);
      }
      if (input.value !== draft || !scopeOf("RM-102") || sendButton().disabled)
        throw Error("Reminder affected the other case's draft");
      await leaveCase(general);
      if (stored) {
        const first = await command("提醒我 25 分鐘後看 RM-102", 25);
        const receipt = () => document.querySelector(".msg .reminderReceipt")!;
        await wait(() => !!receipt() && at(receipt()) === first);
        const later = await configure("RM-102", 73);
        await wait(() => at(receipt().querySelector("strong")!) === later);
        await command("取消提醒 RM-102", 0);
        await wait(() => !!receipt().textContent?.includes("目前沒有稍後提醒"));
        if (at(receipt()) !== first || (await readWorkspace()).cases["RM-101"].prompt!.until !== stored)
          throw Error("Rescheduling changed an earlier receipt or another reminder");
        await selectCase("RM-102", draft, true);
      }
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "recent-check") {
      const input = document.querySelector<HTMLInputElement>(".composer input")!;
      const general = "查證預覽草稿 · 一般", draft = "查證預覽草稿 · 單案";
      const hint = () => document.querySelector<HTMLElement>(".composer .recentCheck");
      const preview = () => document.querySelector<HTMLDialogElement>("dialog.checkPreview[open]");
      const inspect = async (id: string, label: string, saved = "", warning?: string) => {
        await selectCase(id, saved, !!saved);
        if (!saved) {
          enterText(input, draft + id);
          await wait(() => !sendButton().disabled);
        }
        const bar = hint();
        if (bar?.dataset.case !== id || !bar.innerText.includes("最近查證") || !/\d{1,2}:\d{2}/.test(bar.innerText))
          throw Error("Missing recent check or timestamp for " + id);
        if (warning && !bar.innerText.includes(warning))
          throw Error("Stale evidence was not flagged before opening " + id);
        input.setSelectionRange(2, 5);
        bar.querySelector<HTMLButtonElement>("button.inspectCheck")!.click();
        await wait(() => !!preview());
        const dialog = preview()!;
        const proof = Array.from(dialog.querySelectorAll<HTMLElement>(".proofRow"), el => el.innerText);
        if (!dialog.querySelector(".checkConclusion")?.textContent?.includes(label) ||
            proof.length !== 1 || proof[0] !== `Jira ${id} · ${label}樣本` ||
            (warning && !dialog.querySelector(".checkWarning")?.textContent?.includes(warning)))
          throw Error("Wrong original check or warning for " + id);
        if (id === "RC-101") {
          const step = async (button: string, expected: string) => {
            dialog.querySelector<HTMLButtonElement>(button)!.click();
            await wait(() => dialog.querySelector(".checkConclusion")?.textContent === expected &&
              dialog.querySelector(".proofRow")?.textContent === `Jira RC-101 · ${expected}樣本`);
          };
          await step(".olderCheck", "第一筆");
          await step(".newerCheck", "第二筆");
        }
        dialog.querySelector<HTMLButtonElement>("button.backToDraft")!.click();
        await wait(() => !preview() && document.activeElement === input);
        if (input.selectionStart !== 2 || input.selectionEnd !== 5 || input.value !== draft + id ||
            !scopeOf(id) || sendButton().disabled)
          throw Error("Reviewing evidence changed the draft or selection for " + id);
      };
      enterText(input, general);
      await wait(() => !sendButton().disabled);
      if (hint()) throw Error("Unexpected recent check in general chat");
      await inspect("RC-101", "第二筆", "", initial.jira_error ? "來源待確認" : undefined);
      await inspect("RC-102", "標準查證", "", initial.jira_error ? undefined : "工單已更新");
      await inspect("RC-103", "個人查證");
      await selectCase("RC-104");
      if (hint()) throw Error("A case without evidence borrowed a check");
      await inspect("RC-101", "第二筆", draft + "RC-101");
      await leaveCase(general);
      if (hint()) throw Error("Recent check remained after leaving a case");
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "daily-questions") {
      const general = "回看問題草稿", draft = "回看問題草稿 · 單案";
      enterText(document.querySelector<HTMLInputElement>(".composer input")!, general);
      await wait(() => !sendButton().disabled);
      const first = initial.agent.messages.length === 16;
      if (first) {
        document.querySelector<HTMLButtonElement>(".moreTools")!.click();
        await wait(() => !!find("每日總結"));
        find("每日總結")!.click();
      }
      const row = (n: number) => document.querySelector<HTMLElement>(`.messages .msg[data-line="agent-${n}"]`);
      await wait(() => !!row(17)?.querySelector(".dailyQuestions > summary"));
      const daily = row(17)!, panel = daily.querySelector<HTMLDetailsElement>("details.dailyQuestions")!;
      const summary = panel.querySelector<HTMLElement>(":scope > summary")!;
      if (!panel.open) summary.click();
      const numbers = () => Array.from(panel.querySelectorAll<HTMLButtonElement>("button.dailyAnswer"),
        button => button.dataset.answerNumber).join();
      const link = (n: number) => panel.querySelector<HTMLButtonElement>(`button.dailyAnswer[data-answer-number="${n}"]`)!;
      const pageOne = "16,15,14,13,12,11,10,9,8,7";
      await wait(() => numbers() === pageOne);
      if (initial.cases["ASK-102"].assignee === "other") {
        if (!/10\s*題/.test(summary.innerText) || daily.textContent?.includes("ASK-102") ||
            panel.textContent?.includes("逾時影響範圍") || panel.querySelector(".questionNext:enabled"))
          throw Error("Reassignment exposed a cross-case question or hid unrelated replies");
        await call("smoke_done");
        return;
      }
      if (!/12\s*題/.test(summary.innerText) || daily.querySelector(".dailyActivity") ||
          /昨天的提問|查手冊|已改派的追問|沒有依據的提問/.test(panel.textContent!))
        throw Error("Daily question count or visibility is incorrect");
      const input = await selectCase("ASK-142");
      enterText(input, draft);
      await wait(() => !sendButton().disabled);
      panel.querySelector<HTMLButtonElement>(".questionNext:enabled")!.click();
      await wait(() => numbers() === "6,5");
      if (first) {
        daily.querySelector<HTMLButtonElement>(".listPages button:enabled")!.click();
        await wait(() => !!row(18)?.querySelector(".listPages button:enabled"));
      }
      if (numbers() !== "6,5" || row(18)?.querySelector(".dailyQuestions") ||
          !row(18)?.textContent?.includes("未結工作共 42 件 · 第 2/5 頁"))
        throw Error("Question and open-work pages are not independent");
      const visit = async (n: number) => {
        const button = link(n);
        for (const text of ["ASK-101", "ASK-102", "逾時影響範圍"])
          if (!button.textContent?.includes(text)) throw Error("Missing evidence scope or question on " + n);
        if (button.textContent?.includes("有後續進度") !== (n === 5))
          throw Error("Newer evidence was attributed to the wrong same-second reply");
        button.click();
        await wait(() => document.activeElement === row(n));
        const answer = row(n)!;
        if (!answer.querySelector(".proofList")?.textContent?.includes("樣本 " + n))
          throw Error("Question navigation selected the wrong original evidence");
        if (n === 5) {
          const later = answer.querySelector<HTMLButtonElement>('.laterUpdates [data-later="ASK-101"][data-kind="proof"]')!;
          await visitAndReturn(later, "ASK-101", row(6)!.querySelector(".proofList > summary")!);
        } else {
          const original = answer.querySelector<HTMLButtonElement>(".originalQuestion")!;
          original.click();
          const question = () => document.querySelector('.msg[data-line="agent-6-q"]');
          await wait(() => !!question() && document.activeElement === question());
          question()!.querySelector<HTMLButtonElement>(".backToList")!.click();
          await wait(() => document.activeElement === original);
        }
        answer.querySelector<HTMLButtonElement>(".backToList")!.click();
        await wait(() => document.activeElement === button);
        if (!panel.open || numbers() !== "6,5" || !scopeOf("ASK-142") || !input.isConnected || input.value !== draft)
          throw Error("Returning from a reply lost the page or active draft");
      };
      await visit(5);
      panel.querySelector<HTMLButtonElement>(".questionPrev:enabled")!.click();
      await wait(() => numbers() === pageOne);
      const query = panel.querySelector<HTMLInputElement>("input.dailyQuery")!;
      for (const [term, expected] of [["ASK-103", "7"], ["ASK-142", ""], ["逾時", "6,5"]]) {
        enterText(query, term);
        await wait(() => numbers() === expected);
      }
      await visit(6);
      if (!query.isConnected || query.value !== "逾時") throw Error("Returning erased the question filter");
      await leaveCase(general);
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "daily-activity") {
      const general = "總結回看草稿", draft = "總結回看草稿 · 單案";
      enterText(document.querySelector<HTMLInputElement>(".composer input")!, general);
      await wait(() => !sendButton().disabled);
      const first = !initial.agent.messages.length;
      if (first) {
        document.querySelector<HTMLButtonElement>(".moreTools")!.click();
        await wait(() => !!find("每日總結"));
        find("每日總結")!.click();
      }
      const panel = () => document.querySelector<HTMLDetailsElement>('.messages .msg[data-line="agent-1"] details.dailyActivity');
      await wait(() => !!panel()?.querySelector(":scope > summary"));
      const activity = panel()!, summary = activity.closest(".msg")!;
      const hidden = ["DAY-100", "DAY-103"].find(id => initial.cases[id].assignee === "other");
      if (hidden) {
        activity.querySelector("summary")!.click();
        await wait(() => !!activity.querySelector('[data-daily-id="DAY-101"]'));
        if (summary.textContent?.includes(hidden) || !summary.textContent?.includes("完成調查 13 輪") ||
            summary.querySelector(".listPages, .topicLinks") || summary.textContent?.includes("未結工作共"))
          throw Error("Reassigned case exposed old page text or hid independent daily activity");
        await call("smoke_done");
        return;
      }
      const input = await selectCase("DAY-102");
      enterText(input, draft);
      await wait(() => !sendButton().disabled);
      if (!activity.open) activity.querySelector<HTMLElement>(":scope > summary")!.click();
      const entries = () => Array.from(activity.querySelectorAll<HTMLElement>(".dailyEntry"), row => row.dataset.dailyId);
      const entry = (id: string) => activity.querySelector<HTMLElement>(`.dailyEntry[data-daily-id="${id}"]`);
      const snapshot = (await readWorkspace()).agent.messages[0].daily_activity!;
      await wait(() => entries().length === 10);
      const closed = entry("DAY-100")!;
      if (entries().join() !== snapshot.slice(0, 10).map(row => row.id).join() ||
          !/3\s*輪/.test(closed.querySelector("header")!.innerText) ||
          closed.querySelectorAll("details.dailyRound").length !== 3 ||
          /OTHER-1|SOP-1|OLD-1/.test(activity.textContent!))
        throw Error("Incorrect daily activity order, visibility or completed rounds");
      for (const [session, index, label] of [
        ["standard", 1, "第一次"], ["standard", 3, "第二次"], ["personal", 0, "個人查證"],
      ]) {
        const round = closed.querySelector<HTMLDetailsElement>(
          `details.dailyRound[data-session="${session}"][data-index="${index}"]`)!;
        round.querySelector<HTMLElement>(":scope > summary")!.click();
        await wait(() => round.open);
        const proof = Array.from(round.querySelectorAll(".proofRow"), row => row.textContent);
        if (proof.length !== 1 || proof[0] !== "Jira DAY-100 · " + label)
          throw Error("Incorrect evidence for " + session + " turn " + index);
      }
      activity.querySelector<HTMLButtonElement>("button.activityNext:enabled")!.click();
      await wait(() => entries().join() === "DAY-110,DAY-111");
      const recovered = entry("DAY-111")!;
      if (!recovered.innerText.includes("告警解除") || recovered.querySelector(".dailyRound") ||
          !recovered.querySelector('.dailyRelated [data-daily-target="DAY-101"]') ||
          recovered.textContent?.includes("OTHER-1") || activity.querySelector("button.activityNext:enabled"))
        throw Error("Incorrect recovered alert or linked open tickets");
      await visitAndReturn(recovered.querySelector<HTMLButtonElement>('button[data-daily-target="DAY-111"]')!,
        "DAY-111", document.querySelector('.msg[data-line="DAY-111-closed"]')!);
      await visitAndReturn(recovered.querySelector<HTMLButtonElement>('.dailyRelated [data-daily-target="DAY-101"]')!,
        "DAY-101", document.querySelector('.recoveryTicket[data-ticket="DAY-101"] .reviewPanel textarea')!);
      await visitAndReturn(entry("DAY-110")!.querySelector<HTMLButtonElement>('button[data-daily-target="DAY-110"]')!,
        "DAY-110", document.querySelector('.msg[data-current][data-case="DAY-110"] .reviewPanel textarea')!);
      if (first) {
        summary.querySelector<HTMLButtonElement>(".listPages button:enabled")!.click();
        await wait(() => !!document.querySelector('.msg[data-line="agent-2"] .listPages button:enabled'));
      }
      if (!activity.open || entries().join() !== "DAY-110,DAY-111" ||
          !activity.querySelector(".activityPages")?.textContent?.includes("第 2 / 2 頁") ||
          document.querySelectorAll(".messages .dailyActivity").length !== 1 ||
          !document.querySelector('.msg[data-line="agent-2"]')?.textContent?.includes("未結工作共 12 件 · 第 2/2 頁"))
        throw Error("Activity pagination changed with the open-work list");
      activity.querySelector<HTMLButtonElement>("button.activityPrev:enabled")!.click();
      await wait(() => entries().length === 10 && !!entry("DAY-100"));
      if (!scopeOf("DAY-102") || input.value !== draft || !input.isConnected)
        throw Error("Reviewing daily activity changed the active draft");
      await leaveCase(general);
      const after = await readWorkspace();
      if (after.agent.messages.length !== 2 || after.model.generation || after.model.question ||
          after.model.queued.length || after.pending.length)
        throw Error("Reviewing daily activity created messages or dispatched work");
      await call("smoke_done");
      return;
    }
    if (initial.config.scenario === "daily-pages") {
      const composer = document.querySelector<HTMLInputElement>(".composer input")!;
      const draft = "尚未送出的追問";
      enterText(composer, draft);
      document.querySelector<HTMLButtonElement>(".moreTools")!.click();
      await wait(() => !!find("每日總結"));
      find("每日總結")!.click();
      const summaries = () => Array.from(document.querySelectorAll(".messages .msg"))
        .filter(row => row.querySelector("h3")?.textContent === "每日總結");
      const controls = (row: Element) =>
        Array.from(row.querySelectorAll<HTMLButtonElement>(".listPages button"));
      for (const [step, page] of [1, 2, 3, 2].entries()) {
        await wait(() => summaries().length === step + 1 &&
          controls(summaries()[step]).some(button => !button.disabled));
        const rows = summaries();
        const latest = rows[step];
        if (rows.slice(0, step).some(row => controls(row).length) ||
            !latest.textContent?.includes(`未結工作共 23 件 · 第 ${page}/3 頁`))
          throw Error("Incorrect daily page or stale controls");
        const topics = Array.from(latest.querySelectorAll<HTMLElement>(".topicLinks [data-topic]"));
        if (topics.length !== (page === 3 ? 3 : 10) ||
            topics.some((link, i) => link.dataset.topic !== `DAILY-${101 + (page - 1) * 10 + i}`))
          throw Error("Daily page links skipped or repeated work");
        const button = (label: string) => controls(latest).find(el => el.textContent?.trim() === label);
        if (!!button("上一頁") !== (page > 1) || !!button("下一頁") !== (page < 3))
          throw Error("Wrong daily page directions");
        if (page === 3) await visitFromAnswer(latest, "DAILY-123", "start",
          document.querySelector('.msg[data-current][data-case="DAILY-123"] .recheckCase')!);
        if (composer.value !== draft) throw Error("Paging erased unsent text");
        if (step < 3) button(page === 3 ? "上一頁" : "下一頁")!.click();
      }
      const first = "還需要哪些證據？", second = "目前影響範圍？";
      enterText(await selectCase("DAILY-123"), first);
      await wait(() => !sendButton().disabled);
      await selectCase("DAILY-123", first);
      enterText(await selectCase("DAILY-122"), second);
      await selectCase("DAILY-123", first);
      await leaveCase(draft);
      await selectCase("DAILY-122", second, true);
      const box = composer.closest<HTMLElement>(".composer")!;
      box.style.width = "310px";
      if (box.scrollWidth > box.clientWidth || !sendButton().getClientRects().length)
        throw Error("Case drafts overflow the narrow composer");
      const conflict = "想和 DAILY-123 比較";
      enterText(composer, conflict);
      sendButton().click();
      await wait(() => !!document.querySelector('[role="alert"]')?.textContent?.includes("回一般對話"));
      if (composer.value !== conflict || !scopeOf("DAILY-122"))
        throw Error("Rejected cross-case submission lost its draft");
      await leaveCase(draft);
      await selectCase("DAILY-122", conflict, true);
      const keepDraft = () => {
        if (!scopeOf("DAILY-122") || composer.value !== conflict)
          throw Error("Finding a case changed the active question or erased its draft");
      };
      const input = await openFinder("ctrl");
      const count = () => finder()?.querySelectorAll(".caseHit").length;
      await wait(() => input.value === "" && count() === 24);
      if (hit("OTHER-1") || !hit("CLOSED-1")?.querySelector(".goCase:disabled") ||
          hit("CLOSED-1")?.querySelector(".findAsk, .findProof"))
        throw Error("Case finder exposed a reassigned case or an unavailable action");
      enterText(input, "OTHER-1");
      await wait(() => count() === 0);
      enterText(input, "daily");
      await wait(() => count() === 24 && !!hit("CLOSED-1"));
      const options = finder()!.querySelectorAll<HTMLButtonElement>(".goCase:enabled");
      keydown(input, "Enter");
      await wait(() => !!finder() && document.activeElement === options[0]);
      keydown(options[0], "ArrowDown");
      await wait(() => document.activeElement === options[1]);
      keydown(options[1], "ArrowUp");
      await wait(() => document.activeElement === options[0]);
      keydown(options[0], "ArrowUp");
      await wait(() => document.activeElement === input);
      keepDraft();
      await searchOne(input, "工單 １２３", "DAILY-123");
      keydown(input, "Enter", {isComposing: true});
      await new Promise(r => setTimeout(r, 50));
      if (!finder() || document.activeElement !== input) throw Error("IME confirmation opened a case");
      keydown(input, "Escape");
      await wait(() => !finder());
      keepDraft();
      for (const [via, text] of [["meta", "工單 １２３"], ["button", "daily-123"]] as const) {
        const query = await openFinder(via);
        await searchOne(query, text, "DAILY-123");
        keydown(query, "Enter");
        await wait(() => !finder() && document.activeElement?.matches(
          '.msg[data-current][data-case="DAILY-123"] .recheckCase') === true);
        keepDraft();
      }
      await searchOne(await openFinder("button"), "DAILY-123", "DAILY-123");
      keepDraft();
      hit("DAILY-123")!.querySelector<HTMLButtonElement>(".findAsk")!.click();
      await wait(() => !finder() && !!scopeOf("DAILY-123") && document.activeElement === composer);
      if (document.querySelector<HTMLInputElement>(".composer input")?.value !== first)
        throw Error("Finder did not restore the selected case's draft");
      await leaveCase(draft);
      await call("smoke_done");
      return;
    }
    if (initial.unified) {
      const {watchShift, watchReplyCheck, checkReplyComment, checkCommentViews} = await import("./testShiftWorkload");
      const {checkReplyProgress} = await import("./testCaseStatus");
      const finishShift = watchShift();
      const log = () => document.querySelector<HTMLElement>(".messages")?.innerText || "";
      const mark = async (step:number, ready:()=>boolean) => {
        await done(ready);
        await call("rendered",{step});
      };
      await mark(20,()=>log().includes("Harbor REL-4827"));
      const payment = () => document.querySelector<HTMLElement>('[data-task="KUMA-1"]');
      await done(() => log().includes("Uptime Kuma KUMA-1") && !!payment()?.querySelector(".observeTask"));
      payment()!.querySelector<HTMLButtonElement>(".observeTask")!.click();
      await mark(21,()=>!!document.querySelector(".nextSummary")?.textContent?.includes("觀察中 1 件"));
      await mark(22,()=>log().includes("LAB-101 與 KUMA-1") &&
        !!payment()?.textContent?.includes("關聯案件已變更") && !payment()?.querySelector(".takeBack"));
      const caseCard = (id:string) => document.querySelector<HTMLElement>('.caseStatus[data-case="' + id + '"]');
      const statusLink = (from:string, id:string) =>
        caseCard(from)?.querySelector<HTMLButtonElement>('[data-status-id="' + id + '"]');
      const ticketStatus = () => statusLink("LAB-101", "LAB-101")!;
      const sharedStatus = () => statusLink("LAB-101", "KUMA-1")!;
      const checkTicketReply = (state: "missing" | "waiting" | "gap" | "comment", at?: number) => {
        checkReplyProgress(ticketStatus(), state, at);
        if (sharedStatus().querySelector(".replyProgress") || caseCard("KUMA-1")?.querySelector(".replyProgress"))
          throw Error("Ticket reply appeared on the alert or a related row");
        if (state === "comment" && ticketStatus().querySelector(".statusWork time"))
          throw Error("Old follow-up deadline survived the public comment");
      };
      for (const id of ["LAB-101", "KUMA-1"]) {
        document.querySelector<HTMLButtonElement>('.checkStatus[data-case="' + id + '"]')!.click();
        await wait(() => !!caseCard(id));
      }
      checkTicketReply("missing");
      if (!sharedStatus()?.textContent?.includes("共用調查") || !sharedStatus().textContent?.includes("查證完成") ||
          ticketStatus().textContent?.includes("查證完成") || !statusLink("KUMA-1", "LAB-101"))
        throw Error("Ticket and shared alert investigations were conflated");
      await visitAndReturn(sharedStatus(), "KUMA-1", document.querySelector('.msg[data-case="KUMA-1"][data-current]')!);
      const returnStatus = () => document.querySelector<HTMLElement>('.returnStatus[data-case="LAB-101"]');
      const statusState = () => returnStatus()?.dataset.state;
      document.querySelector<HTMLButtonElement>('.checkReturn[data-case="LAB-101"]')!.click();
      await wait(() => statusState() === "blocked");
      const visitAlert = returnStatus()!.querySelector<HTMLButtonElement>('[data-return-id="KUMA-1"]')!;
      visitAlert.click();
      const alertBack = () => document.querySelector<HTMLButtonElement>('.msg[data-case="KUMA-1"] .backToReturnStatus');
      await wait(() => !!alertBack());
      alertBack()!.click();
      await wait(() => document.activeElement === visitAlert);
      await mark(23,()=>log().includes("Grafana QUEUE-"));
      await mark(24,()=>log().includes("CI-3142 與 QUEUE-"));
      const tickets = () => Array.from(document.querySelectorAll<HTMLElement>(".recoveryTicket"));
      const linked = (id: string) => tickets().find(el => el.dataset.ticket === id);
      const sourceToggle = () => document.querySelector<HTMLButtonElement>(".nextSummary .sourceChecksToggle");
      const blocked = () => tickets().length === 2 && tickets().every(el =>
        el.querySelector(".recoveryHold")?.textContent?.includes("資料不完整") && !el.querySelector("textarea, .reviewFacts"));
      const ready = () => tickets().length === 2 && tickets().every(el =>
        el.querySelector("summary")?.textContent?.includes("請確認使用者能否正常操作"));
      await done(() => log().split("告警解除").length === 3 && blocked() &&
        !log().includes("關聯工單待覆核") && !log().includes("請確認此單的影響是否解除"));
      const changes = () => document.querySelector<HTMLButtonElement>(".changesButton")!;
      const row = (id: string) => document.querySelector<HTMLButtonElement>('.briefJump[data-target="' + id + '"]');
      changes().click();
      await mark(25, () => document.querySelectorAll(".briefGroup").length === 3 &&
        document.querySelectorAll(".briefJump").length === 5 &&
        !!row("LAB-101")?.innerText.includes("資料不完整") && !document.querySelector(".briefNext") && !sourceToggle());
      await done(() => ready() && !!row("LAB-101")?.querySelector(".briefNext") &&
        !!document.querySelector(".briefHead")?.textContent?.includes("2 件告警解除"));
      if (sourceToggle()) throw Error("Recovered tickets awaiting review suggested an additional investigation");
      if (row("LAB-101")?.closest(".briefGroup") !== row("KUMA-1")?.closest(".briefGroup"))
        throw Error("Payment incident was split");
      row("LAB-101")!.click();
      await wait(() => !document.querySelector(".changePanel") &&
        document.activeElement === linked("LAB-101")?.querySelector(".reviewPanel textarea"));
      const jira = linked("LAB-101")!;
      if (jira.closest<HTMLElement>(".msg")?.dataset.case !== "KUMA-1" ||
          !linked("CI-3142")?.closest<HTMLElement>(".msg")?.dataset.case?.startsWith("QUEUE-"))
        throw Error("Recovery associated with wrong ticket");
      const outage = document.querySelector('.msg[data-line="KUMA-1-a0"]')!;
      if (!outage.textContent?.includes("異常 (0)")) throw Error("Missing initial payment outage");
      await visitUpdate(outage, "KUMA-1", "recovery", jira.closest(".msg")!);
      const task = () => document.querySelector<HTMLButtonElement>('[data-task="LAB-101"] .jumpTask');
      if (!task()) {
        document.querySelector<HTMLButtonElement>(".toggleTasks")!.click();
        await wait(() => !!task());
      }
      task()!.click();
      const note = jira.querySelector<HTMLTextAreaElement>(".reviewPanel textarea")!;
      await wait(() => document.activeElement === note && !!note.getClientRects().length);
      if (sharedStatus().dataset.targetKind !== "recovery" || !sharedStatus().textContent?.includes("告警已解除") ||
          ticketStatus().dataset.targetKind !== "review" || !ticketStatus().textContent?.includes("待人工覆核") ||
          caseCard("LAB-101")?.textContent?.includes("CI-3142"))
        throw Error("An alert recovery appeared to resolve the ticket or exposed an unrelated incident");
      await visitAndReturn(sharedStatus(), "KUMA-1", jira.closest(".msg")!);
      await visitAndReturn(statusLink("KUMA-1","LAB-101")!, "LAB-101", note);
      if (!jira.querySelector<HTMLButtonElement>(".reviewPanel button")!.disabled)
        throw Error("Empty impact confirmation allowed");
      await wait(() => statusState() === "review" && !returnStatus()?.querySelector('[data-return-id="KUMA-1"]'));
      const goReview = returnStatus()!.querySelector<HTMLButtonElement>(".returnStatusJump")!;
      goReview.click();
      await wait(() => document.activeElement === note && !!jira.querySelector(".backToReturnStatus"));
      jira.querySelector<HTMLButtonElement>(".backToReturnStatus")!.click();
      await wait(() => document.activeElement === goReview);
      const beforeProof = await readWorkspace();
      const queueId = linked("CI-3142")!.closest<HTMLElement>(".msg")!.dataset.case!;
      const paymentProof = reviewFacts(jira, "alert", "KUMA-1", beforeProof.cases["KUMA-1"].sessions.standard.turns[0].evidence);
      const queueProof = reviewFacts(linked("CI-3142")!, "alert", queueId, beforeProof.cases[queueId].sessions.standard.turns[0].evidence);
      const current = paymentProof.facts.querySelector(".reviewNow")!.textContent!;
      if (!current.includes("KUMA-1") || !current.includes("已解除") ||
          !paymentProof.rows.includes("異常 (0)") || /QUEUE-|CI-3142/.test(paymentProof.facts.textContent!) ||
          !queueProof.rows.includes("Grafana " + queueId) || /KUMA-1|LAB-101/.test(queueProof.facts.textContent!))
        throw Error("Review mixed current status with historical or unrelated alert evidence");
      enterText(note, "已核對使用者端與服務現況");
      await wait(() => !!jira.querySelector(".reviewPanel button:enabled"));
      const proofToggle = paymentProof.proof.querySelector("summary")!;
      proofToggle.click();
      await wait(() => paymentProof.proof.open && paymentProof.proof.innerText.includes("異常 (0)"));
      proofToggle.click();
      await wait(() => !paymentProof.proof.open);
      const afterProof = await readWorkspace();
      if (!note.isConnected || note.value !== "已核對使用者端與服務現況" || !jira.querySelector("details")?.open ||
          afterProof.cases["LAB-101"].review?.at !== 0 || afterProof.model.generation !== beforeProof.model.generation ||
          afterProof.model.question || afterProof.model.queued.length || afterProof.pending.length)
        throw Error("Reading evidence altered the note, confirmed the ticket or dispatched work");
      jira.querySelector<HTMLButtonElement>(".reviewPanel button")!.click();
      await done(() => !!jira.querySelector<HTMLTextAreaElement>(".proposal textarea")?.value.includes("已核對使用者端") &&
        document.activeElement === jira.querySelector(".proposal textarea") &&
        jira.innerText.includes("可轉回給報單人") &&
        !!linked("CI-3142")?.querySelector("summary")?.textContent?.includes("請確認使用者能否正常操作") && !sourceToggle());
      const queueNote = () => linked("CI-3142")?.querySelector<HTMLTextAreaElement>(".reviewPanel label textarea");
      const queueResume = () => document.querySelector('.resumeReview[data-review-id="CI-3142"]');
      const resumeReply = () => document.querySelector<HTMLButtonElement>('.resumeReply[data-reply-id="LAB-101"]');
      const initialEdit = "來源中斷前的暫時改寫";
      enterText(jira.querySelector<HTMLTextAreaElement>(".proposal textarea")!, initialEdit);
      enterText(queueNote()!, "來源中斷前的未確認筆記");
      await wait(() => !!queueResume() && resumeReply()?.dataset.kind === "draft");
      if (document.querySelector('.resumeReview[data-review-id="LAB-101"]'))
        throw Error("An approved ticket still has a review note shortcut");
      document.querySelector<HTMLButtonElement>(".moreTools")!.click();
      await wait(() => !!document.querySelector(".askUnfinished"));
      document.querySelector<HTMLButtonElement>(".askUnfinished")!.click();
      const editKind = (id: string) => document.querySelector<HTMLButtonElement>(
        '.unfinishedEdits .unfinishedJump[data-edit-id="' + id + '"]')?.dataset.kind;
      const editNotice = () => document.querySelector(".unfinishedEdits .unfinishedEmpty")?.textContent;
      await wait(() => editKind("LAB-101") === "draft" && editKind("CI-3142") === "review");
      document.querySelector<HTMLButtonElement>(".workStrip button")!.click();
      const liveEntry = () => document.querySelector<HTMLButtonElement>('.workOverview [data-topic="LAB-101"]');
      await wait(() => liveEntry()?.dataset.targetKind === "draft");
      const overview = liveEntry()!.closest(".workOverview")!;
      if (liveEntry()!.dataset.updated || !liveEntry()!.textContent?.includes("核對轉回草稿"))
        throw Error("A fresh overview did not show the valid draft");
      await visitFromAnswer(overview, "LAB-101", "draft", jira.querySelector(".proposal textarea")!);
      const position = liveEntry()!.querySelector(".overviewIndex")!.textContent;
      const lookup = document.querySelector<HTMLInputElement>(".composer input")!;
      enterText(lookup, "第 " + position + " 張可以轉回嗎？");
      await wait(() => !sendButton().disabled &&
        !!document.querySelector(".pageReference")?.textContent?.includes("LAB-101"));
      sendButton().click();
      await wait(() => !lookup.value && statusState() === "ready");
      document.querySelector<HTMLButtonElement>(".moreTools")!.click();
      await wait(() => !!document.querySelector(".askFirstTask"));
      document.querySelector<HTMLButtonElement>(".askFirstTask")!.click();
      const firstPick = () => document.querySelector<HTMLButtonElement>(".firstTaskJump");
      const priorityLink = (id: string) => {
        const links = document.querySelectorAll<HTMLButtonElement>('.firstTask [data-priority-id="' + id + '"]');
        if (links.length > 1) throw Error("Priority listed the same ticket more than once");
        return links.item(0);
      };
      await wait(() => !!firstPick());
      if (priorityLink("LAB-101")?.dataset.editKind !== "draft" ||
          priorityLink("CI-3142")?.dataset.editKind !== "review")
        throw Error("Live priority omitted a pending edit on one of the two incidents");
      if (firstPick()?.dataset.firstId !== overview.querySelector<HTMLButtonElement>("[data-topic]")?.dataset.topic)
        throw Error("The live suggestion and the workspace disagreed on the first ready ticket");
      changes().click();
      await wait(() => !!row("LAB-101"));
      row("LAB-101")!.click();
      const { watchUnreadReview } = await import("./testReturnHint");
      const reviewUpdate = await watchUnreadReview(wait, readWorkspace);
      const returns = () => document.querySelector<HTMLButtonElement>(".nextSummary .returnToggle");
      const returnRow = (kind: "ready" | "check") =>
        document.querySelector<HTMLButtonElement>('.returnPanel .returnJump[data-case="LAB-101"][data-kind="' + kind + '"]');
      returns()!.click();
      await wait(() => statusState() === "ready" && !!returnRow("ready") && document.querySelectorAll(".returnPanel .returnJump").length === 1);
      await call("rendered", {step: 26});
      await done(() => blocked() && !log().includes("可轉回給報單人") &&
        !log().includes("可以轉回給報單人") && !jira.querySelector(".proposal") && !sourceToggle());
      if (statusState() !== "gap" || document.querySelector(".returnJump") ||
          !document.querySelector(".returnPanel")?.textContent?.includes("來源不完整"))
        throw Error("A stale suggestion survived the Jira outage");
      if (firstPick() || document.querySelector(".firstTask [data-priority-id]") || !document.querySelector(".firstTask .statusGap"))
        throw Error("Priority recommendation kept a stale ticket while Jira was down");
      if (queueResume() || queueNote() || resumeReply()) throw Error("Source gap left an invalid review or draft accessible");
      if (!editNotice()?.includes("不會保留") || document.querySelector(".unfinishedJump"))
        throw Error("Missing edit invalidation notice during outage");
      if (!overview.querySelector(".overviewGap") || liveEntry()?.dataset.updated !== "true" ||
          !liveEntry()?.textContent?.includes("來源待確認") || overview.textContent?.includes("轉回草稿"))
        throw Error("Work overview kept a stale draft or missed the unavailable source");
      if (!caseCard("LAB-101")?.querySelector(".statusGap") || !ticketStatus().textContent?.includes("來源待確認") ||
          caseCard("KUMA-1")?.textContent?.includes("轉回草稿"))
        throw Error("Case status retained a draft during an outage");
      returns()!.click();
      await reviewUpdate(false);
      await call("rendered", {step: 27});
      await done(() => ready() && jira.querySelector<HTMLTextAreaElement>(".reviewPanel textarea")?.value === "" &&
        !sourceToggle());
      await reviewUpdate(true);
      if (queueResume() || queueNote()?.value !== "" || resumeReply())
        throw Error("A replacement review restored a note from before the outage");
      if (!editNotice()?.includes("目前沒有") || document.querySelector(".unfinishedJump"))
        throw Error("Outage recovery restored stale entries in the live edit list");
      if (firstPick()?.dataset.targetKind !== "review" || document.querySelector(".firstTask .statusGap"))
        throw Error("Priority suggestion did not return to a review after the outage");
      if (document.querySelector(".firstTask [data-edit-kind]"))
        throw Error("Live priority restored edits from before the source outage");
      if (returns() || statusState() !== "review") throw Error("Unconfirmed tickets were offered for return");
      // A refreshed unread summary and a review share a destination but have
      // distinct focus targets. Keep the unread return while resuming the note.
      const pendingReview = jira.querySelector<HTMLTextAreaElement>(".reviewPanel label textarea")!;
      enterText(pendingReview, "來源恢復後再次核對");
      const resumeLinked = () => document.querySelector<HTMLButtonElement>('.resumeReview[data-review-id="LAB-101"]');
      await wait(() => !!resumeLinked());
      pendingReview.closest("details")!.open = false;
      const resumeButton = resumeLinked()!;
      resumeButton.focus();
      resumeButton.click();
      await wait(() => document.activeElement !== resumeButton);
      if (document.activeElement !== pendingReview || pendingReview.value !== "來源恢復後再次核對" ||
          !document.querySelector(".latestUnread") || !document.querySelector(".backToBrief"))
        throw Error("Resuming a refreshed linked review focused " + document.activeElement?.className);
      enterText(pendingReview, "");
      await wait(() => !resumeLinked());
      document.querySelector<HTMLButtonElement>(".backToBrief")!.click();
      await mark(28, () => !!row("CI-3142") && !!row("LAB-101") && document.activeElement === row("LAB-101"));
      const beforeRead = await call<Board>("action", {op:"read", id:"", value:""});
      for (const id of ["LAB-101","CI-3142"]) {
        const c=beforeRead.cases[id];
        if (c.prompt?.kind!=="review" || c.review?.at!==0 || c.review?.draft!=="" || c.source_check)
          throw Error("Approval survived a gap");
      }
      if (beforeRead.cases["CI-3142"].update?.events.includes("Invalidated"))
        throw Error("Unrelated ticket invalidated");
      const queue = row("CI-3142")!.closest(".briefGroup")!;
      if (!queue.querySelector('[data-target^="QUEUE-"]') || queue.querySelectorAll(".briefJump").length !== 2)
        throw Error("Wrong group to acknowledge");
      queue.querySelector<HTMLButtonElement>(".ackGroup")!.click();
      await wait(() => !row("CI-3142") && !!row("LAB-101") && !!row("REL-4827") &&
        document.querySelectorAll(".briefJump").length === 3);
      changes().click();
      const afterRead = await call<Board>("action", {op:"read", id:"", value:""});
      if (JSON.stringify(beforeRead.agent) !== JSON.stringify(afterRead.agent))
        throw Error("Reading changes altered the conversation");
      const schedule = await startTracking("LAB-101", 10, 60);
      await submitCase("LAB-101", "和哪一個事件有關？目前還需要做什麼？");
      await mark(29,()=>log().includes("平台 · 跨案關聯") && log().includes("系統關聯 · LAB-101 ↔ KUMA-1"));
      const ticket = () => linked("LAB-101")!;
      const answer = document.querySelector('.msg > .topicLinks [data-topic="LAB-101"][data-target-kind]')!.closest(".msg")!;
      if (answer.querySelector(".laterUpdates, .answerComment"))
        throw Error("Premature update or comment link on a new answer");
      await visitFromAnswer(answer, "KUMA-1", "recovery", ticket().closest(".msg")!);
      const editor = ticket().querySelector("details")!;
      if (editor.open) editor.querySelector("summary")!.click();
      await visitFromAnswer(answer, "LAB-101", "review", editor.querySelector(".reviewPanel textarea")!);
      await visitFromAnswer(overview, "LAB-101", "review", editor.querySelector(".reviewPanel textarea")!);
      if (!editor.open || linked("CI-3142")?.querySelector("details[open]"))
        throw Error("Wrong recovery editor opened");
      const {linkedSequence} = await import("./testWorkSequence");
      const sequence = linkedSequence(overview, "LAB-101", wait);
      await sequence.start();
      await sequence.advance("待人工覆核", editor.querySelector(".reviewPanel textarea")!);
      const correlation = (await readWorkspace()).agent.messages.at(-1)!;
      const linkedProof = reviewFacts(ticket(), "linked", "LAB-101", correlation.evidence);
      if (!linkedProof.rows.includes("Jira LAB-101") || !linkedProof.rows.includes("Uptime Kuma KUMA-1") ||
          !linkedProof.rows.includes("正常 (1)") || linkedProof.rows.includes("異常 (0)"))
        throw Error("Latest linked evidence did not replace the earlier alert investigation");
      const sharedProof = answer.querySelector<HTMLDetailsElement>(":scope > .proofList")!;
      await findEvidence("LAB-101", sharedProof, "KUMA-1");
      if (!sharedProof.textContent?.includes("Jira LAB-101") ||
          !sharedProof.textContent.includes("Uptime Kuma KUMA-1") ||
          !sharedProof.textContent.includes("正常 (1)") || sharedProof.textContent.includes("異常 (0)"))
        throw Error("Finder missed the latest shared investigation");
      enterText(editor.querySelector("textarea")!, "已再次核對服務現況");
      await wait(() => !!editor.querySelector(".reviewPanel button:enabled"));
      editor.querySelector<HTMLButtonElement>(".reviewPanel button")!.click();
      lookup.focus();
      await wait(() => !!ticket().querySelector(".proposal textarea") && !!ticket().querySelector(".recordReply"));
      if (document.activeElement !== lookup) throw Error("A delayed confirmation stole composer focus");
      switchButton(ticket(), 10);
      const minutes = ticket().querySelector<HTMLInputElement>('.followupControls input[type="number"]')!;
      enterText(minutes,"0");
      await wait(() => !!ticket().querySelector(".recordReply:disabled"));
      enterText(minutes,"15");
      await wait(() => !!ticket().querySelector(".recordReply:enabled"));
      const prepared = (await readWorkspace()).cases["LAB-101"];
      const draft = ticket().querySelector<HTMLTextAreaElement>(".proposal textarea")!;
      if (draft.value !== prepared.review?.draft || draft.value === initialEdit || resumeReply())
        throw Error("Reapproval restored an invalidated reply or a timing edit created a shortcut");
      const edited = draft.value + "（已核對）";
      enterText(draft, edited);
      await visitFromAnswer(answer, "LAB-101", "draft", draft);
      const beforeComment = resumeReply();
      if (beforeComment?.dataset.kind !== "draft" || editKind("LAB-101") !== "draft")
        throw Error("An edited approval has no resume link");
      returns()!.click();
      await mark(30, () => draft.value===edited && minutes.value==="15" && !!returnRow("ready"));
      await done(() => !!ticket().querySelector(".ownComment"));
      if (statusState() !== "check" || returnRow("ready") || !returnRow("check") || ticket().textContent?.includes("可轉回給報單人"))
        throw Error("A public comment still prompts another reply");
      returnRow("check")!.click();
      await wait(() => !document.querySelector(".returnPanel") && document.activeElement === minutes);
      if (!liveEntry()?.textContent?.includes("確認是否已回覆") || overview.textContent?.includes("核對轉回草稿"))
        throw Error("Own comment did not withdraw the old overview's return offer");
      await visitFromAnswer(overview, "LAB-101", "draft", minutes);
      if (!ticketStatus().textContent?.includes("確認是否已回覆")) throw Error("Case status missed the public comment");
      checkTicketReply("missing");
      await visitAndReturn(ticketStatus(), "LAB-101", minutes);
      const checkEdited = resumeReply();
      const checkPriority = priorityLink("LAB-101");
      if (checkPriority?.dataset.editKind !== "check" || !checkPriority.textContent?.includes("確認是否已回覆"))
        throw Error("Live priority did not account for the operator's own comment");
      checkPriority.click();
      await wait(() => document.activeElement === minutes && !!ticket().querySelector(".backToFirstTask"));
      ticket().querySelector<HTMLButtonElement>(".backToFirstTask")!.click();
      await wait(() => document.activeElement === checkPriority);
      if (beforeComment.isConnected || checkEdited?.dataset.kind !== "check" || editKind("LAB-101") !== "check" ||
          !checkEdited.ariaLabel?.includes("確認是否已回覆") ||
          ticket().querySelector(".reviewPanel .proposal")!.textContent?.includes("未送出"))
        throw Error("The modified reply still suggested posting after an operator comment");
      checkEdited.focus();
      checkEdited.click();
      await wait(() => document.activeElement === minutes);
      const beforeSwitch = await readWorkspace();
      const seen = beforeSwitch.cases["LAB-101"];
      if (!prepared.source_version || seen.reply_base!==prepared.source_version ||
          seen.contact || seen.prompt?.kind!=="draft" || seen.review?.revision!==prepared.review?.revision ||
          seen.update?.seq!==prepared.update?.seq || !draft.isConnected || draft.value!==edited ||
          !minutes.isConnected || minutes.value!=="15")
        throw Error("Own comment was treated as confirmation or discarded pending input");
      if (JSON.stringify(beforeSwitch.model.follows["LAB-101"]) !== JSON.stringify(schedule))
        throw Error("Editing a draft or seeing an own comment stopped the schedule");
      switchButton(ticket(), 10).click();
      const waitingShown = () => !!ticket().querySelector(".replyWait") && !ticket().querySelector(".proposal") &&
        !!document.querySelector(".nextSummary")?.textContent?.includes("等待更新 1 件");
      await done(waitingShown);
      if (resumeReply() || editKind("LAB-101")) throw Error("A recorded reply was still offered as an edited draft");
      if (!firstPick() || priorityLink("LAB-101"))
        throw Error("Priority suggestion kept a pending follow-up instead of actionable work");
      if (returns() || statusState() !== "waiting") throw Error("Recorded reply stayed on the return list");
      const baseline = await readWorkspace();
      const waiting = baseline.cases["LAB-101"];
      if (liveEntry()?.querySelector("time")?.dateTime !== new Date(waiting.contact!.next! * 1000).toISOString())
        throw Error("Work overview missed the new follow-up deadline");
      if (ticketStatus().querySelector<HTMLTimeElement>(".statusWork time")?.dateTime !== liveEntry()?.querySelector("time")?.dateTime ||
          !ticketStatus().textContent?.includes("等待更新"))
        throw Error("Case status did not follow the ticket deadline");
      if (!ticket().querySelector(".replyWait .switchedFollow")?.textContent?.includes("已停止") ||
          waiting.contact?.stopped_follow !== true || baseline.model.follows["LAB-101"] ||
          !document.querySelector('.scheduleToggle[data-tracking="0"]') || baseline.model.generation !== beforeSwitch.model.generation ||
          baseline.model.question || baseline.model.queued.length || baseline.pending.length ||
          JSON.stringify(beforeSwitch.agent) !== JSON.stringify(baseline.agent))
        throw Error("Switching reminders left a schedule, started a job or changed the conversation");
      if (!waiting.contact || !waiting.contact.next || waiting.contact.next-waiting.contact.at!==900 ||
          waiting.prompt?.kind!=="follow_up" || waiting.prompt.until!==waiting.contact.next ||
          !waiting.source_version || !waiting.update || waiting.reply_base!==prepared.source_version)
        throw Error("Incorrect local follow-up deadline");
      checkTicketReply("waiting", waiting.contact.next);
      await visitFromAnswer(answer, "LAB-101", "follow_up", ticket().querySelector(".replyWait input")!);
      // An operator's own public comment advances Jira's revision but leaves the deadline intact.
      // A timing edit opened before the comment must still require a fresh confirmation.
      const activeDelay = () => ticket().querySelector<HTMLInputElement>(".replyWait input")!;
      enterText(activeDelay(), "20");
      const schedules = document.querySelector<HTMLButtonElement>(".scheduleToggle")!;
      schedules.click();
      const retime = () => document.querySelector<HTMLButtonElement>('.schedulePanel .scheduleRetimer[data-case="LAB-101"]');
      const followupDialog = () => document.querySelector<HTMLDialogElement>(".schedulePanel dialog.reminderDialog[open]");
      await wait(() => !!retime() && activeDelay().value === "20");
      retime()!.click();
      await mark(31, () => waitingShown() && !!followupDialog()?.querySelector(".saveReminder:enabled"));
      const ownShown = () => waitingShown() && !!ticket().querySelector(".replyWait .ownComment");
      const verifyWaiting = (board: Board) => {
        const c = board.cases["LAB-101"];
        checkTicketReply("waiting", c.contact?.next ?? undefined);
        if (!c.source_version || c.source_version===waiting.source_version || c.reply_base!==waiting.reply_base ||
            c.contact?.stopped_follow !== true || board.model.follows["LAB-101"] ||
            c.changed || c.reply_comment || c.prompt?.kind!=="follow_up" || c.prompt.until!==waiting.prompt?.until ||
            c.contact?.at!==waiting.contact?.at || c.contact?.next!==waiting.contact?.next ||
            c.update?.seq!==waiting.update?.seq || c.review?.draft!==waiting.review?.draft ||
            c.sessions.standard || board.model.generation!==baseline.model.generation || board.pending.length)
          throw Error("Own comment changed the follow-up, draft, unread sequence or dispatch count");
      };
      await done(async () => ownShown() &&
        (await readWorkspace()).cases["LAB-101"].source_version!==waiting.source_version);
      const own = await readWorkspace();
      verifyWaiting(own);
      await wait(() => !!followupDialog()?.querySelector("[role=alert]") && !followupDialog()?.querySelector(".saveReminder"));
      followupDialog()!.querySelector<HTMLButtonElement>(".cancelReminder")!.click();
      await wait(() => !followupDialog() && !!retime() && document.activeElement === retime());
      schedules.click();
      await wait(() => !document.querySelector(".schedulePanel"));
      const confirmNew = () => ticket().querySelector<HTMLButtonElement>(".replyWait [role=alert] button");
      if (!confirmNew() || !ticket().querySelector(".extendReply:disabled") || activeDelay().value !== "20")
        throw Error("Inline follow-up edit silently adopted an unseen Jira revision");
      confirmNew()!.click();
      await wait(() => !confirmNew() && !!ticket().querySelector(".extendReply:enabled"));
      verifyWaiting(await readWorkspace());
      if (answer.querySelector(".laterUpdates")) throw Error("Own comments flagged an outdated investigation");
      await mark(32, ownShown);
      // jira_at advances only after a successful, committed poll.
      await done(async () => {
        const repeat = await readWorkspace();
        if (repeat.jira_at<=own.jira_at) return false;
        verifyWaiting(repeat);
        if (repeat.cases["LAB-101"].source_version!==own.cases["LAB-101"].source_version)
          throw Error("Expected an unchanged Jira revision");
        return true;
      });
      const question = () => document.querySelector<HTMLInputElement>(".composer input")!;
      const unsent = "付款服務還需要核對哪些紀錄？";
      enterText(question(), unsent);
      await wait(() => question().value === unsent);
      await sequence.start();
      sequence.waiting();
      const overlap = watchReplyCheck("LAB-101");
      overlap.absent();
      const replyTasks = () => document.querySelector<HTMLButtonElement>(".nextSummary .replyTasksShortcut");
      if (replyTasks()) throw Error("A waiting registration was counted as active work");
      const scoped = await selectCase("LAB-101");
      const followUp = "這張單還有哪些資料需要確認？";
      enterText(scoped, followUp);
      await wait(() => scoped.value === followUp && !sendButton().disabled);
      document.querySelector<HTMLButtonElement>(".composer .inspectCheck")!.click();
      const preview = () => document.querySelector<HTMLDialogElement>("dialog.checkPreview[open]");
      const notice = () => preview()?.querySelector(".checkWarning")?.textContent || "";
      const originalProof = () => JSON.stringify(Array.from(preview()!.querySelectorAll(".proofRow"),
        row => row.textContent)) === JSON.stringify(correlation.evidence);
      await wait(() => !!preview());
      if (!originalProof() || notice().includes("告警已解除") || notice().includes("工單已更新"))
        throw Error("Prior recovery or own comments presented as a new change");
      await mark(33, () => ownShown() && scoped.value === followUp);
      await done(() => !!document.querySelector(".nextSummary .gap") && waitingShown());
      sequence.gap();
      overlap.absent();
      if (!notice().includes("來源待確認") || !originalProof())
        throw Error("Source outage displaced the open investigation or missed its warning");
      const interrupted = await readWorkspace();
      const held = interrupted.cases["LAB-101"];
      checkTicketReply("gap", waiting.contact.next);
      if (statusState() !== "waiting" || !returnStatus()?.textContent?.includes("來源待確認") ||
          !interrupted.jira_error || sourceToggle() || replyTasks() || held.reply_comment ||
          held.source_version !== own.cases["LAB-101"].source_version ||
          held.contact?.next !== waiting.contact.next || held.prompt?.kind !== "follow_up")
        throw Error("Jira gap lost the follow-up or exposed a premature check");
      await call("rendered", {step:35});
      await done(() => !!ticket().querySelector(".recoveryHold")?.textContent?.includes("工單已更新") &&
        !ticket().querySelector(".replyWait, .proposal") && !document.querySelector(".nextSummary")?.textContent?.includes("等待更新"));
      if (notice().includes("來源待確認") || !notice().includes("工單已更新") ||
          !notice().includes("待補查") || !originalProof())
        throw Error("Open preview missed a ticket edit after source recovery");
      preview()!.querySelector<HTMLButtonElement>(".backToDraft")!.click();
      await wait(() => document.activeElement === scoped && scoped.value === followUp);
      await leaveCase(unsent);
      const retry = document.querySelector('.msg[data-current][data-case="LAB-101"] .recheckCase')!;
      if (statusState() !== "retry") throw Error("Updated Jira ticket still appeared to be waiting for a reply");
      await sequence.advance("待補查", retry);
      if (question().value !== unsent) throw Error("Advancing to the updated ticket lost the draft");
      returnStatus()!.querySelector<HTMLButtonElement>(".returnStatusJump")!.click();
      await wait(() => document.activeElement === retry);
      document.querySelector<HTMLButtonElement>(".backToReturnStatus")!.click();
      await wait(() => document.activeElement === returnStatus()?.querySelector(".returnStatusJump"));
      await visitUpdate(answer, "LAB-101", "updated", retry);
      await visitFromAnswer(answer, "LAB-101", "retry", retry);
      await visitFromAnswer(overview, "LAB-101", "retry", retry);
      await visitAndReturn(ticketStatus(), "LAB-101", retry);
      if (ticketStatus().querySelector(".statusWork time") || ticketStatus().dataset.targetKind !== "retry" ||
          sharedStatus().dataset.targetKind !== "recovery")
        throw Error("A new ticket update confused the follow-up with the recovered alert");
      if (liveEntry()?.querySelector("time")) throw Error("Stale deadline after the Jira update");
      const beforeJump = await readWorkspace();
      overlap.direct();
      await wait(() => document.activeElement === retry);
      if (question().value !== unsent) throw Error("Direct reply recheck lost the question");
      const prompt = sourceToggle();
      if (prompt?.textContent?.trim() !== "來源已恢復 · 待補查 1 件" ||
          prompt.getAttribute("aria-expanded") !== "false" || document.querySelector(".nextSummary .gap"))
        throw Error("Expected a single collapsed recovery check");
      prompt.click();
      const check = () => document.querySelector<HTMLButtonElement>('.sourceChecks button[data-source-check="LAB-101"][data-state="retry"]');
      await wait(() => prompt.getAttribute("aria-expanded") === "true" && !!check());
      if (document.querySelectorAll(".sourceChecks button").length !== 1 || !check()?.textContent?.includes("LAB-101") ||
          check()?.querySelector("strong")?.innerText !== "回覆後待補查")
        throw Error("Recovery checks mixed unrelated issues");
      check()!.click();
      await wait(() => !document.querySelector(".sourceChecks") && document.activeElement === retry);
      if (question().value !== unsent) throw Error("Recovery navigation discarded an unsent question");
      const afterJump = await readWorkspace();
      const mixed = afterJump.cases["LAB-101"];
      if (mixed.source_check !== "retry" || Object.values(afterJump.cases).filter(c => c.source_check).length !== 1)
        throw Error("Only the updated Jira ticket should need investigation");
      if (mixed.sessions.standard || afterJump.model.generation !== baseline.model.generation || afterJump.pending.length ||
          mixed.update?.seq !== beforeJump.cases["LAB-101"].update?.seq ||
          afterJump.agent.messages.at(-1)?.number !== beforeJump.agent.messages.at(-1)?.number)
        throw Error("Navigation dispatched work, queued a write, changed unread state or added a message");
      if (!mixed.source_version || mixed.source_version===own.cases["LAB-101"].source_version || mixed.reply_base ||
          mixed.prompt?.kind!=="retry" || mixed.contact?.at!==waiting.contact.at || mixed.contact?.next!==null ||
          !mixed.update || mixed.update.seq<=waiting.update.seq || !mixed.update.events.includes("Edited"))
        throw Error("An operator comment hid another user's update");
      const comment = mixed.reply_comment;
      if (!comment || comment.registered !== waiting.contact.at || comment.at <= comment.registered ||
          comment.from !== own.cases["LAB-101"].source_version || comment.through !== mixed.source_version)
        throw Error("The public comment did not match this registration and Jira revision");
      checkTicketReply("comment", comment.at);
      await call("rendered",{step:34});
      document.querySelector<HTMLButtonElement>(".moreTools")!.click();
      await wait(() => !!find("每日總結"));
      find("每日總結")!.click();
      await done(() => !!document.querySelector('.messages .msg h3') && log().includes("今日新開工單"));
      const recap = (await readWorkspace()).agent.messages.at(-1)!;
      if (recap.daily_start === undefined || question().value !== unsent)
        throw Error("Daily summary was not saved or replaced an unsent question");
      const replies = document.querySelector<HTMLDetailsElement>(".messages .dailyReplies")!;
      if (mixed.contact.at >= recap.daily_start) {
        replies.querySelector("summary")!.click();
        const changed = () => replies.querySelector<HTMLButtonElement>(
          '.dailyReply[data-reply-id="LAB-101"][data-state="changed"] button');
        await wait(() => !!changed());
        if (replies.querySelectorAll(".dailyReply").length !== 1 || changed()!.querySelectorAll("time").length !== 1)
          throw Error("The mixed Jira edit duplicated a registration or left a stale follow-up deadline");
        await visitAndReturn(changed()!, "LAB-101", retry);
        if (question().value !== unsent) throw Error("Checking the registered reply changed the unsent question");
      } else if (!replies.querySelector("summary")?.textContent?.includes("0 張")) {
        throw Error("A prior-day registration was counted in today's replies");
      }
      const prior = afterJump.agent.messages.at(-1)!;
      if (prior.time >= recap.daily_start) {
        const questions = document.querySelector<HTMLDetailsElement>(".messages .dailyQuestions")!;
        questions.querySelector("summary")!.click();
        await wait(() => questions.querySelectorAll(".dailyAnswer").length === 1);
        const link = questions.querySelector<HTMLButtonElement>(".dailyAnswer")!;
        if (link.dataset.answerNumber !== String(prior.number) ||
            !["KUMA-1", "LAB-101", "有後續進度"].every(label => link.innerText.includes(label)))
          throw Error("Missing scope or later update on the original daily question");
        link.click();
        await wait(() => document.activeElement === answer);
        await visitUpdate(answer, "LAB-101", "updated", retry);
        answer.querySelector<HTMLButtonElement>(".backToList")!.click();
        await wait(() => document.activeElement === link);
        if (question().value !== unsent) throw Error("Daily question changed the active draft");
      }
      // The lab can cross local midnight. Only check recoveries from this day.
      const resolved = Object.values(afterJump.cases).filter(c =>
        c.alert && c.closed && c.updated >= recap.daily_start!);
      if (resolved.length) {
        const details = document.querySelector<HTMLDetailsElement>(".messages .dailyActivity")!;
        details.querySelector("summary")!.click();
        await wait(() => details.querySelectorAll(".dailyRelated").length === resolved.length);
        for (const alert of resolved) {
          const row = details.querySelector<HTMLElement>(`[data-daily-id="${alert.id}"]`)!;
          const related = Object.values(afterJump.cases).find(c => !c.alert && c.signal?.owner === alert.id)!;
          const link = row.querySelector<HTMLButtonElement>(".dailyRelated [data-daily-target]")!;
          if (link.dataset.dailyTarget !== related.id || !link.innerText.includes("未結"))
            throw Error("Recovered alert did not link to its own open ticket");
          const turn = alert.sessions.standard.turns[0];
          if (turn.time >= recap.daily_start && !row.textContent?.includes(turn.evidence[0]))
            throw Error("Daily summary changed original evidence after recovery");
          if (related.id === "LAB-101") await visitAndReturn(link, related.id, retry);
        }
      }
      if (replyTasks()?.textContent?.trim() !== "回覆後待辦 1 件")
        throw Error("A mixed edit after a recorded reply did not return to the operator");
      replyTasks()!.click();
      const replyCard = () => document.querySelector('.workOverview[data-query="reply_tasks"]');
      await done(() => !!replyCard());
      const registeredTask = replyCard()!.querySelector<HTMLButtonElement>('[data-topic="LAB-101"]');
      if (!registeredTask || replyCard()!.querySelectorAll("[data-topic]").length !== 1 ||
          registeredTask.dataset.targetKind !== "retry" || !registeredTask.innerText.includes("待補查") ||
          registeredTask.querySelector<HTMLTimeElement>(".replyRegistration time")?.dateTime !==
            new Date(mixed.contact.at * 1000).toISOString() || registeredTask.querySelector(".replyInactive, .overviewAction time"))
        throw Error("The follow-up list confused the registered ticket, deadline and linked incident");
      await visitAndReturn(registeredTask, "LAB-101", retry);
      const suggestedTask = firstPick();
      if (suggestedTask?.dataset.firstId !== "LAB-101" || suggestedTask.dataset.targetKind !== "retry" ||
          !suggestedTask.innerText.includes("回覆後待補查"))
        throw Error("The changed Jira ticket did not outrank lower-priority reviews");
      await visitAndReturn(suggestedTask, "LAB-101", retry);
      overlap.finish();
      const afterReplies = await readWorkspace();
      if (question().value !== unsent || afterReplies.model.generation !== afterJump.model.generation ||
          afterReplies.pending.length || afterReplies.cases["LAB-101"].update?.seq !== mixed.update.seq)
        throw Error("Reviewing reply tasks altered the active draft, unread state or dispatch count");
      // Wait for a committed repeat of the mixed revision, not just another UI tick.
      await done(async () => {
        const repeat = await readWorkspace();
        if (repeat.jira_at <= afterReplies.jira_at) return false;
        const c = repeat.cases["LAB-101"];
        if (repeat.jira_error || c.source_version !== mixed.source_version ||
            JSON.stringify(c.reply_comment) !== JSON.stringify(comment) || c.update?.seq !== mixed.update?.seq ||
            c.source_check !== "retry" || c.prompt?.kind !== "retry" || c.contact?.next !== null ||
            repeat.agent.messages.at(-1)?.number !== afterReplies.agent.messages.at(-1)?.number ||
            repeat.model.generation !== afterReplies.model.generation || repeat.model.question ||
            repeat.model.queued.length || repeat.pending.length || question().value !== unsent)
          throw Error("Repeated Jira revision changed evidence, unread state, work or conversation");
        return true;
      });
      await finishShift(afterReplies, overview, recap.number, wait);
      checkReplyComment("LAB-101", mixed.contact.at >= recap.daily_start);
      checkTicketReply("comment", comment.at);
      await call("rendered",{step:36});
      await call("rendered",{step:37});
      await call("rendered",{step:38});
      await call("rendered",{step:39});
      try {
        await checkCommentViews("LAB-101", answer, unsent, readWorkspace, wait, done);
      } catch (error) {
        await call("smoke_done", {failure:String(error)});
        return;
      }
      await call("rendered",{step:40});
      await call("smoke_done");
      return;
    }
    if (initial.kuma) {
      const log = () => document.querySelector<HTMLElement>(".messages")?.innerText || "";
      find("主動巡檢")!.click();
      await done(() => document.body.innerText.includes("ade-payment") && document.body.innerText.includes("正常"));
      find("值班對話")!.click();
      await call("rendered", {step: 10});
      await done(() => log().includes("ade-payment") && log().includes("Uptime Kuma KUMA-1"));
      await call("rendered", {step: 11});
      await done(() => log().includes("監控狀態未知"));
      if (log().includes("告警解除")) throw Error("premature recovery");
      await call("rendered", {step: 12});
      await done(() => log().includes("告警解除") && log().includes("Uptime Kuma 已回報正常"));
      await call("rendered", {step: 13});
      await call("smoke_done");
      return;
    }
    await done(
      () =>
        !!document.querySelector('[data-case="REL-4827"] .proposal textarea') &&
        document.querySelectorAll(".messages .proofList").length >= 3,
    );
    // Replay a worker result without invoking a model. WebKit may report
    // layout rectangles even for descendants of a collapsed <details>.
    const example = document.createElement("div");
    example.className = "msg";
    example.style.cssText = "position:fixed;left:-2000px;top:0;width:380px";
    document.body.append(example);
    const checkView = createRoot(example);
    const sample = "來源 · 工作 1234567890 · <b>原文</b>";
    try {
      const render = (gap: string) => checkView.render(<>
        <InvestigationBrief conclusion="查證完成" advice={{gap, next:"核對來源"}}/>
        <Evidence raw rows={[sample]}/>
      </>);
      render("待補紀錄");
      await wait(() => !!example.querySelector('[data-part="gap"]'));
      const list=example.querySelector<HTMLDetailsElement>("details")!;
      const summary=list.querySelector("summary")!;
      const collapsed=list.offsetHeight;
      if (list.open || collapsed !== summary.offsetHeight || list.innerText.includes(sample))
        throw Error("Evidence visible before expansion");
      summary.click();
      await wait(() => list.open && list.offsetHeight > collapsed && list.innerText.includes(sample));
      if (list.querySelector(".proofRow")?.textContent !== sample || list.querySelector("b"))
        throw Error("Source identifier or text changed");
      summary.click();
      render("");
      await wait(() => !list.open && list.offsetHeight === collapsed && !example.querySelector('[data-part="gap"]'));
      if (example.querySelector('[data-part="next"]')?.textContent !== "核對來源")
        throw Error("Missing next step");

      // Use only a cloned board. No investigation, approval or clipboard action.
      const snapshot = await readWorkspace();
      const reviewCase = Object.values(snapshot.cases).find(c => c.prompt?.kind === "review")!;
      const reviewTurn = lastInvestigation(reviewCase.sessions.standard.turns)!;
      const gapText = "尚需確認用戶端結果 · " + "X".repeat(380);
      reviewTurn.advice = {gap:gapText, next:"核對用戶端"};
      reviewTurn.evidence = Array.from({length:8}, (_, i) => sample + i + "Y".repeat(260));
      const renderReview = () => checkView.render(<ReviewEditors b={snapshot} now={Math.floor(Date.now()/1000)}>
        <ReviewPanel b={snapshot} c={reviewCase} facts={buildReviewFacts(snapshot, reviewCase)}
          act={async () => {throw Error("Unexpected approval")}}/>
      </ReviewEditors>);
      renderReview();
      await wait(() => !!example.querySelector(".reviewGap")?.textContent?.includes(gapText));
      const proof = example.querySelector<HTMLDetailsElement>(".reviewFacts .proofList")!;
      const field = example.querySelector("textarea")!;
      if (proof.open || field.value) throw Error("Review should wait for input");
      proof.querySelector("summary")!.click();
      await wait(() => proof.open && proof.innerText.includes(sample));
      if (example.scrollWidth > example.clientWidth + 1 || proof.scrollHeight <= proof.clientHeight ||
          proof.getBoundingClientRect().bottom > field.getBoundingClientRect().top ||
          proof.querySelectorAll(".proofRow").length !== 8 || proof.querySelector(".proofRow b"))
        throw Error("Long review context overflowed or changed raw evidence");
      snapshot.unknown=true;
      renderReview();
      await wait(() => !example.querySelector(".reviewFacts,textarea,button"));
    } finally {
      checkView.unmount();
      example.remove();
    }
    const firstTask = () => document.querySelector<HTMLElement>(".taskRow");
    await wait(() => firstTask()?.dataset.kind === "alert");
    const alertId = firstTask()!.dataset.task;
    firstTask()!.querySelector<HTMLButtonElement>(".deferTask")!.click();
    await wait(() => firstTask()?.dataset.kind === "review");
    const task = firstTask()!.dataset.task;
    firstTask()!.querySelector<HTMLButtonElement>(".jumpTask")!.click();
    await wait(() => document.activeElement?.matches(".reviewPanel textarea") === true &&
      document.activeElement.closest<HTMLElement>(".msg")?.dataset.case === task);
    const area = document.activeElement!.getBoundingClientRect();
    const viewport = document.querySelector(".messages")!.getBoundingClientRect();
    if (area.top < viewport.top || area.bottom > viewport.bottom) throw Error("Review not in view");
    document.querySelector<HTMLButtonElement>(".toggleTasks")!.click();
    await wait(() => document.querySelectorAll(".taskRow").length === 2);
    const delayed = Array.from(document.querySelectorAll<HTMLElement>(".taskRow"))
      .find(row => row.dataset.task === alertId)!;
    if (!delayed.innerText.includes("現在處理")) throw Error("Missing reminder");
    delayed.querySelector<HTMLButtonElement>(".deferTask")!.click();
    await wait(() => firstTask()?.dataset.task === alertId);
    document.querySelector<HTMLButtonElement>(".toggleTasks")!.click();
    firstTask()!.querySelector<HTMLButtonElement>(".observeTask")!.click();
    await wait(() => firstTask()?.dataset.kind === "review" &&
      !!document.querySelector(".nextSummary")?.textContent?.includes("觀察中 1 件"));
    document.querySelector<HTMLButtonElement>(".toggleTasks")!.click();
    await wait(() => !!document.querySelector(".takeBack"));
    document.querySelector<HTMLButtonElement>(".takeBack")!.click();
    await wait(() => firstTask()?.dataset.task === alertId && !!firstTask()?.querySelector(".observeTask"));
    document.querySelector<HTMLButtonElement>(".toggleTasks")!.click();
    if (document.querySelector(".composer select")) throw Error("Unexpected per-message picker");
    find("設定")!.click();
    await wait(() => !!document.querySelector(".chatModel"));
    const policy = document.querySelector<HTMLInputElement>(".notifyCompleted")!;
    if (policy.checked) throw Error("Unexpected completion opt-in");
    policy.click();
    await wait(() => policy.checked);
    const selector = document.querySelector<HTMLSelectElement>(".chatModel")!;
    if (selector.value !== "platform") throw Error("Unexpected cloud default");
    if (Array.from(selector.options, option => option.value).sort().join() !== "opencode,platform")
      throw Error("Unexpected model provider in settings");
    selector.value = "opencode";
    selector.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => document.querySelector(".preferences .sourceRow b")?.textContent === "OpenCode");
    find("值班對話")!.click();
    await wait(() => !!document.querySelector(".chatTop")?.textContent?.includes("主 Agent · OpenCode"));
    find("設定")!.click();
    await wait(() => !!document.querySelector(".chatModel"));
    if (!document.querySelector<HTMLInputElement>(".notifyCompleted")?.checked) throw Error("Lost notification policy");
    document.querySelector<HTMLInputElement>(".notifyCompleted")!.click();
    await wait(() => !document.querySelector<HTMLInputElement>(".notifyCompleted")?.checked);
    const saved = document.querySelector<HTMLSelectElement>(".chatModel")!;
    if (saved.value !== "opencode") throw Error("Lost workspace selection");
    saved.value = "platform";
    saved.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => document.body.innerText.includes("平台 · 來源摘要"));
    find("值班對話")!.click();
    await wait(() => !!document.querySelector(".chatTop")?.textContent?.includes("來源摘要"));
    const composer = document.querySelector<HTMLInputElement>(".composer input")!;
    enterText(composer, "工作總覽");
    document.querySelector<HTMLButtonElement>(".workStrip button")!.click();
    await wait(() => !!document.querySelector(".messages")?.textContent?.includes("未結工作共 3 件 · 第 1/1 頁"));
    if (composer.value !== "工作總覽") throw Error("Shortcut erased unsent text");
    enterText(composer, "");
    const topic = document.querySelector<HTMLButtonElement>('.topicLinks [data-topic="REL-4827"]')!;
    topic.click();
    await wait(() => document.activeElement?.matches('.msg[data-case="REL-4827"][data-current]') === true);
    const focused = document.activeElement!;
    const feed = document.querySelector(".messages")!.getBoundingClientRect();
    const top = focused.getBoundingClientRect().top;
    if (!focused.getClientRects().length || top < feed.top - 1 || top >= feed.bottom)
      throw Error("Topic outside conversation");
    focused.querySelector<HTMLButtonElement>(".backToList")!.click();
    await wait(() => document.activeElement === topic);
    document.querySelector<HTMLButtonElement>(".changesButton")!.click();
    await wait(() => document.querySelectorAll(".briefGroup").length === 3);
    document.querySelector<HTMLButtonElement>(".showHistory")!.click();
    await wait(() => !!document.querySelector(".ackChanges") && !!document.querySelector(".messages")?.textContent?.includes("未讀異動共 3 件"));
    document.querySelector<HTMLButtonElement>(".ackChanges")!.click();
    await wait(() => !document.querySelector(".ackChanges") && !!document.querySelector(".changesButton")?.textContent?.includes("0"));
    const tools = document.querySelector<HTMLButtonElement>(".moreTools")!;
    tools.click();
    await wait(() => !!find("每日總結"));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await wait(() => !find("每日總結") && document.activeElement === tools);
    tools.click();
    await wait(() => !!find("每日總結"));
    find("每日總結")!.click();
    await wait(() => !!document.querySelector(".messages")?.textContent?.includes("完成調查 3 輪"));
    // Jumping with fewer than 40 messages must not shrink the chat window.
    if (document.querySelector(".messages .msg[data-case='CI-3142'][data-current] .trackCase") == null ||
        Array.from(document.querySelectorAll(".messages button")).some(el => el.textContent === "較早的訊息"))
      throw Error("Navigation hid earlier cases after the daily summary");
    const ciSchedule = await startTracking("CI-3142", 7, 29, "REL-4827");
    if (document.querySelector(".schedulePanel")) throw Error("Schedule expanded by default");
    const ci = document.querySelector('.msg[data-current][data-case="CI-3142"]')!;
    enterText(ci.querySelector<HTMLTextAreaElement>(".reviewPanel textarea")!, "已核對建置狀況");
    await wait(() => !!ci.querySelector(".reviewPanel button:enabled"));
    ci.querySelector<HTMLButtonElement>(".reviewPanel button:enabled")!.click();
    await wait(() => !!ci.querySelector(".reviewPanel .proposal textarea"));
    switchButton(ci, 7);
    const ciDraft = ci.querySelector<HTMLTextAreaElement>(".reviewPanel .proposal textarea")!;
    const ciMinutes = ci.querySelector<HTMLInputElement>('.followupControls input[type="number"]')!;
    const ciText = ciDraft.value + "（待核對）";
    enterText(ciDraft, ciText);
    enterText(ciMinutes, "15");
    const stillScheduled = await readWorkspace();
    if (stillScheduled.cases["CI-3142"].contact ||
        JSON.stringify(stillScheduled.model.follows["CI-3142"]) !== JSON.stringify(ciSchedule))
      throw Error("Preparing a reply changed scheduled checks without an operator action");
    const whileStopping = "建置服務今天還有哪些異動？";
    enterText(composer, whileStopping);
    await wait(() => !sendButton().disabled);
    document.querySelector<HTMLButtonElement>(".scheduleToggle")!.click();
    const stopCheck = () => document.querySelector<HTMLButtonElement>('.schedulePanel .stopFollow[aria-label="停止追蹤 CI-3142"]');
    await wait(() => !!stopCheck());
    stopCheck()!.click();
    await wait(() => !!document.querySelector('.scheduleToggle[data-tracking="0"]') && !document.querySelector(".schedulePanel") &&
      !!document.querySelector(".messages")?.textContent?.includes("已停止後續追蹤"));
    await wait(() => !!ci.querySelector(".recordReply:not(.switchFollow):enabled"));
    const stopped = await readWorkspace();
    if (ci.querySelector(".existingFollow, .switchFollow, .replyWait") ||
        !ciDraft.isConnected || ciDraft.value !== ciText || !ciMinutes.isConnected || ciMinutes.value !== "15" ||
        document.querySelector<HTMLInputElement>(".composer input")?.value !== whileStopping ||
        stopped.cases["CI-3142"].contact || stopped.model.follows["CI-3142"] ||
        stopped.model.generation !== stillScheduled.model.generation || stopped.model.question ||
        stopped.model.queued.length || stopped.pending.length)
      throw Error("Stopping checks manually lost drafts, recorded a reply or dispatched work");
    enterText(composer, "");
    find("通知與來源")!.click();
    await wait(() => !!document.querySelector(".activityItem"));
    document.querySelector<HTMLButtonElement>(".activityItem")!.click();
    await wait(() => !!document.querySelector("#evidence .proofRow"));
    const detailDraft = document.querySelector<HTMLInputElement>(".investigation .compose input")!;
    const detailToggle = document.querySelector<HTMLButtonElement>(".investigation .trackCase")!;
    enterText(detailDraft, "這次和上次的差異？");
    detailToggle.click();
    await wait(() => !!document.querySelector(".investigation .followSetup")?.getClientRects().length);
    const setup = document.querySelector<HTMLFormElement>(".investigation .followSetup")!;
    const detailStep = setup.querySelector<HTMLInputElement>(".followInterval")!;
    const detailTotal = setup.querySelector<HTMLInputElement>(".followDuration")!;
    if (document.activeElement !== detailStep || setup.scrollWidth > setup.clientWidth + 1)
      throw Error("Tracking form outside the case or missing keyboard focus");
    enterText(detailStep, "1");
    enterText(detailTotal, "25");
    await wait(() => !!setup.querySelector(".confirmFollow:enabled") &&
      !!setup.querySelector(".followPreview")?.textContent?.includes("24 次"));
    setup.requestSubmit();
    detailTotal.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true}));
    await wait(() => !setup.isConnected && document.activeElement === detailToggle);
    const dismissed = await readWorkspace();
    if (detailDraft.value !== "這次和上次的差異？" || dismissed.model.generation !== stopped.model.generation ||
        dismissed.model.question || Object.keys(dismissed.model.follows).length ||
        dismissed.agent.messages.length !== stopped.agent.messages.length)
      throw Error("Dismissing the tracking form changed the question or started a job");
    find("值班對話")!.click();
    await wait(
      () =>
        !!document.querySelector(".composer input")?.getClientRects().length,
    );
    const draftBox = () =>
      document.querySelector<HTMLTextAreaElement>('[data-case="REL-4827"] .proposal textarea');
    const preview = draftBox()!.closest("details")!;
    if (preview.open) throw Error("Draft expanded by default");
    const toggleDraft = () => preview.querySelector("summary")!.click();
    toggleDraft();
    await wait(() => !!draftBox()?.getClientRects().length);
    enterText(draftBox()!, draftBox()!.value + "（待核對）");
    toggleDraft();
    await wait(() => !preview.open && preview.querySelector("summary")!.textContent!.includes("已編輯"));
    toggleDraft();
    await wait(() => !!draftBox()?.getClientRects().length && draftBox()!.value.endsWith("（待核對）"));
    const originalDraft = draftBox()?.value;
    await call("action", { op: "standard", id: "REL-4827", value: "Harbor SOP" });
    await done(() => !!document.querySelector(".messages")?.textContent?.includes("專用手冊"));
    const proposal = draftBox();
    if (!originalDraft || proposal?.value !== originalDraft ||
        !proposal.closest(".msg")?.querySelector("p")?.textContent?.includes("403"))
      throw Error("SOP displaced the investigation draft");
    for (const [value, expected] of [
      ["幫我查sop", "本機只收錄一筆"],
      ["還有嗎？", "沒有收錄其他手冊"],
    ]) {
      await call("action", { op: "agent", id: "", value });
      await done(() => !!document.querySelector(".messages")?.textContent?.includes(expected));
    }
    await submitCase("REL-4827", "不用查 SOP，REL-4827 的 Harbor 回傳哪一個 HTTP 狀態碼？", true);
    const platformAnswer = () =>
      Array.from(document.querySelectorAll(".messages .topicLinks")).find(
        (links) =>
          links.closest(".msg")?.querySelector("h3")?.textContent === "平台 · 案件查證" &&
          links.querySelector('[data-topic="REL-4827"][data-target-kind]') &&
          links.previousElementSibling?.textContent?.includes("403"),
      )?.closest(".msg");
    await done(() => !!platformAnswer());
    const answer = platformAnswer()!;
    const original = answer.querySelector(".topicLinks")!.previousElementSibling!.textContent;
    if (answer.querySelector(".laterUpdates")) throw Error("A fresh 403 response already has an update");
    enterText(composer, "尚未送出的追問");
    await visitFromAnswer(answer, "REL-4827", "case", document.querySelector('.msg[data-current][data-case="REL-4827"]')!);
    find("設定")!.click();
    await wait(() => !!document.querySelector(".chatModel"));
    await call("send_preview",{event:"recheck"});
    await wait(() => !!document.querySelector('[data-case="REL-4827"][data-current] .evidenceDelta') &&
      !!find("值班對話")?.innerText.includes("2 未讀"));
    find("值班對話")!.click();
    await wait(() => !!document.querySelector(".returnHint")?.textContent?.includes("未讀 2 筆"));
    const firstUnread = document.querySelector<HTMLButtonElement>('.returnPriority[data-target="REL-4827"]');
    if (!firstUnread || !firstUnread.textContent?.includes("確認影響") ||
        !firstUnread.textContent.includes("證據異動") || !firstUnread.textContent.includes("唯一待處理"))
      throw Error("Recovered alert displaced the only ticket still needing review");
    const unreadBefore = await readWorkspace();
    firstUnread.click();
    await wait(() => !document.querySelector(".returnHint") &&
      !!document.activeElement?.matches('.msg[data-case="REL-4827"][data-current] .reviewPanel textarea') &&
      !!document.querySelector('.ackViewedCase[data-case="REL-4827"]:enabled'));
    const unreadAfter = await readWorkspace();
    if (JSON.stringify(unreadBefore.cases) !== JSON.stringify(unreadAfter.cases) ||
        unreadBefore.model.generation !== unreadAfter.model.generation || unreadAfter.pending.length)
      throw Error("Direct return jump changed a case or launched work");
    document.querySelector<HTMLButtonElement>(".backToBrief")!.click();
    await wait(() => document.querySelectorAll(".briefGroup").length === 2 &&
      !!document.activeElement?.matches('.briefJump[data-target="REL-4827"]'));
    if (document.querySelector<HTMLInputElement>(".composer input")?.value !== "尚未送出的追問" || !document.querySelector(".changePanel")?.textContent?.includes("證據異動"))
      throw Error("Return summary lost draft or evidence");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await wait(() => !document.querySelector(".changePanel") && !document.querySelector(".returnHint"));
    find("設定")!.click();
    await wait(() => !!document.querySelector(".chatModel"));
    find("值班對話")!.click();
    await wait(() => !!composer.getClientRects().length);
    if (document.querySelector(".returnHint")) throw Error("Repeated summary without new changes");
    await visitFromAnswer(answer, "REL-4827", "review",
      document.querySelector('.msg[data-current][data-case="REL-4827"] .reviewPanel textarea')!);
    const release = (await readWorkspace()).cases["REL-4827"];
    const fresh = reviewFacts(document.querySelector('.msg[data-current][data-case="REL-4827"]')!,
      "ticket", release.id, release.sessions.standard.turns.at(-1)!.evidence);
    if (!fresh.rows.includes("HTTP 200") || fresh.rows.includes("HTTP 403"))
      throw Error("An older reply displaced the latest release evidence during review");
    await visitUpdate(answer, release.id, "proof", fresh.proof.querySelector("summary")!);
    if (platformAnswer() !== answer || answer.querySelector(".topicLinks")!.previousElementSibling!.textContent !== original)
      throw Error("Rechecking rewrote the earlier 403 answer");
    if (document.querySelector<HTMLInputElement>(".composer input")?.value !== "尚未送出的追問")
      throw Error("Lost unsent question during review navigation");
    fresh.proof.querySelector("summary")!.click();
    await wait(() => !fresh.proof.open);
    await findEvidence(release.id, fresh.proof);
    if (!fresh.proof.textContent?.includes("HTTP 200") || fresh.proof.textContent.includes("HTTP 403") ||
        document.querySelector<HTMLInputElement>(".composer input")?.value !== "尚未送出的追問" ||
        document.querySelector(".composer .leaveCase"))
      throw Error("Opening evidence from search used a stale answer or changed the conversation");
    document.querySelector<HTMLButtonElement>(".changesButton")!.click();
    await wait(() => !!document.querySelector(".showHistory"));
    document.querySelector<HTMLButtonElement>(".showHistory")!.click();
    await wait(() => !!document.querySelector(".ackChanges") &&
      !!document.querySelector(".messages")?.textContent?.includes("未讀異動共 2 件"));
    const latestDigest = document.querySelector(".ackChanges")!.closest(".msg")!;
    if (!latestDigest.textContent?.includes("告警解除") || !latestDigest.textContent?.includes("證據異動"))
      throw Error("Missing recovery or changed evidence");
    Array.from(latestDigest.querySelectorAll<HTMLButtonElement>(".topicLinks button"))
      .find(button => button.textContent?.includes("REL-4827"))!.click();
    await wait(() => !!document.querySelector(".evidenceDelta[open]"));
    const diff = document.querySelector(".evidenceDelta[open]")!.textContent || "";
    if (!diff.includes("HTTP 403") || !diff.includes("HTTP 200") || diff.includes("Azure DevOps"))
      throw Error("Incorrect comparison");
    document.querySelector<HTMLButtonElement>(".ackChanges")!.click();
    await wait(() => !document.querySelector(".ackChanges"));
    if (!answer.isConnected || !answer.querySelector('.laterUpdates [data-later="REL-4827"][data-kind="proof"]'))
      throw Error("Acknowledging changes removed the link to newer evidence");
    await call("smoke_done");
    return;
  }
  if (!initial.config.advanced_ui && (initial.config.jira === "preview" || await call<boolean>("fixtures"))) {
    const {setDisplay} = await import("./testDisplayMode");
    await setDisplay(true, wait);
  }
  if (initial.config.jira === "preview") {
    const chat = () => document.querySelector(".messages")?.textContent || "";
    await wait(() => chat().includes("PAY-4827") && chat().includes("3.8"));
    const hidden = () => {
      if (document.querySelector(".previewTools") || find("送出新派單"))
        throw Error("tools in chat");
    };
    hidden();
    async function trigger(label: string) {
      find("設定")!.click();
      await wait(() => !!document.querySelector(".previewTools"));
      if (document.querySelector(".previewTools[open]") || find(label))
        throw Error("tools expanded");
      document.querySelector<HTMLElement>(".previewTools summary")!.click();
      await wait(() => !!find(label));
      find(label)!.click();
      await wait(
        () =>
          !!document.querySelector(".composer input")?.getClientRects().length,
      );
      hidden();
    }
    if (!initial.cases["PAY-4828"]) {
      await trigger("送出新派單");
      await wait(() => chat().includes("PAY-4828"));
      await trigger("送出代理提問");
      await wait(() => !!find("3 件待回覆"));
    }
    await call("smoke_done");
    return;
  }
  if (!(await call<boolean>("fixtures"))) {
    await wait(() => !!find("查看來源狀態"));
    find("查看來源狀態")!.click();
    await wait(() => document.body.innerText.includes("Jira · 未連線"));
    find("設定")!.click();
    await wait(() => document.body.innerText.includes("工作區設定"));
    if (document.querySelector(".previewTools"))
      throw Error("preview tools in clean workspace");
    if (
      await call("send_preview", { event: "assignment" }).then(
        () => true,
        () => false,
      )
    )
      throw Error("unexpected preview");
    let refused = false;
    try {
      await call("inbox", { decision: { key: "", action: "demo" } });
    } catch {
      refused = true;
    }
    if (!refused) throw Error("unexpected fixture question");
    for (const op of [
      "demo_assign",
      "demo_outage",
      "start",
      "refresh",
      "watch_start",
      "scenario",
      "proof",
      "close",
    ]) {
      let denied = false;
      try {
        await call("action", { op, id: "30", value: "10" });
      } catch {
        denied = true;
      }
      if (!denied) throw Error("unexpected fixture action " + op);
    }
    await call("smoke_done");
    return;
  }
  const inject = (op: string, id = "", value = "") =>
    call("action", { op, id, value });
  await wait(() => !!document.querySelector(".proposal textarea"));
  await call("inbox", { decision: { key: "", action: "demo" } });
  await wait(() => !!find("3 件待回覆"));
  find("3 件待回覆")!.click();
  await wait(() => !!find("3 件待回覆") && !!find("稍後處理"));
  find("稍後處理")!.click();
  await wait(() => !find("稍後處理"));
  find("3 件待回覆")!.click();
  await wait(() => !!find("拒絕授權"));
  find("拒絕授權")!.click();
  await wait(() => !!find("2 件待回覆") && !find("允許一次"));
  find("全選")!.click();
  await wait(
    () =>
      document.querySelectorAll(".options [aria-pressed=true]").length === 2,
  );
  find("送出回答")!.click();
  await wait(
    () =>
      !!find("1 件待回覆") &&
      !!document
        .querySelector(".receipt")
        ?.textContent?.includes("Stage、Production"),
  );
  find("15 分鐘")!.click();
  await wait(() => !!find("送出回答") && !find("送出回答")!.disabled);
  find("送出回答")!.click();
  await wait(
    () =>
      !find("1 件待回覆") &&
      !!document.querySelector(".receipt")?.textContent?.includes("追蹤分析"),
  );
  find("主動巡檢")!.click();
  await wait(() => !!document.querySelector(".overview"));
  const freshWatch = !(
    await call<Board>("action", { op: "read", id: "", value: "" })
  ).watch.samples.length;
  if (freshWatch) {
    await inject("watch_start", "30", "10");
    await wait(() => !!document.querySelector(".slot i"));
  }
  find("全部待辦")!.click();
  await wait(() => !!find("DEMO-101")?.innerText.includes("已查證"));
  const total = document.querySelector(".sidebar .active small")!.textContent;
  const searchInput =
    document.querySelector<HTMLInputElement>("input[type=search]")!;
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(searchInput, "no-matching-ticket");
  searchInput.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(
    () =>
      !document.querySelector(".ticket") &&
      !!document.querySelector(".priority .alert") &&
      document.querySelector(".sidebar .active small")?.textContent === total,
  );
  document.querySelector<HTMLButtonElement>(".priority .alert")!.click();
  await wait(
    () =>
      !!document.querySelector(".hero")?.textContent?.includes("API-LATENCY"),
  );
  find("DEMO-101")!.click();
  await wait(() => document.body.innerText.includes("SOP-STAGE-7"));
  await wait(
    () =>
      document.querySelectorAll(".tabs button").length === 2 &&
      !!find("關聯與回覆"),
  );
  const evidence = document.querySelector("#evidence")!.textContent;
  const move = (key: string) =>
    document
      .querySelector(".ticket[aria-current=true]")!
      .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  move("ArrowDown");
  await wait(
    () => !!document.querySelector(".hero")?.textContent?.includes("DEMO-102"),
  );
  move("ArrowUp");
  await wait(
    () => !!document.querySelector(".hero")?.textContent?.includes("DEMO-101"),
  );
  await wait(
    () =>
      !!evidence &&
      document.querySelector("#evidence")?.textContent === evidence,
  );
  await wait(() => !!find("個人獨立查證"));
  find("個人獨立查證")!.click();
  await wait(
    () => !!find("開始調查") || document.body.innerText.includes("personal-1"),
  );
  find("開始調查")?.click();
  if (!document.body.innerText.includes("先核對取樣鏈路")) {
    await wait(() => document.body.innerText.includes("串流回覆"));
    await wait(
      () =>
        document.body.innerText.includes("▌") &&
        document.body.innerText.includes("monitor.read"),
    );
  }
  await wait(() => document.body.innerText.includes("先核對取樣鏈路"));
  await wait(() => document.body.innerText.includes("補查"));
  if (await call<boolean>("test_feedback")) {
    const data = await call<Board>("action", { op: "read", id: "", value: "" });
    if (!data.config.feedback)
      await call("action", { op: "feedback", id: "", value: "" });
    find("歷史與評估")!.click();
    await wait(
      () =>
        document.body.innerText.includes("comparison") &&
        document.body.innerText.includes("待回傳 0"),
    );
  }
  if (freshWatch && !(await call<boolean>("test_feedback"))) {
    find("值班對話")!.click();
    await inject("demo_assign");
    await wait(
      () => !!document.querySelector('[data-case="DEMO-103"] textarea'),
    );
    async function askAgent(question: string) {
      const input =
        document.querySelector<HTMLInputElement>(".composer input")!;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, question);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const button = document.querySelector<HTMLButtonElement>(
        ".composer button.primary",
      )!;
      await wait(() => !button.disabled);
      button.click();
      await wait(() => !input.value);
    }
    await askAgent("剛派給我的 Jira 還缺哪些證據？");
    await wait(() => !!document.querySelector('[data-context="DEMO-103"]'));
    await inject("demo_outage");
    await wait(
      () =>
        !!document
          .querySelector('[data-case="API-DOWN"]')
          ?.textContent?.includes("HTTP 503") &&
        !!document.querySelector('[data-case="API-DOWN"] details'),
    );
    await wait(() =>
      Array.from(document.querySelectorAll('[data-case="DEMO-103"]')).some(
        (el) => el.textContent?.includes("還缺同時段"),
      ),
    );
    await askAgent("那 503 呢？");
    await wait(() => !!document.querySelector('[data-context="API-DOWN"]'));
    await askAgent("這兩件有關係嗎？");
    await wait(
      () =>
        !!document
          .querySelector(".comparison")
          ?.textContent?.includes("DEMO-103") &&
        !!document
          .querySelector(".comparison")
          ?.textContent?.includes("API-DOWN"),
    );
    await inject("demo_outage");
    await wait(() => {
      const feed =
        document.querySelector<HTMLElement>(".messages")?.innerText || "";
      return (
        feed.includes("跨案件分析") &&
        feed.indexOf("告警解除 · 付款 API") > feed.indexOf("跨案件分析")
      );
    });
    find("主動巡檢")!.click();
    await wait(() => !!document.querySelector(".overview"));
    for (
      let retry = 0;
      retry < 60 && document.querySelectorAll(".slot i").length < 10;
      retry++
    )
      await new Promise((r) => setTimeout(r, 1000));
    await wait(
      () =>
        document.querySelectorAll(".slot i").length === 10 &&
        !!document.querySelector(".finding") &&
        document.querySelector(".runner .good")?.textContent === "已恢復",
    );
  }
  await call("smoke_done");
});

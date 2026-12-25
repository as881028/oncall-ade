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
import { ActivityFeed, Evidence, InvestigationBrief } from "./Activity";
import { AnswerText } from "./AnswerText";
import { useRequests } from "./Requests";
import { UpdateBadge, UpdateCenter, useUpdates } from "./UpdateCenter";
import { OpenCodeCase, OpenCodeSettings, openCodeStatus, useOpenCode } from "./OpenCode";
import { sourceGap, unreadCase } from "./workPriority";
import { assignmentComment } from "./dailyReplies";
import { JiraTicket } from "./JiraTicket";
import { caseStatus } from "./caseStatus";
import { shiftCard, shiftLabels } from "./shiftStatus";
import { AgentChat } from "./AgentChat";
import { companyAssignments, type AssignmentSnapshot } from "./companyAssignments";
import { cancelDispatchHint, initialTicketLabel, investigationIssue, investigationRequest, investigationState, ticketInvestigation, ticketOpenCode } from "./ticketInvestigation";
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
    questions?: Record<string,{key:string;queued:boolean}>;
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
  received: "回覆已收到",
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
    issue = investigationIssue(s),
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
                        ? (s.runtime || "平台") + " · " + (round==="standard" && b.model.questions?.[c.id] ? b.model.questions[c.id].queued ? "等待接續" : "等待人工補充 · 請開啟值班對話的待回覆" : states[investigationState(s)])
                        : s.id + " · " + s.skill + " · " + states[investigationState(s)]
                      : initialTicketLabel(b, c) ?? (investigation ? "待調查" : "尚未建立對話")}
                    　
                    {active && s.tries > 0 && !s.events.length
                      ? "等待限流重試"
                      : ""}
                  </small>
                </p>
                {round === "standard" && (advanced || b.model.follows[c.id]) && <FollowControl c={c} b={b} act={act}/>}
                {round==="standard" && !b.model.questions?.[c.id] && s?.agent_dispatch && !c.alert && b.model.analysis_engine==="opencode" &&
                  <OpenCodeFinalReply id={c.id} generation={s.generation} running={active} simple={!advanced && b.model.enabled}/>}
                {round === "standard" && c.alert && s && b.model.final_keys?.includes(`alert-${c.id}-${s.generation}`) &&
                  <LocalFinalReply key={`alert-${c.id}-${s.generation}`} replyKey={`alert-${c.id}-${s.generation}`}/>}
                {issue && (
                  <article aria-live="polite">
                    <small>{issue.received ? "已收到回覆，證據待核對" : "本次調查未完成"}　{s.question}</small>
                    <AdoptionDetails separate={!!issue.received}>
                      <AnswerText text={issue.text}/>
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
                        : <AnswerText text={t.answer}/>}
                    </AdoptionDetails>
                    {b.model.enabled &&
                      s.draft && c.contact?.next == null && !c.review?.at &&
                      t === lastInvestigation(s.turns) &&
                      !c.changed &&
                      s.state === "done" && (
                        <div className="proposal">
                          <b>建議回覆</b>
                          <p>{s.draft}</p>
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
              {w.finding}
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
              <small>{states[investigationState(c.sessions.standard)] || "待調查"}　›</small>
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

// Empty metadata distinguishes unlabelled items but is not itself a filter.
function filterOptions(items: readonly Item[], field: "team" | "env") {
  const values = new Set(items.map(item => item[field]));
  return values.size > 1 ? [...values].filter(v => v?.trim() && v !== "全部") : [];
}

function App() {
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
      const opened = op === "ask_case" ? b?.cases[id]?.opened : undefined;
      const data = await call<Board>("action", { op, id, value, opened });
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
  const requests = useRequests(b?.model.questions, act);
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
    cases = Object.values(b.cases);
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
        ["timeout", "interrupted", "blocked"].includes(investigationState(s)),
      ),
    ),
    closed = cases.filter(c => c.closed),
    m = b.report?.metrics;
  const ticketGroup = assignments ? "Jira Ticket" : b.unified ? "來源待辦" : "Jira 待辦";
  const groups = [
    ["全部待辦", Inbox, [...tickets, ...alerts]],
    [ticketGroup, Ticket, tickets],
    ["監控事件", Radio, alerts],
    ["查證受阻", MessagesSquare, blocked],
    ["已結束", Archive, closed],
  ] as const;
  const group = groups.find(([k]) => k === bucket)![2];
  const teamOptions = advanced ? filterOptions(group, "team") : [];
  const members = filter === "全部" ? group : group.filter(c => c.team === filter);
  const envOptions = advanced ? filterOptions(members, "env") : [];
  // Discard a vanished selection before painting. A later reassignment must
  // not revive it. A search with no hits never changes the available options.
  if (filter !== "全部" && !teamOptions.includes(filter)) {
    team("全部");
    return null;
  }
  if (env !== "全部" && !envOptions.includes(env)) {
    setEnv("全部");
    return null;
  }
  const query = keyword.trim().toLowerCase();
  const filtered = !!query || filter !== "全部" || env !== "全部";
  const list = !query && env === "全部" ? members : members.filter(c =>
      (env === "全部" || c.env === env) &&
      (!query || (c.id + c.title + c.service).toLowerCase().includes(query))),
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
            : states[investigationState(c.sessions.standard)] || (native.records[c.id] && !b.model.company ? "" : "待調查"))}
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
              {(advanced || alerts.length > 0) && <button
                onClick={() => {
                  search("");
                  team("全部");
                  setEnv("全部");
                  pick("監控事件");
                  go("值班首頁");
                }}
              >
                全部事件 {alerts.length} ›
              </button>}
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
                <SafeDiagnostics advanced={advanced}/>
              </div>
            ) : page === "歷史與評估" ? (
              <>
                <h1>歷史與評估</h1>
                <section>
                  {m && (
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
                  )}
                  <details>
                    <summary>最近本機稽核</summary>
                    <pre>{b.journal.join("\n")}</pre>
                  </details>
                  {(cfg.feedback || b.pending.length > 0 || b.feedback_error) && (
                    <p>待回傳 {b.pending.length} 筆　{b.feedback_error}</p>
                  )}
                  <History latest={b.history} />
                </section>
                <h2>本機已結束</h2>
                {closed.map(render)}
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
                      {(teamOptions.length > 0 || envOptions.length > 0) && <div className="filters">
                        {teamOptions.length > 0 && <select aria-label="團隊" value={filter} onChange={e => team(e.target.value)}>
                          <option value="全部">所有團隊</option>
                          {teamOptions.map(value => <option key={value}>{value}</option>)}
                        </select>}
                        {envOptions.length > 0 && <select aria-label="環境" value={env} onChange={e => setEnv(e.target.value)}>
                          <option value="全部">所有環境</option>
                          {envOptions.map(value => <option key={value}>{value}</option>)}
                        </select>}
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
// A pure projection for the local read-only inspector. No UI navigation,
// persistent state or model dispatch. Only return the requested case.
Object.defineProperty(window, "__adeCard", {value:(encoded:string) => {
  const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
  const [board,id,at]: [Board,string,number] = JSON.parse(new TextDecoder().decode(bytes));
  const status = caseStatus(board,id,at);
  if (!status) return null;
  const item = board.cases[id], session = item.sessions.standard;
  const card = shiftCard(board,item,at);
  return {id,title:item.title,...card,label:shiftLabels[card.status],
    progress:status.main.progress, state:session?.state, generation:session?.generation,
    issue:session?.issue?.summary, received:session?.issue?.received};
}});
createRoot(document.getElementById("root")!).render(<App />);

// Load the acceptance entry only for a disposable ADE_TEST_HOME workspace.
void call<boolean>("testing").then(async enabled => {
  if (!enabled) return;
  const {runDesktopTests} = await import("./testDesktop");
  await runDesktopTests();
}).catch(error => call("smoke_done", {failure:String(error)}));

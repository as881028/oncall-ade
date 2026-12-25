import type {Action, Board, Item, Turn} from "./main";
import {companyAssignments} from "./companyAssignments.ts";

export const cancelDispatchHint = "取消後不採用結果，已送出的模型請求可能仍會執行。";

// The host computes eligibility from the latest assignments and durable
// receipts. An empty history alone does not authorize another first pass.
export function initialTicketLabel(b: Board, c: Item) {
  if (!c.alert && !c.closed && !c.unlisted && !c.sessions.standard && b.model.initial_queue?.includes(c.id))
    return "等待 AI 初查";
}

export function ticketOpenCode(b: Board) {
  const m = b.model;
  if (m.analysis_engine !== "opencode") return;
  const auto = b.config?.auto;
  const preview = !m.company && !b.kuma && b.config?.jira === "preview";
  const paused = m.initial_paused && auto && (m.company || b.kuma || preview)
    ? m.company || preview
      ? "自動初查已暫停。修正環境後重查一張 Ticket，或關閉再開啟自動調查。"
      : "告警自動調查已暫停。核對環境後，請關閉再開啟告警自動調查。"
    : undefined;
  if (preview && m.cloud_chat && auto)
    return {provider:"OpenCode", paused, status: paused ? "Ticket 初查暫停" : "新派單自動初查開啟",
      hint: paused ?? "新派單會交給個人 OpenCode 初查，可能使用模型額度。啟動時不會送出既有範例。"};
  if (!m.company) {
    // Personal preview Tickets are never sent just because the app opened.
    const status = !b.kuma ? (m.cloud_chat ? "Ticket 手動調查" : "來源摘要") : !m.cloud_chat || paused ? "告警 AI 調查暫停"
      : auto ? "告警自動調查開啟" : "告警自動調查關閉";
    const hint = !m.cloud_chat ? "目前只更新來源摘要。"
      : paused ?? (auto && b.kuma
        ? "新 Uptime Kuma 異常會交給 OpenCode，範例 Ticket 僅在你要求時送查。"
        : "可從值班對話或 Ticket 詳情手動請 OpenCode 調查。");
    return {provider:"OpenCode", paused, status, hint};
  }
  const status = !m.cloud_chat || paused ? "Ticket 初查暫停"
    : auto ? "Ticket 自動初查開啟" : "Ticket 手動調查";
  const hint = !m.cloud_chat ? "使用來源摘要時暫停 AI 初查。選擇公司 OpenCode 後才可派工。"
    : paused ?? (auto
      ? "收到本人未結的 Jira Ticket 後，主 Agent 會先查一次，在值班對話和 Ticket 顯示結果。取消或失敗後需手動重查。"
      : "自動初查已關閉。可從值班對話或 Ticket 詳情請 AI 調查。");
  return {provider:"公司 OpenCode", paused, status, hint};
}

// The host validates the ticket and authorizes dispatch again at acceptance.
// A blocked AI action must never become a local check or a different provider.
export function ticketInvestigation(b: Board, c: Item, nativeRunning: boolean, question = "") {
  if (!b.model.enabled || !b.model.cloud_chat || c.closed || c.unlisted) return;
  const s = c.sessions.standard;
  const opencode = ticketOpenCode(b);
  if (c.alert && !b.model.company && !b.kuma) return;
  const reason = !opencode ? "請先確認「設定 → 查案環境」的 OpenCode 設定"
    : initialTicketLabel(b, c) ? "已排入自動初查"
    : nativeRunning ? "OpenCode 正在調查這張 Ticket"
    : s?.state === "running" ? c.alert ? "這項告警正在調查" : "這張 Ticket 正在調查"
    : c.contact?.next != null ? "已登記回覆，請先查看跟進狀態"
    : b.model.question || b.model.queued.length ? "請等主 Agent 完成本次提問"
    : c.alert ? (!b.kuma || b.unknown || b.monitor_error ? "請等監控來源更新" : undefined)
    : companyAssignments(b)?.ready === false ? "請等 Jira 清單更新"
    : undefined;
  const label = question.trim() ? s?.turns.length ? "追問 AI" : "請 AI 調查"
    : s ? "請 AI 重新調查" : "請 AI 調查";
  const provider = opencode?.provider ?? "OpenCode";
  return {label, reason, provider};
}

// The Ticket host binds one chat to its Ticket. Alerts keep the monitor
// session and its recovery/cancellation lifecycle.
export function investigationRequest(c: Item, question = ""): Parameters<Action> {
  return c.alert ? ["standard", c.id, question.trim() || "重新查證"]
    : ["investigate", c.id, question.trim()];
}

// Only the host-issued message number joins a turn to its answer. A bounded
// chat may no longer contain the answer, while ticket history still does.
export function ticketReplies(b: Board) {
  const replies = new Map<number, string>();
  for (const m of b.agent.messages) {
    const ids = m.sent?.cases;
    if (ids?.length === 1 && m.question && !m.sop && !m.retry && m.topics.includes(ids[0]))
      replies.set(m.number, ids[0]);
  }
  return (c: Item, t: Turn) => t.chat_message && replies.get(t.chat_message) === c.id
    ? t.chat_message : undefined;
}

// Older workspaces stored an unverified receipt as a blocked attempt.
// Interpret it at read time without changing the saved investigation.
type Session = Item["sessions"][string];
export function investigationState(s?: Session) {
  return s?.state === "blocked" && s.issue?.received ? "received" : s?.state ?? "";
}

export function investigationIssue(s?: Session) {
  return s?.state === "received" || s?.state === "blocked" ? s.issue : undefined;
}

// An attempt without evidence has no Turn. If its original reply is still in the
// bounded chat, reuse that row without adding evidence or review actions.
export function ticketIssueMessage(b: Board, c: Item) {
  const s = c.sessions.standard;
  const issue = investigationIssue(s);
  const number = issue?.chat_message;
  if (number && b.agent.messages.some(m => {
    if(m.number!==number || m.sent?.cases?.length!==1 || m.sent.cases[0]!==c.id)return false;
    if(m.retry)return true;
    if (issue.received && m.text === issue.text &&
        !m.advice && m.evidence.length === 0) return true;
    // A successful local note deliberately has no retry action. Reuse only
    // its exact host-issued row so the case also uses the inert renderer.
    const leased=b.model.question_links?.volatile?.includes("agent-"+number);
    const receipt=m.text==="本輪分析回覆僅本機暫存，尚未驗證；不保存原文、不列為證據或寫回。重開後不重播。";
    return (leased || receipt) && m.title==="OpenCode · 本機暫存分析" &&
      m.text===issue.text && m.evidence.length===0 && !m.advice;
  })) return number;
}

export function currentTicketQuestion(b: Board, c: Item) {
  const s = c.sessions.standard;
  const ids = b.model.sent?.cases;
  return !!(s?.agent_dispatch && s.state === "running" && b.model.subscription &&
    b.model.question && ids?.length === 1 && ids[0] === c.id);
}

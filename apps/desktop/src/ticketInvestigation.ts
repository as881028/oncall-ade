import type {Board, Item, Turn} from "./main";
import {companyAssignments} from "./companyAssignments.ts";

export const cancelDispatchHint = "取消後不採用結果，已送出的模型請求可能仍會執行。";

// The host validates the ticket and authorizes dispatch again at acceptance.
// A blocked AI action must never become a local check or a different provider.
export function ticketInvestigation(b: Board, c: Item, nativeRunning: boolean, question = "") {
  if (!b.model.enabled || !b.model.cloud_chat || c.alert || c.closed || c.unlisted) return;
  const s = c.sessions.standard;
  const reason = nativeRunning ? "OpenCode 正在調查這張 Ticket"
    : s?.state === "running" ? "這張 Ticket 正在調查"
    : c.contact?.next != null ? "已登記回覆，請先查看跟進狀態"
    : b.model.question || b.model.queued.length ? "請等主 Agent 完成本次提問"
    : companyAssignments(b)?.ready === false ? "請等 Jira 清單更新"
    : undefined;
  const label = question.trim() ? s?.turns.length ? "追問 AI" : "請 AI 調查"
    : s ? "請 AI 重新調查" : "請 AI 調查";
  const provider = b.model.company ? "公司模型" : "ChatGPT 訂閱";
  return {label, reason, provider};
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

export function currentTicketQuestion(b: Board, c: Item) {
  const s = c.sessions.standard;
  const ids = b.model.sent?.cases;
  return !!(s?.agent_dispatch && s.state === "running" && b.model.subscription &&
    b.model.question && ids?.length === 1 && ids[0] === c.id);
}

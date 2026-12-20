import type {Board, Item} from "./main";
import {visibleCase} from "./laterUpdates.ts";
import {draftGroup, hasReturnDraft} from "./returnCases.ts";
import {sourceGap} from "./workPriority.ts";
import {initialTicketLabel} from "./ticketInvestigation.ts";

type State = "closed" | "unlisted" | "waiting" | "due" | "gap" | "running" | "queued" | "review" |
  "ready" | "check" | "later" | "start" | "retry" | "blocked";
type Status = {state: State; label: string; reason: string; action: string; until?: number};

// Resolve only the most recent request per visible ticket. A query is a
// pointer, never evidence or a stored decision about the ticket.
export function statusQueries(b: Board, type: "return_status" | "case_status" = "return_status") {
  const latest = new Map<string, number>();
  const visible = new Map<number, Item>();
  for (const m of b.agent.messages) {
    if (!m[type] || m.topics.length !== 1 || (m.return_status && m.case_status)) continue;
    const c = b.cases[m.topics[0]];
    if (!visibleCase(c) || c.id !== m.topics[0] || (type === "return_status" && c.alert)) continue;
    visible.set(m.number, c);
    if (b.model.enabled && m.number > b.model.reset_at) latest.set(c.id, m.number);
  }
  return {latest, visible};
}

export function returnStatus(b: Board, c: Item, now?: number): Status | undefined {
  if (!b.model.enabled || !visibleCase(c) || c.alert) return;
  const {review, prompt, contact} = c;
  if (c.closed) return {state:"closed", label:"工單已結束", reason:"無需轉回。", action:"查看結案紀錄"};
  if (c.unlisted || prompt?.kind === "check") return {
    state:"unlisted", label:"請先核對工單狀態",
    reason:"最近一次完整 Jira 清單沒有這張單，請確認指派與處理狀態。", action:"查看工單",
  };
  const gap = sourceGap(b, now);
  // A source outage invalidates approval but preserves an operator's follow-up.
  if (prompt?.kind === "follow_up" && contact?.next != null && review) {
    const due = contact.next === 0;
    return {
      state:due ? "due" : "waiting", label:due ? "跟進時間已到" : "已登記回覆，等待更新",
      reason:gap ? "已記錄在外部回覆。來源待確認，請先核對工單現況。"
        : due ? "已記錄在外部回覆，請查閱最新進度。" : "不必重複回覆，有新進度會提早提醒。",
      until:contact.next, action:"查看跟進",
    };
  }
  if (gap) return {
    state:"gap", label:"來源待確認，暫緩轉回",
    reason:(b.jira_error ? "Jira 資料不完整" : b.monitor_error ? "監控資料不完整" : "來源資料不完整或已過期") +
      "，請等候最新巡檢。", action:"查看工單",
  };
  if (c.sessions.standard?.state === "running") return {
    state:"running", label:"查證中", reason:"等這次查證完成，再核對影響。", action:"查看進度",
  };
  const queued = initialTicketLabel(b, c);
  if (queued) return {
    state:"queued", label:queued, reason:"主 Agent 會依序處理，完成後請核對影響。", action:"查看進度",
  };
  if (hasReturnDraft(c)) {
    const state = draftGroup(c);
    const own = c.reply_base != null;
    return {
      state, until:c.prompt.until,
      label:state === "later" ? "已排定稍後提醒" : own ? "請先確認是否已回覆" : "可轉回給報單人",
      reason:own ? "Jira 已看到你的公開留言。若已回覆，請登記跟進，避免重貼。"
        : "已確認影響解除。核對草稿後由你送出，系統尚未轉單。",
      action:own ? "查看跟進欄位" : "核對轉回草稿",
    };
  }
  if (prompt?.kind === "review" && review && !review.reason && !review.at && !c.changed &&
      prompt.updated === c.updated && prompt.severity === c.severity && prompt.revision === review.revision)
    return {state:"review", label:"還需確認使用者影響", until:prompt.until,
      reason:"核對使用者端與服務現況，確認影響解除後才能準備草稿。", action:"查看覆核依據"};
  if (prompt?.kind === "start" || prompt?.kind === "retry") return {
    state:prompt.kind, label:prompt.kind === "start" ? "尚待查證" : "需要重新查證", until:prompt.until,
    reason:review?.reason || "請先取得最新查證結果。", action:"查看查證選項",
  };
  return {state:"blocked", label:"暫緩轉回", reason:review?.reason || "請先核對工單最新狀態。", action:"查看工單"};
}

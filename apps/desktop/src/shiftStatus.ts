import type {Board, Item} from "./main";
import {investigationState} from "./ticketInvestigation.ts";
import {executing, incident} from "./caseStatus.ts";
import {companyAssignments} from "./companyAssignments.ts";
import {assignmentComment, registeredReply, replyComment} from "./dailyReplies.ts";
import {matchesSource, visibleCase} from "./laterUpdates.ts";
import {followupTime, reminderTime} from "./reminderTime.ts";
import {returnStatus} from "./returnStatus.ts";
import {lastInvestigation, scopedTicketEvidence} from "./reviewFacts.ts";
import {sourceGap} from "./workPriority.ts";

export const shiftLabels = {
  mine: "待我處理", ai: "AI 調查中", waiting: "等待回覆", done: "已完成",
} as const;
export type ShiftStatus = keyof typeof shiftLabels;
export type ShiftCard = {status: ShiftStatus; action: string; system: string; urgent: boolean; initialReply?: boolean};

// Use a complete short line only. Cutting an instruction or a conditional
// statement at a character limit could reverse the meaning of the answer.
function shortLine(text: string) {
  const lines = text.split(/\r?\n/).map(s => s.trim());
  const i = lines.findIndex(s => s && !/^#{1,6}\s/.test(s));
  if (i < 0) return;
  const bullet = /^(?:[-*+]|\d+[.)])\s+/;
  // A soft line break in prose may be mid-sentence. In a list the first
  // complete item can stand alone, but a wrapped item cannot.
  if (lines[i + 1] && !bullet.test(lines[i + 1])) return;
  const plain = lines[i].replace(bullet, "")
    .replace(/\*\*([^*]+)\*\*|`([^`]+)`/g, "$1$2").trim();
  if (/[|<>]|~~~|`|\]\(|[：:，,、]$/.test(plain)) return;
  if (plain && Array.from(plain).length <= 38) return plain;
}

// An answer is a preview, never evidence of a state transition. Only use
// the current case's standard result. Keep mixed-source answers in detail.
function preview(b: Board, c: Item, now: number) {
  const session = c.sessions.standard;
  const turn = session?.state === "done" && lastInvestigation(session.turns);
  if (!turn || !turn.time || turn.time > now || (!c.alert && turn.time < c.updated) ||
      !turn.evidence.some(line => line.trim())) return;
  if ((b.unified || b.kuma || b.model.company) && !scopedTicketEvidence(b, c, turn) &&
      !turn.evidence.every(line => matchesSource(b, c, line))) return;
  const answer = shortLine(turn.answer);
  return {system: answer && (turn.automatic ? "初查 · " : "調查結果 · ") + answer,
    action: turn.advice && shortLine(turn.advice.next)};
}

// This projection only describes the host's current work. A model's prose,
// the auto-investigate preference and a saved draft cannot start a job.
export function shiftCard(b: Board, c: Item, now: number): ShiftCard {
  const urgent = c.alert && !c.closed && c.severity === 3;
  const mine = (action: string, system: string): ShiftCard => ({status:"mine", action, system, urgent});
  if (!visibleCase(c) || c.unlisted || c.prompt?.kind === "check")
    return mine("核對 Jira 指派與狀態", "清單未列出這張 Ticket");
  if (c.closed)
    return {status:"done", action:"無需處理", system:c.alert ? "告警已解除" : "Ticket 已結束", urgent};

  const contact = registeredReply(c, now);
  const due = contact?.next != null && contact.next <= now;
  if (sourceGap(b, now) || (!c.alert && companyAssignments(b, now)?.ready === false)) {
    const action = urgent ? "立即核對服務現況" : due ? "到 Jira 查看最新回覆" : "核對來源連線與最新狀態";
    return mine(action, "來源資料不完整，無法確認現況");
  }
  if (due) return mine("查看 Jira 最新進度", "已記錄你在外部的回覆，提醒時間已到");

  const question = b.model.questions?.[c.id];
  if (question) return question.queued
    ? {status:"ai",action:"暫時無需處理",system:"已補充，等待接續",urgent}
    : mine("開啟待回覆","等待人工補充");
  const status = returnStatus(b, c, now)?.state;
  const session = c.sessions.standard;
  const owner = session ? undefined : incident(b, c);
  const shared = owner && !owner.closed && owner.sessions.standard?.state === "running";
  if (session?.state === "running" || shared || status === "queued" || c.source_check === "running") {
    // The offline source reader also uses the standard session. Do not
    // claim an AI dispatch on the basis of a local refresh alone.
    if (b.model.cloud_chat === false)
      return mine(urgent ? "立即確認告警影響" : "更新後核對來源摘要", "正在更新來源摘要");
    const system = shared ? "與關聯事件共用調查" : status === "queued" ? "已排入初查" :
      executing(b, c) ? "正在調查本案" : "已排入調查";
    if (urgent) return mine("立即確認告警影響", system);
    return {status:"ai", action:"暫時無需處理", system, urgent};
  }

  if (assignmentComment(c, false, now) || (c.reply_comment && c.reply_comment.at <= now && replyComment(c, false)))
    return mine("查看新留言，核對上次判斷", "偵測到其他人新增公開留言");
  if (c.changed) return mine("核對更新後重新調查", c.alert ? "監控狀態有變" : "已收到 Ticket 更新");
  if (status === "waiting" && contact?.next && followupTime(c, now))
    return {status:"waiting", action:reminderTime(contact.next) + " 再確認", system:"已記錄你在外部的回覆", urgent};
  if (!urgent && c.prompt && c.prompt.kind !== "follow_up" && c.prompt.until > now)
    return mine(reminderTime(c.prompt.until) + " 再確認", "已設定稍後提醒");
  if (c.alert && c.observation.since)
    return mine(urgent ? "立即確認告警影響" : "視需要接手告警", "持續巡檢中");
  if (c.alert && !c.severity) return mine("核對監控來源", "無法確認告警狀態");
  if (c.source_check === "retry") return mine("重新調查", "來源恢復，仍需補查");
  if (c.source_check === "tracked") return mine("留意下次比對結果", "已設定定時追蹤");
  if (c.source_check === "pending") return mine("確認來源狀態", "等待補查");
  if (!c.alert && session?.agent_dispatch && (session.state === "done" || session.state === "received") &&
      b.model.initial_replies?.includes(c.id) && !c.review?.at && !c.contact && !c.reply_base)
    return {...mine("確認服務狀態", "已初步調查完畢，請確認服務狀態"), initialReply:true};
  if (investigationState(session) === "received")
    return mine("查看原文並核對證據", "已收到 OpenCode 回覆");
  if (session && session.state !== "done") {
    const result = session.state === "cancelled" ? "調查已取消" :
      session.state === "interrupted" ? "調查已中斷" : "調查未完成";
    return mine(c.alert ? "確認告警並重試" : "核對原因後重新調查", result);
  }
  if (status === "check" || (status === "later" && c.reply_base != null))
    return mine("確認是否已回覆，避免重貼", "已偵測到你的公開留言");
  if (status === "ready" || status === "later")
    return mine("核對草稿並回覆 User", "已準備回覆草稿，尚未送出");
  if (c.alert || status === "review") {
    const brief = preview(b, c, now);
    const action = urgent ? "立即確認告警影響" : c.alert ? "檢查告警原因" : "確認使用者能否正常操作";
    return mine(urgent ? action : brief?.action || action,
      brief?.system || (c.alert ? "告警尚未解除" : "已有調查結果，請確認服務現況"));
  }
  if (status === "start") {
    if (b.model.cloud_chat === false) return mine("查看來源摘要", "已收到 Ticket，未啟用 AI");
    return mine("開始調查", b.model.initial_paused ? "已暫停自動初查" : "已收到 Ticket");
  }
  if (status === "retry") return mine("核對來源後重新調查", "缺少完整查證結果");
  return mine("核對目前狀態", "已收到 Ticket");
}

import {AdoptionDetails, LocalFinalReply, OpenCodeFinalReply} from "./OpenCodeFinalReply";
import React, { useState, useRef, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import {
  Sparkles,
  ArrowUp,
  ArrowDown,
  X,
  Maximize2,
  Minimize2,
  Activity,
} from "lucide-react";
import type { DraftEdit } from "./questionDrafts";
import type { Action, Advice, Board, FollowResult, Item, Turn } from "./main";
import type { useRequests } from "./Requests";
import "./chat.css";
import { groupUnread, PriorityUpdate, ReadOne, ReturnHint, useReturnHint, ViewedChange, type BriefVisit } from "./ChangeBrief";
import { selectedUnread, type UnreadVersion } from "./workPriority";
import { ShiftAnswer, ShiftGreeting, ShiftPreview, shiftSummary } from "./ShiftHome";
import { shiftCard, shiftLabels } from "./shiftStatus";
import { WorkTools, type Panel } from "./WorkTools";
import { useQuestionLinks } from "./QuestionLinks";
import type { DetailShortcut } from "./detailVisit";
import { addressed, arrivals, conversationCase, interrupt, type Interruption } from "./replyTarget";
import { canResumeDetail, identity, otherCase, type DetailOrigin, type QuestionEvent } from "./questionReturn";
import { ScheduleList, scheduleAnchor, type ScheduleVisit } from "./ScheduleList";
import { scheduleRows } from "./schedule";
import { returnCases, returnSummary } from "./returnCases";
import { ReturnList, returnAnchor } from "./ReturnList";
import { ReturnStatus } from "./ReturnStatusCard";
import { statusQueries } from "./returnStatus";
import { CaseStatusCard, focusResults, InvestigationList, ResultActions, ResultShortcut } from "./CaseStatusCard";
import { executing, incident, sameIncident } from "./caseStatus";
import { clearResults, investigationResults, nextResultTask, resultTasks, updateView, visitResult,
  type ResultVisit, type ViewedInvestigations, type Workspace } from "./investigationResults";
import { FollowControl, FollowSummary } from "./FollowControl";
import { canReview, RecoveryTicket, Reply, ReviewEditors, ReviewPanel, ResumeReviews, UnfinishedEdits, recoveryGroups, reviewFacts } from "./Review";
import { NextAction, labels } from "./NextAction";
import { FirstTaskActions, FirstTaskCard, priorityAnchor } from "./FirstTaskCard";
import { ReminderReceipt } from "./ReminderDialog";
import { Evidence, InvestigationBrief } from "./Activity";
import { JiraTicket } from "./JiraTicket";
import { AnswerText } from "./AnswerText";
import { lastInvestigation } from "./reviewFacts";
import { checkedTopics, caseTimeline, visibleCase, type LaterUpdate } from "./laterUpdates";
import { CaseFinder } from "./CaseFinder";
import { DailySummary } from "./DailySummary";
import { assignmentComment, localMidnight, replyComment, replyDays } from "./dailyReplies";
import { AnswerComment, ReplyCommentButton } from "./ReplyComment";
import { OverviewActions, OverviewCard } from "./OverviewCard";
import { companyAssignments } from "./companyAssignments";
import { cancelDispatchHint, currentTicketQuestion, initialTicketLabel, investigationIssue, investigationRequest, ticketInvestigation, ticketIssueMessage, ticketOpenCode, ticketReplies } from "./ticketInvestigation";
import { AssignmentStatus } from "./AssignmentStatus";
import { OpenCodeQueue, openCodeStatus, type useOpenCode } from "./OpenCode";
import { isOverview, nextOverviewTask, numberedDraft, numberedPage, numberedPreview, overviewCounts, overviewPage, taskPriority, type ChatDraft } from "./workOverview";
import { RecentCheckHint } from "./RecentCheckHint";
import { dailyQuestions } from "./dailyQuestions";
import type { Day } from "./dailyActivity";
import { revisionFor, type Revision } from "./questionRevision";

function EvidenceDelta({before, after}: {before: Turn; after: Turn}) {
  const bySource = (turn: Turn) => new Map(turn.evidence.map(line => {
    const [key,...text] = line.split(" · ");
    return [key,text.join(" · ")] as const;
  }));
  const old = bySource(before), current = bySource(after);
  const keys = [...new Set([...old.keys(),...current.keys()])]
    .filter(key => old.get(key) !== current.get(key));
  if (!keys.length) return null;
  return <details className="evidenceDelta">
    <summary>與上次查證不同 · {keys.join("、")}</summary>
    {keys.map(key => <div key={key}>
      <b>{key}</b>
      <span>上次　{old.get(key) ?? "上輪未列入"}</span>
      <span>這次　{current.get(key) ?? "本輪未取得，不代表恢復"}</span>
    </div>)}
  </details>;
}

function suggested(c: Item) {
  const action =
    c.id === "DEMO-101" || c.id === "PAY-4827"
      ? "已收到付款逾時的回報，目前正核對請求紀錄。請提供發生時間與遮蔽後的請求編號，方便我們確認影響範圍。"
      : c.id === "DEMO-102" || c.id === "OPS-3142"
        ? "收到查詢偶爾逾時的回報。請提供一次失敗查詢的發生時間與操作步驟，我們會比對同時段的服務紀錄。"
        : "收到付款後訂單仍在處理中的回報。目前還無法確認扣款結果，請先避免重複付款，並提供發生時間與遮蔽後的訂單編號，方便我們核對。";
  return action;
}
type Line = {
  order?: number;
  id: string;
  time: number;
  mine?: boolean;
  title: string;
  text: string;
  advice?: Advice;
  item?: Item;
  turn?: Turn;
  automatic?: boolean;
  reply?: boolean;
  current?: boolean;
  recovered?: Item[];
  reviewMoved?: boolean;
  runner?: boolean;
  linked?: boolean;
  taskLinks?: boolean;
  followResult?: FollowResult;
  reminderAt?: number;
  scheduleView?: "live" | "earlier";
  returnView?: "live" | "earlier";
  firstTask?: "live" | "earlier";
  unfinished?: "live" | "earlier";
  investigations?: "live" | "earlier";
  sharingActive?: boolean;
  returnTicket?: Item;
  statusId?: string;
  overview?: Board["agent"]["messages"][number];
  latestOverview?: boolean;
  page?: {number:number; index:number; pages:number};
  day?: Day;
  previous?: Turn;
  digest?: {number:number; through:number};
  topics?: string[];
  checked?: string[];
  answerComment?: Item;
  evidence?: string[];
  original?: {id: string; time: number; text: string};
  revision?: Revision;
};
type Jump = {
  id: string;
  mode: "task" | "case" | "change" | "proof" | "question" | "answer";
  brief?: BriefVisit;
  priorityVersion?: UnreadVersion;
  investigation?: ResultVisit;
  focusTarget?: "unread" | "editor";
  schedule?: ScheduleVisit;
  overviewSeen?: ReadonlyMap<string, number>;
  returnFrom?: "list" | "status" | "case" | "dailyReplies" | "first" | "related" | "edits" | "investigations";
  from?: string;
  update?: LaterUpdate;
  dailyButton?: HTMLButtonElement;
  previous?: Jump;
  restoring?: boolean;
};

const updateLabels = {
  recovery: "已解除",
  updated: "工單已更新",
  unlisted: "清單未列出，待核對",
  closed: "工單已結束",
  proof: "查看較新查證",
};

// A response is historical. The only source of actionable state is the current
// case and its host-issued prompt. None of these links execute the suggestion.
function currentTarget(c: Item, sourcesReady: boolean) {
  if (c.closed) return c.alert
    ? {kind: "recovery", label: "查看恢復"}
    : {kind: "closed", label: "已結束"};
  if (sourcesReady && c.source_check === "running") return {kind: "case", label: "查證中"};
  if (sourcesReady && c.source_check === "tracked") return {kind: "case", label: "定時追蹤"};
  if (sourcesReady && c.source_check === "retry" && !c.unlisted && c.contact?.next == null &&
      c.sessions.standard?.state !== "running") return {kind: "retry", label: "待補查"};
  if (c.alert) return {kind: "case", label: c.observation.since ? "觀察中" : "查看告警"};
  const kind = c.prompt?.kind;
  if (c.unlisted || kind === "check") return {kind: "check", label: "核對工單狀態"};
  if (c.sessions.standard?.state === "running") return {kind: "case", label: "查證中"};
  if (canReview(c)) {
    if (kind === "follow_up") return {kind, label: c.contact?.next === 0 ? "跟進已到期" : "查看跟進"};
    if (kind === "draft" && c.reply_base) return {kind, label: "確認是否已回覆"};
    if (kind === "review" || kind === "draft") return {kind, label: labels[kind]};
  }
  if (kind === "retry" || kind === "start") return {kind, label: labels[kind]};
  return {kind: "case", label: "查看現況"};
}

function locate(events: Line[], jump: Jump) {
  const {id, mode, update} = jump;
  if (mode === "question") return events.findIndex(row => row.mine && row.id === id);
  if (mode === "answer") return events.findIndex(row => row.id === id && row.checked?.length);
  if (update?.kind === "proof") return events.findIndex(row => row.id === update.line);
  return events.findIndex(row =>
    (mode === "task" && row.recovered?.some(c => c.id === id && canReview(c))) ||
    (row.item?.id === id && (row.current || row.id === id + "-closed") &&
      (mode !== "task" || !row.reviewMoved)));
}

// The host numbers replies, including local actions. A question accepted
// between two such replies belongs between them even at second precision.
function position(sent: Board["model"]["sent"], time: number, order?: number) {
  return sent ? {time: sent.time, order: sent.after_message * 2 + 1} : {time, order};
}

function lines(b: Board, assignments: ReturnType<typeof companyAssignments>): Line[] {
  const rows: Line[] = [];
  const replyOf = ticketReplies(b);
  const ticketAI = ticketOpenCode(b);
  const joined = new Map<number, Line>();
  let waiting: Line | undefined;
  const cases = Object.values(b.cases).filter(visibleCase);
  const groups = recoveryGroups(b.unified && b.model.enabled ? cases : []);
  for (const c of cases) {
    const s = c.sessions.standard;
    // Historical scheduler receipts are neither evidence nor a case's live action row.
    const result = c.follow_result;
    if (b.model.enabled && result) {
      rows.push({
        id: c.id + "-follow-" + result.schedule.serial + "-" + result.schedule.until,
        order: result.after_message * 2 + 1,
        time: result.at,
        title: c.id + " · 定時追蹤到期",
        text: "",
        followResult: result,
        taskLinks: true,
        topics: [c.id],
      });
    }
    const shared = c.signal?.owner !== c.id ? incident(b, c) : undefined;
    const sharingActive = !s && shared && !shared.closed && shared.sessions.standard?.state === "running";
    const title = (c.signal ? c.signal.origin + " · " : "") + (c.alert
      ? (c.severity ? "監控告警 · " : "監控資料中斷 · ") + c.title
      : "已派給你 · " + c.title);
    const turns = s?.turns || [];
    const draftTurn = lastInvestigation(turns);
    let previous:Turn|undefined;
    turns.forEach((t, i) => {
      const order = t.after_message === undefined ? undefined : t.after_message * 2 + 1;
      const message = replyOf(c, t);
      if (!message && !t.automatic && !["首次唯讀查證", "重新查證"].includes(t.question))
        rows.push({
          id: c.id + "-q" + i,
          order,
          time: t.time,
          mine: true,
          title: c.id,
          text: t.question,
        });
      const current = i === turns.length - 1 && !c.closed && !c.changed && s.state === "done";
      const result: Line = {
        id: c.id + "-a" + i,
        order,
        time: t.time,
        item: c,
        turn: t,
        previous: !t.sop && b.model.enabled ? previous : undefined,
        title: t.automatic ? "OpenCode · 自動初查 · " + c.title : i ? "追問結果 · " + c.title : title,
        text: t.answer,
        advice: t.advice,
        evidence: t.evidence,
        reply:
          t === draftTurn && !c.closed && s.state === "done" &&
          !c.alert && !c.changed && c.contact?.next == null && !c.review?.at && (!b.model.enabled || !!s.draft),
        current,
      };
      if (message) joined.set(message, result);
      else rows.push(result);
      if(!t.sop) previous=t;
    });
    if (!c.closed && (!s || !turns.length || s.state !== "done" || c.changed)) {
      const activeQuestion = currentTicketQuestion(b, c);
      const status = c.unlisted ? "未列於最近一次完整 Jira 清單，請確認 Ticket 狀態。"
        : assignments && !c.alert && !assignments.ready && s?.state !== "running"
          ? assignments.title + "，請等清單更新後再查證。"
        : initialTicketLabel(b, c) ? "等待 AI 初查。完成後會在這裡回報。"
        : c.changed && !s ? "Ticket 有更新，請核對最新資料。"
        : !s
        ? shared ? (shared.closed
            ? shared.id + " 已回報恢復。此單仍未結案。"
            : "與 " + shared.id + " 共用調查，可查看關聯事件或直接追問。")
          : assignments && !c.alert ? b.model.cloud_chat
            ? ticketAI?.paused ?? "待調查。可請主 Agent 派工，或直接追問這張 Ticket。"
            : "待調查。目前僅提供來源摘要，未使用模型。"
          : "自動調查尚未啟動，可手動查證。"
        : s.state === "running"
          ? b.model.enabled
            ? b.model.questions?.[c.id]
              ? b.model.questions[c.id].queued ? "已補充，等待接續原案。" : "等待人工補充，請開啟上方的「待回覆」。"
              : executing(b,c) ? "查證執行中，完成後會在這裡回報。" : "已排入平台查證，等待執行。"
            : s.partial ||
              "正在核對 " +
                (s.events.slice(-1)[0]?.split(" · ")[0] || "監控與案件紀錄") +
                "…"
          : s.state === "cancelled" ? "已取消調查，可重新查證。"
          : s.state === "interrupted" ? "調查已中斷，可重新查證。"
          : c.changed
            ? "案件內容有更新，請重新查證。"
            : investigationIssue(s)?.text ?? "這次調查沒有完成。請在設定裡核對連線狀態後重試。";
      if (
        !activeQuestion && s?.state === "running" &&
        !["首次唯讀查證", "重新查證"].includes(s.question)
      )
        rows.push({
          mine: true,
          id: c.id + "-q" + turns.length,
          time: s.started,
          title: c.id,
          text: s.question,
        });
      const pending: Line = {
        id: c.id + "-pending",
        time: Math.max(s?.started || c.opened, c.assignment_comment?.received ?? 0),
        title: turns.length ? "重新查證 · " + c.title : title,
        item: c,
        text: status,
        sharingActive,
        topics: shared ? [shared.id] : undefined,
        current: true,
      };
      const issueMessage = ticketIssueMessage(b, c);
      if (activeQuestion) waiting = pending;
      else if (issueMessage && status === s?.issue?.text) joined.set(issueMessage, pending);
      else rows.push(pending);
    }
    // A closed ticket still needs a stable place for its unread version, even
    // when there was no investigation. Keep it separate from alert recovery.
    if (c.closed && !c.alert && b.model.enabled)
      rows.push({
        id: c.id + "-closed",
        title: c.title,
        time: c.updated || c.opened,
        order: c.closed_after_message * 2 + 1,
        text: "工單已結束",
        item: c,
      });
    if (c.closed && c.alert)
      rows.push({
        id: c.id + "-closed",
        title: "告警解除 · " + (b.kuma ? c.title.replace(/ · 探測異常$/, "") : c.title),
        time: c.updated,
        order: c.closed_after_message * 2 + 1,
        text: b.kuma ? (c.signal?.origin || "Uptime Kuma") + " 已回報正常。" : "監控來源已不再回報這個事件。請再確認實際使用是否恢復。",
        recovered: groups.byAlert.get(c.id),
        item: c,
      });
  }
  const w = b.watch;
  for (const index of [w.triggered, w.recovered]) {
    if (index == null || !w.samples[index]) continue;
    const r = index === w.recovered;
    rows.push({
      id: "runner-" + w.samples[index].at,
      runner: true,
      time: w.samples[index].at,
      title: r ? "Runner Queue 已回落" : "Runner Queue 持續超標",
      text: r
        ? "連續兩筆已回到門檻內，最後一筆排隊 " +
          w.samples[index].queue +
          " 件。"
        : w.finding ||
          "排隊已持續超過 " + w.threshold + " 件，尚無查證結果。",
    });
  }
  // The host resolves page commands against the latest list, even while
  // other messages arrive. Never fall back to an older list after a reset.
  const latestList = numberedPage(b);
  const latestSchedule = b.model.enabled && [...b.agent.messages].reverse()
    .find(m => m.number > b.model.reset_at && m.schedule_view);
  const latestReturns = b.model.enabled && [...b.agent.messages].reverse()
    .find(m => m.number > b.model.reset_at && m.return_view);
  const latestFirst = b.model.enabled && [...b.agent.messages].reverse()
    .find(m => m.number > b.model.reset_at && m.first_task);
  const latestEdits = b.model.enabled && [...b.agent.messages].reverse()
    .find(m => m.number > b.model.reset_at && m.unfinished_edits);
  const latestInvestigations = b.model.enabled && [...b.agent.messages].reverse()
    .find(m => m.number > b.model.reset_at && m.investigations);
  const statuses = statusQueries(b);
  const lookups = statusQueries(b, "case_status");
  const hidden = (sent: Board["model"]["sent"]) => sent?.cases?.some(id => !visibleCase(b.cases[id]));
  for (const m of b.agent.messages) {
    const ticket = statuses.visible.get(m.number);
    if (m.return_status && !ticket) continue;
    const lookup = lookups.visible.get(m.number);
    if (m.case_status && !lookup) continue;
    if (m.title === "跨來源關聯" && !sameIncident(b, m.topics)) continue;
    if (m.title === "工作管理" && m.topics.some(id => !visibleCase(b.cases[id]))) continue;
    const currentQuery = ticket && statuses.latest.get(ticket.id) === m.number;
    // Old workspaces stored these two invitations permanently. The live panels
    // replace them, including after a new outage invalidates a prior approval.
    if (!m.question && (m.title === "關聯工單待覆核" || m.title === "建議轉回")) continue;
    const overview = isOverview(m);
    const taskLinks = b.model.enabled && (overview || m.daily_start !== undefined || m.reminder_at !== undefined ||
      (!!m.question && !m.sop && m.evidence.length > 0));
    if (hidden(m.sent)) continue;
    const key = "agent-" + m.number;
    const answers = dailyQuestions(b, m);
    const opening = m.page_state?.opening ?? m.question === "每日總結";
    const day = taskLinks && m.daily_start !== undefined && (opening || m.daily_activity?.length || answers.length)
      ? {entries: m.daily_activity ?? [], answers, start: m.daily_start, at: m.time} : undefined;
    const unavailable = (id: string) => !visibleCase(b.cases[id]);
    if ((m.sent || m.page || m.through !== undefined || m.reminder_at !== undefined || taskLinks) &&
        (m.topics.some(unavailable) || m.page_owners?.some(unavailable))) {
      // Only the first line of a new daily summary contains aggregate counts.
      // Drop the entire numbered list, including links, if its scope changed.
      if (day) rows.push({
        id: key, order: m.number * 2, time: m.time, title: m.title, day, taskLinks,
        text: m.text.split("\n", 1)[0] + "\n可查看的案件已變更，請重新開啟每日總結查看未結工作。",
      });
      continue;
    }
    const sent = m.sent && m.sent.time <= m.time && m.sent.after_message < m.number
      ? m.sent : undefined;
    const question = m.question && !m.sent?.automatic ? {
      id: key + "-q",
      ...position(sent, m.time, m.number * 2),
      title: "",
      text: m.question,
      mine: true,
    } : undefined;
    if (question) rows.push(question);
    const checked = taskLinks ? checkedTopics(b, m) : undefined;
    const target = b.model.answer_comments?.[m.number];
    // The ticket owns the current review controls and evidence. Keep the
    // chat message's identity, position and navigation links on that row.
    const result = joined.get(m.number);
    rows.push({
      ...result,
      automatic: m.sent?.automatic,
      id: key,
      original: sent ? question : undefined,
      revision: revisionFor(b, m),
      reminderAt: m.reminder_at,
      scheduleView: latestSchedule && m.schedule_view && m.number > b.model.reset_at
        ? (m === latestSchedule ? "live" : "earlier") : undefined,
      returnView: latestReturns && m.return_view && m.number > b.model.reset_at
        ? (m === latestReturns ? "live" : "earlier") : undefined,
      firstTask: latestFirst && m.first_task && m.number > b.model.reset_at
        ? (m === latestFirst ? "live" : "earlier") : undefined,
      unfinished: latestEdits && m.unfinished_edits && m.number > b.model.reset_at
        ? (m === latestEdits ? "live" : "earlier") : undefined,
      investigations: latestInvestigations && m.investigations && m.number > b.model.reset_at
        ? (m === latestInvestigations ? "live" : "earlier") : undefined,
      returnTicket: currentQuery ? ticket : undefined,
      statusId: lookup && lookups.latest.get(lookup.id) === m.number ? lookup.id : undefined,
      overview: overview ? m : undefined,
      latestOverview: m === latestList,
      order: m.number * 2,
      time: m.time,
      title: result?.item ? m.title + " · " + result.item.title : m.title,
      text: overview ? (day ? m.text.split("\n", 1)[0] : "")
        : lookup ? lookup.id + " · 歷史查詢，請以最新案件狀態為準。"
        : ticket && !currentQuery ? ticket.id + " · 歷史查詢，請以最新轉回狀態為準。"
        : m.text,
      advice: m.advice,
      evidence: result?.turn?.evidence ?? m.evidence,
      checked,
      answerComment: target && checked?.includes(target) && sent?.cases?.length === 1 &&
        sent.cases[0] === target && b.cases[target]?.id === target ? b.cases[target] : undefined,
      day,
      taskLinks,
      page: m === latestList && m.page && m.pages && m.pages > 1
        ? {number:m.number, index:m.page[1], pages:m.pages} : undefined,
      digest: m.through === undefined || m.number <= b.model.reset_at ? undefined : {number:m.number,through:m.through},
      linked: b.unified && (m.title.startsWith("平台") || m.title.startsWith("OpenCode") || m.title.startsWith("公司主 Agent")) && m.topics.length > 1 &&
        m.topics.every(id => b.cases[id]?.signal?.owner === b.cases[m.topics[0]]?.signal?.owner),
      topics: m.case_status || m.return_status || overview ? undefined :
        result ? m.topics.filter(id => id !== result.item?.id) : m.topics,
    });
  }
  if (b.model.question && !hidden(b.model.sent)) {
    const active = position(b.model.sent, b.model.since);
    if (!b.model.sent?.automatic) rows.push({
      id: "asking",
      mine: true,
      title: "",
      ...active,
      text: b.model.question,
    });
    rows.push({
      ...waiting,
      id: "waiting",
      ...active,
      title: waiting?.item ? (b.model.sent?.automatic ? "OpenCode 自動初查中 · " : "AI 調查中 · ") + waiting.item.title
        : b.model.subscription ? ticketAI?.provider ?? "OpenCode" : "平台",
      text: b.model.subscription ? "正在確認查詢範圍…" : "正在比對案件和最新資料…",
    });
    b.model.queued.forEach((q, i) => {
      if (hidden(q.sent)) return;
      rows.push({
        id: "queued-" + i,
        ...position(q.sent, b.model.since),
        title: "排隊中",
        mine: true,
        text: q.question,
      });
    });
  }
  for (const row of rows) {
    if (row.current && row.item && groups.hosted.has(row.item.id)) row.reviewMoved = true;
  }
  return rows.sort(
    (a, b) => a.time - b.time || (a.order ?? 0) - (b.order ?? 0),
  );
}
// The native host exposes readings only once a worker actually receives the job.
function PendingCheck({model}: {model: Board["model"]}) {
  const preview = model.progress;
  const elapsed = Math.max(0, Math.floor(Date.now() / 1000) - model.since);
  const clock = <span className="elapsed" aria-hidden="true">{elapsed} 秒</span>;
  if (!preview) return <p className="checking" role="status">正在確認查詢範圍… {clock}</p>;
  if (preview.stale) return <p className="checking withdrawn" role="status">
    資料已變更或來源不完整，已撤下先前資料。{clock}
  </p>;
  const readings = Object.entries(preview.readings);
  return <section className="pendingCheck" aria-label="本次查證進度">
    <div className="checking" role="status">
      <strong>{preview.role}中</strong>
      <span>正核對 {readings.length} 個來源</span>{clock}
    </div>
    <details open>
      <summary>本次送查資料 · 尚未核對</summary>
      <dl>
        {readings.map(([name, value]) => <div key={name}>
          <dt>{name}</dt><dd>{value}</dd>
        </div>)}
      </dl>
    </details>
  </section>;
}

function time(t: number) {
  return new Date(t * 1000).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
export function AgentChat({
  native,
  openNative,
  searchButton,
  sources,
  requests,
  visible,
  workspace,
  changeDraft,
  changeView,
  changeQuestions,
  detailShortcut,
  returnToDetail,
  act,
  open,
  watch,
}: {
  native: ReturnType<typeof useOpenCode>;
  openNative: (id: string) => void;
  searchButton: React.Ref<HTMLButtonElement>;
  sources: () => void;
  requests: ReturnType<typeof useRequests>;
  visible: boolean;
  workspace: Workspace;
  changeDraft: (edit: DraftEdit) => void;
  changeQuestions: (event?:QuestionEvent) => void;
  detailShortcut?: DetailShortcut;
  returnToDetail?: React.ReactNode;
  changeView: (update:(view:ViewedInvestigations) => ViewedInvestigations) => void;
  act: Action;
  open: (id: string) => void;
  watch: () => void;
}) {
  const [edits, keep] = useState<Record<string, string>>({});

  const {board:b, view:viewed, running} = workspace;
  const advanced = b.config.advanced_ui;
  const [showHistory, revealHistory] = useState(false);
  const simple = !advanced && b.model.enabled;
  const now = Math.floor(Date.now() / 1000);
  const assignments = companyAssignments(b, now);
  const ticketAI = ticketOpenCode(b);
  const events = lines(b, assignments);
  const shift = React.useMemo(() => simple ? shiftSummary(b,now) : undefined, [simple,b,now]);
  // Collapse the backlog once. An assignment that arrives after opening
  // ADE must be visible even if the operator has never sent a question.
  const [backlog] = useState(() => new Map(Object.values(b.cases).filter(c => canResumeDetail(c))
    .map(c => [c.id, identity(c)])));
  const firstQuestion = events.findIndex(row => row.mine);
  const beforeChat = simple && !showHistory
    ? firstQuestion < 0 ? events.length : firstQuestion : 0;
  function isNew(row: Line) {
    const c = row.item;
    return !!row.current && !!c && canResumeDetail(c) && (!backlog.has(c.id) || !canResumeDetail(c,backlog.get(c.id)));
  }
  const greet = !!shift && !showHistory && firstQuestion < 0 && !events.some(isNew);
  const earlier = beforeChat > 0 && events.slice(0,beforeChat).some(row => !isNew(row));
  const {updates, latest} = caseTimeline(b, events);
  const priority = React.useMemo(() => taskPriority(b, now), [b, now]);
  const sourcesReady = b.model.enabled && !priority.gap;
  const currentView = updateView(b, viewed, running, visible && !greet);
  useLayoutEffect(() => {
    if (currentView !== viewed) changeView(old => old === viewed ? currentView : old);
  }, [currentView, viewed, changeView]);
  const results = investigationResults(b, currentView, now);
  const resultQueue = resultTasks(b, results, priority, now);
  const brief = React.useMemo(() => groupUnread(b), [b]);
  const unread = brief.total;
  const hint = useReturnHint(visible, b, brief.newest);
  const [panel, setPanel] = useState<Panel>(null);
  const totals = React.useMemo(() => overviewCounts(b, now), [b, now]);
  const replies = React.useMemo(() => replyDays(b, now), [b, now]);
  const schedule = scheduleRows(b, now);
  const returns = returnCases(b, now);
  type Origin = BriefVisit | ScheduleVisit | {returnId: string};
  const [restore, setRestore] = useState<Origin>();
  function showPanel(next: Panel, origin?: Origin) {
    if (next === "changes" || panel === "changes") hint.dismiss();
    setRestore(origin);
    setPanel(next);
  }
  const agent = b.agent;
  const context = b.model.company ? [] : agent.recent.slice(0, agent.comparing ? 2 : 1);
  const cloud = b.model.cloud_chat;
  // The empty key is general chat. A submit captures the exact edit it sent.
  const [scope, selectScope] = useState("");
  const currentPage = numberedPage(b);
  const drafts = workspace.drafts.chat;
  const [mode, changeMode] = useState<"command" | "draft">();
  const [command, setCommand] = useState<ChatDraft>();
  // Keep edits on the failed turn, independent of the underlying composer.
  const [editing, setEditing] = useState<number>();
  const [revisions, setRevisions] = useState(() => new Map<number, string>());
  const revision = editing === undefined ? undefined
    : events.find(row => row.revision?.number === editing)?.revision;
  const stopped = editing !== undefined && (!revision || !!revision.reason);
  React.useEffect(() => {
    if (!revisions.size) return;
    const removed = [...revisions.keys()].filter(n => !events.some(row => row.revision?.number === n));
    if (removed.length) setRevisions(old => {
      const next = new Map(old);
      for (const n of removed) next.delete(n);
      return next;
    });
  }, [events, revisions]);
  const selected = b.cases[scope];
  const [peek, setPeek] = useState<DetailOrigin>();
  const [wide, setWide] = useState(false);
  const detail = simple && peek && canResumeDetail(b.cases[peek.id], peek) ? b.cases[peek.id] : undefined;
  const detailIndex = detail ? locate(events, {id: detail.id, mode: "case"}) : -1;
  const detailRow = events[detailIndex];
  useLayoutEffect(() => {
    if (detailIndex < 0) {
      setPeek(undefined);
      setWide(false);
    }
  }, [detailIndex]);
  const unavailable = !!scope && (!visibleCase(selected) || selected.closed || selected.unlisted);
  const draft = drafts.get(scope);
  const hidden = !!scope && !visibleCase(selected);
  const busy = b.model.enabled && cloud && !!b.model.question;
  // An unfinished command stays local even if the reply arrives before Enter.
  // Never reinterpret a general or case draft as a management action.
  // In the simple view, only an existing command draft can use this mode.
  const local = editing === undefined && b.model.enabled && (advanced || !!command) &&
    (mode === "command" || (!mode && !scope && !draft && ((busy && !b.model.sent?.automatic) || !!command)));
  const q = editing !== undefined ? (stopped ? "" : revisions.get(editing) ?? revision?.text ?? "")
    : local ? command?.text ?? "" : hidden ? "" : draft?.text ?? "";
  const [pending, setPending] = useState<Interruption>();
  const previousBoard = useRef(b);
  useLayoutEffect(() => {
    const before = previousBoard.current;
    previousBoard.current = b;
    if (!simple) { setPending(undefined); return; }
    // A draft already in progress belongs to its original conversation.
    if (before === b || local || editing !== undefined) return;
    const news = arrivals(before,b);
    if (news.length) setPending(old => interrupt(old, conversationCase(before,scope), news, !!draft?.text));
  }, [b, simple, scope, draft, local, editing]);
  const questionTargets = pending && !pending.drafting && !local && editing === undefined ? pending : undefined;
  const draftPage = editing === undefined && b.model.enabled ? (local ? command : draft)?.page : undefined;
  const pageChanged = draftPage !== undefined && draftPage !== (currentPage?.number ?? 0);
  const rowPreview = draftPage !== undefined && numberedPreview(q, currentPage);
  const blocked = editing !== undefined ? stopped || !!b.model.question
    : pageChanged || (!local && (unavailable || busy || (!!scope && !!b.model.question)));
  const resumes = Array.from(drafts.keys()).filter(id => id && id !== scope);
  const [sending, lock] = useState(false),
    [unseen, more] = useState(false),
    [limit, expand] = useState(40);
  const [routeFailure, setRouteFailure] = useState<{draft: ChatDraft; message: string}>();
  const canRoute = advanced && !cloud && !b.model.company && b.model.enabled && editing === undefined && !local && !unavailable &&
    !pageChanged && !!q.trim() && !selected?.alert;
  const routeDraft = useRef<ChatDraft | undefined>(undefined);
  useLayoutEffect(() => {
    routeDraft.current = visible && canRoute ? draft : undefined;
    if (routeFailure && routeFailure.draft !== draft) setRouteFailure(undefined);
  }, [visible,canRoute,draft,routeFailure]);
  const feed = useRef<HTMLDivElement>(null),
    list = useRef<HTMLDivElement>(null),
    prompt = useRef<HTMLInputElement>(null),
    stick = useRef(true);
  const tail = events.slice(-1)[0];
  const questions = useQuestionLinks(b, events, workspace.questions, changeQuestions, visible, feed, index => {
    revealHistory(true);
    stick.current = false;
    expand(n => Math.max(n, events.length - index));
  }, detailShortcut);
  function end() {
    const x = feed.current;
    if (x) x.scrollTop = x.scrollHeight;
    stick.current = true;
    more(false);
  }
  useLayoutEffect(() => {
    if (!visible || greet) return;
    if (feed.current?.contains(document.activeElement) &&
        document.activeElement?.matches("textarea, input")) {
      more(true);
    } else if (stick.current) {
      end();
      // A full page can be taller than the conversation window.
      if (list.current) list.current.scrollIntoView({block: "start"});
    } else more(true);
  }, [visible, greet, showHistory, tail?.id, tail?.text, events.length, b.model.progress?.stale]);
  const [revealResults, reveal] = useState(false);
  useLayoutEffect(() => {
    if (!revealResults) return;
    reveal(false);
    const card = feed.current?.querySelector<HTMLElement>(".investigations");
    if (visible && card) focusResults(card);
  }, [revealResults, visible]);
  function openResults() {
    revealHistory(true);
    // Reuse the latest card. While jobs are running a fresh list request
    // still needs to capture the current rounds and their shared tickets.
    const card = !running.length && list.current?.querySelector<HTMLElement>(".investigations");
    if (card) reveal(true);
    else void send("調查結果", {localOnly:true, results:true});
  }
  const [destination, navigate] = useState<Jump>();
  // Keep the editor mounted when a list visit ends or another message arrives.
  // Only the ticket and review revision leave the editor, never the text.
  const [reviewEdits, setReviewEdits] = useState(new Map<string, number>());
  function keepReview(c: Item) {
    const interruption = otherCase(b,c.id);
    if (interruption && !workspace.questions.saved.includes(interruption.keep))
      changeQuestions(interruption);
    const revision = c.review?.revision;
    if (revision === undefined || reviewEdits.get(c.id) === revision) return;
    setReviewEdits(old => new Map(old).set(c.id, revision));
  }
  function edited(c: Item) {
    return !!c.review && reviewEdits.get(c.id) === c.review.revision && canReview(c);
  }
  const editIndex = reviewEdits.size ? events.findIndex(row =>
    (row.current && !row.reviewMoved && row.item && edited(row.item)) || row.recovered?.some(edited)) : -1;
  const [pinSchedule, pinCard] = useState(false);
  const scheduleIndex = pinSchedule ? events.findIndex(row => row.scheduleView === "live") : -1;
  const targetIndex = destination ? locate(events, destination) : -1;
  const landing = events[targetIndex];
  const sourceIndex = destination?.from ? events.findIndex(row => row.id === destination.from) : -1;
  // Only a click on an overview row starts a pass. Daily activity, answers
  // and change digests on the same message keep their own return targets.
  const origin = events[sourceIndex]?.overview;
  const overviewActions = destination?.overviewSeen && origin?.page && landing
    ? <OverviewActions page={origin.page[1] + 1} gap={!sourcesReady} back={returnToList} sources={sources}
        next={nextOverviewTask(b, origin, destination.id, destination.overviewSeen, now)}
        advance={id => {
          const seen = new Map(destination.overviewSeen);
          seen.set(destination.id, b.cases[destination.id].update?.seq ?? 0);
          visitCase({id, mode:"task", from:destination.from, overviewSeen:seen}, true);
        }}/>
    : null;
  const resultActions = destination?.investigation?.remaining && landing && events[sourceIndex]?.investigations === "live"
    ? <ResultActions next={nextResultTask(resultQueue, destination.id, destination.investigation)}
        gap={!sourcesReady} back={returnToList} sources={sources}
        advance={(id,owner) => visitInvestigation(id, owner, events[sourceIndex].id, destination.investigation)}/>
    : null;
  const fromPriority = destination?.returnFrom === "first" || destination?.returnFrom === "related";
  const firstActions = fromPriority && landing && events[sourceIndex]?.firstTask === "live"
    ? <FirstTaskActions priority={priority} current={destination.id} back={returnToList} sources={sources}
        advance={id => visitPriority(id, destination.from)}>
        <PriorityUpdate id={destination.id} shown={destination.priorityVersion} brief={brief} act={act}
          refresh={priorityVersion => visitCase({...destination, priorityVersion, focusTarget:"unread"}, true)}/>
      </FirstTaskActions>
    : null;
  // Keep both ends mounted when a poll adds more messages during an edit.
  const first = Math.max(0, Math.min(events.length - limit,
    targetIndex < 0 ? Infinity : targetIndex, sourceIndex < 0 ? Infinity : sourceIndex,
    scheduleIndex < 0 ? Infinity : scheduleIndex, editIndex < 0 ? Infinity : editIndex));
  const start = first > 0 && events[first]?.original?.id === events[first - 1].id ? first - 1 : first;
  function returnToList() {
    if (!destination || !feed.current) return;
    const source = Array.from(feed.current.querySelectorAll<HTMLElement>(".msg[data-line]"))
      .find(el => el.dataset.line === destination.from);
    const button = destination.schedule && source ? scheduleAnchor(source, destination.schedule)
      : destination.investigation && source ? investigationAnchor(source, destination.id, destination.investigation)
      : destination.returnFrom === "edits" ? Array.from(source?.querySelectorAll<HTMLButtonElement>(".unfinishedJump") ?? [])
          .find(el => el.dataset.editId === destination.id) ?? source?.querySelector<HTMLElement>(".unfinishedEdits, .askEditsAgain")
      : fromPriority && source ? priorityAnchor(source, destination.id, destination.returnFrom === "related")
      : destination.returnFrom === "list" && source ? returnAnchor(source, destination.id)
      : destination.returnFrom === "status" ? Array.from(source?.querySelectorAll<HTMLButtonElement>("[data-return-id]") ?? [])
          .find(el => el.dataset.returnId === destination.id) ?? source?.querySelector<HTMLButtonElement>(".returnStatusJump")
      : destination.returnFrom === "case" ? Array.from(source?.querySelectorAll<HTMLButtonElement>("[data-status-id]") ?? [])
          .find(el => el.dataset.statusId === destination.id) ?? source?.querySelector<HTMLButtonElement>(".caseStatusJump")
      : destination.mode === "question" ? source?.querySelector<HTMLButtonElement>(".originalQuestion")
      : Array.from(source?.querySelectorAll<HTMLButtonElement>(
      destination.update ? "[data-later]" : "[data-topic]") ?? [])
      .find(el => (el.dataset.later ?? el.dataset.topic) === destination.id);
    expand(n => Math.max(n, events.length - start));
    // From a daily answer it is possible to inspect the original question,
    // a newer check or the live ticket and still return to the daily search.
    navigate(destination.previous && {...destination.previous, restoring: true});
    const daily = destination.dailyButton;
    const anchor = daily ? (daily.getClientRects().length ? daily
      : source?.querySelector<HTMLElement>(destination.returnFrom === "dailyReplies" ? ".dailyReplies > summary"
        : destination.mode === "answer" ? ".dailyQuestions > summary" : ".dailyActivity > summary") ?? source) : button ?? source;
    anchor?.focus({ preventScroll: true });
    anchor?.scrollIntoView({ block: "center" });
  }
  function investigationAnchor(source: HTMLElement, id: string, visit: NonNullable<Jump["investigation"]>) {
    if (b.cases[visit.owner]?.sessions.standard?.generation === visit.generation) {
      const match = Array.from(source.querySelectorAll<HTMLButtonElement>(".investigationJump, .investigationResult"))
        .find(el => (el.dataset.investigationId ?? el.dataset.resultId) === id &&
          el.closest<HTMLElement>("[data-owner]")?.dataset.owner === visit.owner);
      if (match) return match;
    }
    return source.querySelector<HTMLElement>(".investigations, .askInvestigationsAgain");
  }
  function visitInvestigation(id: string, owner: string, from: string, previous?: ResultVisit) {
    const session = b.cases[owner]?.sessions.standard;
    if (!session) return;
    const pending = session.state === "running";
    const investigation = pending ? {owner, generation:session.generation} : visitResult(resultQueue, id, previous);
    if (!investigation || investigation.owner !== owner || investigation.generation !== session.generation) return;
    if (pending) changeView(old => updateView(b, old, running, visible, id));
    visitCase({id, mode:"task", from, returnFrom:"investigations", investigation}, true);
  }
  function answerOrigin(from?: Line) {
    return destination?.mode === "answer" && from === landing ? destination : undefined;
  }
  function visitAnswer(number: number, from: Line, button: HTMLButtonElement) {
    const next: Jump = {mode: "answer", id: "agent-" + number, from: from.id, dailyButton: button};
    if (locate(events, next) < 0) return;
    stick.current = false;
    navigate(next);
  }
  function jump(id: string, from?: Line, update?: LaterUpdate, stayInChat = false, dailyButton?: HTMLButtonElement) {
    const mode = update?.kind === "proof" ? "proof" : update ? "task"
      : from?.digest ? "change" : !from || from.taskLinks ? "task" : "case";
    visitCase({id, mode, from: from?.id, update, dailyButton, previous: answerOrigin(from)}, stayInChat);
  }
  function visitCase(next: Jump, stayInChat = false) {
    setPeek(undefined);
    if (!visibleCase(b.cases[next.id])) return;
    if (locate(events, next) < 0) {
      if (!stayInChat) open(next.id);
      return;
    }
    revealHistory(true);
    changeQuestions(otherCase(b,next.id));
    stick.current = false;
    expand(n => Math.max(n, events.length - start));
    navigate(next);
  }
  async function askShift(c: Item) {
    if (sending || !simple || !visibleCase(c)) return;
    showPanel(null);
    lock(true);
    try {
      // This dedicated submission never reads or clears a composer draft.
      // The host either starts the usual investigation or links the live case.
      if (!await act("ask_shift", c.id, String(c.opened))) return;
      navigate(undefined);
      focus(c.closed || c.unlisted ? "" : c.id);
      end();
    } finally {
      lock(false);
    }
  }
  const anchor = useRef<{element: HTMLElement; top: number} | undefined>(undefined);
  useLayoutEffect(() => {
    const saved = anchor.current;
    const list = feed.current;
    if (saved && saved.element.isConnected && list) {
      list.scrollTop += saved.element.getBoundingClientRect().top - saved.top;
    }
    anchor.current = undefined;
  }, [detail?.id, wide]);
  function rememberPosition() {
    const list = feed.current;
    if (!list) return;
    const top = list.getBoundingClientRect().top;
    const element = [...list.querySelectorAll<HTMLElement>(".line")].find(line => line.getBoundingClientRect().bottom > top);
    if (element) anchor.current = {element,top:element.getBoundingClientRect().top};
  }
  function inspectShift(id: string) {
    const c = b.cases[id];
    if (!canResumeDetail(c) || locate(events, {id, mode:"case"}) < 0) {
      visitCase({id, mode:"task"});
      return;
    }
    showPanel(null);
    if (detail?.id !== id) rememberPosition();
    setPeek(identity(c));
  }
  function visitChange(origin: BriefVisit) {
    visitCase({id: origin.id, mode: "task", brief: origin, focusTarget:origin.refreshed ? "unread" : undefined});
  }
  function visitPriority(id: string, from?: string, related = false) {
    visitCase({id, mode:"task", from, returnFrom:related ? "related" : "first",
      priorityVersion:selectedUnread(brief.groups, id)?.version}, true);
  }
  function visitReturn(id: string, from?: Line) {
    showPanel(null);
    visitCase({id, mode: "task", returnFrom: from?.returnTicket ? "status" : "list", from: from?.id}, true);
  }
  function resumeReview(id: string) {
    showPanel(null);
    // Preserve the original navigation when refocusing that same editor.
    if (destination?.id === id && destination.mode === "task") {
      visitCase({...destination, restoring:false, focusTarget:"editor"}, true);
    } else {
      visitCase({id, mode:"task", focusTarget:"editor"}, true);
    }
  }
  useLayoutEffect(() => {
    if (!destination || destination.restoring || !landing || !feed.current) return;
    const row = Array.from(feed.current.querySelectorAll<HTMLElement>(".msg[data-line]"))
      .find(el => el.dataset.line === landing.id);
    if (!row) return;
    const {id, mode} = destination;
    let target = row;
    if (destination.focusTarget === "unread") {
      target = row.querySelector(".latestUnread, .priorityDetails") ?? row;
    } else if (mode === "proof") {
      // A current turn can display its one copy of the evidence in the review panel.
      const proof = row.querySelector<HTMLDetailsElement>(":scope > .proofList, :scope > .reviewPanel .reviewFacts .proofList");
      if (proof) {
        proof.open = true;
        target = proof.querySelector("summary") ?? row;
      }
    } else if (mode === "change") {
      const delta = row.querySelector<HTMLDetailsElement>(".evidenceDelta");
      if (delta) {
        delta.open = true;
        target = delta.querySelector("summary") ?? row;
      }
    } else if (mode === "task") {
      const kind = currentTarget(b.cases[id], sourcesReady).kind;
      if (kind === "review" || kind === "draft" || kind === "follow_up") {
        // An alert can host multiple tickets. Never focus the first sibling.
        const ticket = Array.from(row.querySelectorAll<HTMLElement>(".recoveryTicket"))
          .find(el => el.dataset.ticket === id);
        const editor = ticket?.querySelector("details");
        if (editor) editor.open = true;
        const scope = ticket ?? (row.dataset.case === id ? row : undefined);
        const checkReply = (destination.focusTarget === "editor" || destination.returnFrom || events[sourceIndex]?.overview) &&
          kind === "draft" && b.cases[id].reply_base != null;
        target = scope?.querySelector<HTMLElement>(kind === "follow_up" ? ".replyWait input"
          : checkReply ? ".followupControls input" : ".reviewPanel textarea") ?? row;
      } else if ((kind === "retry" || kind === "start") && !landing.sharingActive) {
        target = row.querySelector(".recheckCase") ?? row;
      }
    }
    target.focus({preventScroll:true});
    target.scrollIntoView({block:destination.focusTarget === "unread" ? "nearest" : target === row ? "start" : "center"});
    more(true);
    // A background refresh may change the link but must never steal focus.
  }, [destination]);
  function focus(id: string, fromReply = false) {
    setPending(undefined);
    if (detail) rememberPosition();
    // Keep the answer alongside the composer only when both fit.
    const columns = feed.current?.closest(".chatColumns");
    if (fromReply && columns && columns.clientWidth > 820) setWide(false);
    else setPeek(undefined);
    changeQuestions(otherCase(b,id));
    setEditing(undefined);
    changeMode(undefined);
    selectScope(id);
    prompt.current?.focus();
  }
  function editFailure(number?: number) {
    setEditing(number);
    prompt.current?.focus();
  }
  function switchMode(next: "draft" | "command") {
    changeMode(next);
    prompt.current?.focus();
  }
  function edit(id: string, value: ChatDraft) {
    changeDraft({round:"chat",id,value});
  }
  function checkReturn(id: string) {
    return advanced && <button type="button" className="checkReturn" data-case={id} disabled={sending}
      onClick={() => void send("查轉回狀態 " + id, {localOnly:true})}>查轉回狀態</button>;
  }
  // Resolve the same scope and numbered list as the chat composer. Moving a
  // draft is local and never invokes the regular send path, even on failure.
  async function routeToOpenCode() {
    if (!canRoute || !draft || sending) return;
    lock(true);
    setRouteFailure(undefined);
    try {
      const {id, question} = await window.__TAURI__.core.invoke<{id: string; question: string}>(
        "native_route", {id: scope, question: q.trim(), page: draftPage ?? null});
      if (routeDraft.current !== draft) return;
      const c = b.cases[id];
      if (!visibleCase(c) || c.closed || c.alert || c.unlisted || (scope && scope !== id))
        throw "無法確認目標工單。請核對單號。";
      if (native.draft(c)?.text)
        throw id + " 已有 OpenCode 草稿，請先查看。";
      if (native.records[id]?.state === "running")
        throw id + " 正在查案，請等這次查案完成後再追問。";
      native.edit(c, question);
      changeDraft({round:"chat",id:scope,submitted:draft});
      openNative(id);
    } catch (error) {
      setRouteFailure({draft, message: String(error)});
    } finally {
      lock(false);
    }
  }
  async function send(text: string, options: {target?: string; choice?: string; submitted?: boolean; page?: number; localOnly?: boolean; results?: boolean} = {}) {
    if (!text.trim() || sending || (options.submitted && blocked)) return;
    lock(true);
    try {
      if (options.submitted && editing !== undefined) {
        if (await act("ask_retry", String(editing), text.trim())) {
          setEditing(current => current === editing ? undefined : current);
          end();
        }
        return;
      }
      const daily = b.model.enabled && /^(每日總結|今日總結|今天的總結|幫我總結今天的工作)[。？?]?$/.test(text.trim());
      const submittedCommand = options.submitted && local;
      const pageId = options.submitted && draftPage !== undefined ? "page:" + draftPage : "";
      const target = options.target ?? scope;
      const ok = options.submitted && !local && target
        ? await act("ask_case", target, text.trim())
        : options.page !== undefined
          ? await act("list_page", String(options.page), text)
          : daily
            ? await act("daily", "", String(new Date().setHours(0, 0, 0, 0) / 1000))
            : submittedCommand || busy || options.localOnly
              ? await act("local_command", pageId, text.trim())
              : await act(options.submitted && b.model.enabled ? "ask_analysis" : "agent", options.choice ?? pageId, text.trim());
      if (ok) {
        if (submittedCommand) setCommand(old => old === command ? undefined : old);
        else if (options.submitted) {
          if (!scope && mode === "draft") changeMode(old => old === "draft" ? undefined : old);
          if (draft) changeDraft({round:"chat",id:scope,submitted:draft});
          if (options.target) focus(options.target);
          else if (pending?.drafting) setPending(undefined);
        }
        end();
        if (options.results) reveal(true);
      }
    } finally {
      lock(false);
    }
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (questionTargets) {
      if (questionTargets.choosing || blocked || sending || !q.trim()) return;
      const target = addressed(b, questionTargets, q);
      if (target) void send(q, {submitted:true, target});
      else setPending({...questionTargets, choosing:true});
      return;
    }
    void send(q, {submitted:true});
  }
  async function requestInvestigation(item: Item) {
    if (sending || busy) return;
    lock(true);
    try {
      if (await act(...investigationRequest(item))) end();
    } finally {
      lock(false);
    }
  }
  const replyTasks = totals.counts.reply_tasks ? {
    count: totals.counts.reply_tasks, earlier: totals.earlierReplyTasks, sending,
    open: () => {showPanel(null); void send("回覆後待辦", {localOnly:true});},
  } : undefined;
  // Keep today's live shortcut off older summaries and historical pages.
  const today = localMidnight(now);
  const latestDaily = replyTasks?.earlier ? [...events].reverse().find(row => row.day?.start === today) : undefined;
  const idleCommand = advanced && b.model.enabled && !busy && !command && (scope || draft) &&
    <button type="button" className="localToggle" onClick={() => switchMode("command")}>本機指令</button>;
  return (
    <ReviewEditors b={b} now={now}><div className={simple ? "chat simpleChat" : "chat"}>
      <div className="chatTop">
        <div className="avatar">
          {simple ? <img src="icon.png" alt="" width={32} height={32}/> : <Sparkles size={19} />}
        </div>
        <div className="chatIdentity">
          <b>{simple ? "ADE 值班對話" : "值班 Agent"}</b>
          {returnToDetail}
          {advanced && running.length > 0 && <button type="button" className="investigationCount" disabled={sending}
            title="查看進行中調查與共用單號" onClick={() => void send("進行中調查", {localOnly:true})}>
            調查中 {running.length} 件
          </button>}
          <ResultShortcut queue={resultQueue} sending={sending} open={openResults}/>
          {questions.buttons}
          {!visible && detailShortcut && (b.model.company || detailShortcut.ticket.sessions.standard?.agent_dispatch) &&
            canReview(detailShortcut.ticket) && createPortal(
              <button type="button" className="detailQuestionResult"
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  detailShortcut.open();
                  visitCase({id:detailShortcut.ticket.id, mode:"task", focusTarget:"editor"}, true);
                }}>
                {currentTarget(detailShortcut.ticket, sourcesReady).label} →
              </button>, detailShortcut.slot)}
          <small title={cloud && native.ready && native.environment
            ? native.environment.agent + " · " + native.environment.model : undefined}>
            {b.model.enabled && (cloud
              ? (b.model.company ? "公司主 Agent · OpenCode" : "主 Agent · OpenCode")
              : "平台 · 來源摘要（無模型）")}
            {b.model.enabled && "　"}
            <span>{ticketAI?.status ?? (b.config.auto ? "自動調查開啟" : "自動調查關閉")}</span>
          </small>
        </div>
        <div className="chatActions">
          <CaseFinder b={b} visible={visible} button={searchButton} latest={latest}
            status={c => advanced || !b.model.enabled ? initialTicketLabel(b, c) ?? currentTarget(c, sourcesReady).label
              : shiftLabels[shiftCard(b,c,now).status]}
            inspect={(id, proof) => simple && !proof ? inspectShift(id) : jump(id, undefined, proof, true)} ask={focus}/>
          {requests.button}
          {b.model.enabled ? (
            <WorkTools b={b} shift={shift} askShift={askShift} sending={sending} brief={brief} panel={panel} setPanel={showPanel} act={act}
              restore={restore} visit={visitChange}
              rows={schedule} now={now} openSchedule={origin => visitCase({id: origin.id, mode: "task", schedule: origin})}
              visible={visible} send={send} sources={sources} watch={watch}/>
          ) : (
            <button className="sourceStatus" onClick={sources}>
              <Activity size={15}/>{b.sample || b.jira_at ? "來源狀態" : "來源未連線"}
            </button>
          )}
        </div>
      </div>
      {requests.panel}
      {b.model.enabled && hint.show && !panel &&
        <ReturnHint brief={brief} open={() => showPanel("changes")} dismiss={hint.dismiss} visit={visitChange}
          priority={advanced && priority.pick ? {sending, readFirst:!priority.pick.item.update && priority.unread.size > 0, open:() => {
            hint.dismiss();
            void send("優先建議", {localOnly:true});
          }} : undefined}/>}
      {shift?.warning && <button className="shiftWarning" type="button" onClick={sources}>
        <Activity size={15}/>{shift.warning} · 查看來源
      </button>}
      {b.model.enabled && <NextAction quiet={simple && panel !== "tasks" && panel !== "returns"} b={b} now={now} act={act} jump={jump} sources={sources} priority={priority}
        summary={returnSummary(returns) || (returns.later.length ? "轉回清單" : "")}
        replyTasks={replyTasks}
        toggleReturns={() => showPanel(panel === "returns" ? null : "returns")}
        returnPanel={panel === "returns" && <ReturnList list={returns} visit={visitReturn}
          panel={{restore: restore && "returnId" in restore ? restore.returnId : undefined}}/>}/>}
      <div className="chatColumns" onKeyDown={e => {
        if (detail && e.key === "Escape" && !e.defaultPrevented) {
          rememberPosition();
          setPeek(undefined);
        }
      }}>
      <div className="chatThread">
      <div
        ref={feed}
        className="scroll messages"
        role="log"
        aria-label="值班對話"
        onScroll={(e) => {
          const x = e.currentTarget;
          stick.current = x.scrollHeight - x.scrollTop - x.clientHeight < 65;
          if (stick.current) more(false);
        }}
      >
        <div className="chatWidth">
          {earlier && <button type="button" className="showShiftHistory"
            onClick={() => {stick.current = true; revealHistory(true);}}>查看先前動態</button>}
          {greet && shift && <ShiftGreeting shift={shift} visit={inspectShift} ask={askShift} sending={sending}/>}
          {!events.length ? (greet ? null :
            <div className="chatWelcome">
              <div className="avatar">
                <Sparkles size={26} />
              </div>
              <h2>今天的值班動態</h2>
              {assignments && <AssignmentStatus status={assignments}/>}
              <p>
                {requests.count
                  ? "有待回覆的問題，請從上方清單查看。"
                  : assignments ? "輸入「值班有什麼」列出已載入的工作。"
                  : b.unified ? "多來源主動巡檢已啟動。" : b.kuma ? "Uptime Kuma 主動巡檢已啟動。" : b.jira_at || b.sample
                    ? "目前沒有新的值班訊息。"
                    : "尚未連接 Jira 與監控來源。"}
                {!assignments && <><br />新派單、異常通知和調查結果都會出現在這裡。</>}
              </p>
              <button onClick={sources}>查看來源狀態</button>
            </div>
          ) : beforeChat > start ? null : start > 0 ? (
            <button onClick={() => expand(events.length - start + 40)}>較早的訊息</button>
          ) : simple ? null : (
            <p className="introText">
              新派單與監控異常會出現在這裡。回覆由你確認後自行送出。
            </p>
          )}
          {events.slice(start).map((row, index) => renderLine(row, start + index))}
        </div>
      </div>
      <div className="composer chatWidth">
        {b.model.enabled && <OpenCodeQueue client={native} board={b} open={openNative}/>}
        {!greet && unseen && (
          <button className="newer" onClick={end}>
            <ArrowDown size={15} />
            最新訊息
          </button>
        )}
        <form onSubmit={submit}>
          {questionTargets?.choosing && <section className="replyTargets" role="group" aria-label="你是問哪一張？">
            <b>你是問哪一張？</b>
            {[questionTargets.original, ...questionTargets.incoming].map((origin, i) => {
              const c = b.cases[origin.id];
              const live = canResumeDetail(c,origin);
              return <button type="button" key={origin.id} data-target={origin.id}
                disabled={!live || sending || blocked} onClick={() => void send(q,{submitted:true, target:origin.id})}>
                <small>{i ? "剛收到" : "原本在聊"}</small>
                {live ? <><strong>{c.id}</strong><span>{c.title}</span></> : "案件已變更"}
              </button>;
            })}
          </section>}
          <ResumeReviews visit={resumeReview}/>
          {resumes.length > 0 && (
            <div className="resumeDrafts" role="group" aria-label="未送出的追問">
              草稿
              {resumes.map(id => <button key={id} type="button" data-resume={id}
                onClick={() => focus(id)}>{id}</button>)}
            </div>
          )}
          {editing !== undefined ? (
            <div className="routing editingQuestion" data-scope={revision?.scope ?? ""}>
              <strong id="editingTarget" role="status">
                {stopped ? revision?.reason ?? "原問題已無法查看，已停止編輯。"
                  : "重新編輯 · " + (revision?.scope ? "追問 " + revision.scope : "一般提問")}
              </strong>
              {!stopped && <span>{busy ? "查證中，請稍後送出"
                : (ticketAI?.provider ?? "OpenCode") + " · 只提問，不執行指令"}</span>}
              {!stopped && q !== revision?.text &&
                <button type="button" className="resetEdit" disabled={sending} onClick={() => {
                  setRevisions(old => {
                    const next = new Map(old);
                    next.delete(editing);
                    return next;
                  });
                  prompt.current?.focus();
                }}>還原原文</button>}
              <button type="button" className="leaveEdit" disabled={sending}
                onClick={() => editFailure()}>回到原輸入</button>
            </div>
          ) : local ? (
            <div className="routing localMode">
              <strong id="commandMode" role="status">{busy ? "查證中 · " : ""}本機指令，僅在此裝置執行</strong>
              <button type="button" className="leaveLocal" onClick={() => switchMode("draft")}>
                {scope && !hidden ? "回到 " + scope + " 追問" : scope ? "回到追問"
                  : advanced || draft ? "回一般草稿" : "回一般對話"}
              </button>
              {command && !scope && !draft && <button type="button" className="moveToGeneral"
                disabled={sending} onClick={() => {
                  edit("", command);
                  setCommand(undefined);
                  switchMode("draft");
                }}>移到一般草稿</button>}
            </div>
          ) : scope ? (
            <div className="routing" data-scope={hidden ? "" : scope}>
              <strong aria-live="polite" id="questionScope">
                {hidden ? "已無法查看這張單" : "追問 " + scope + (unavailable ? " · 目前無法追問" : simple ? " · " + selected.title : "")}
              </strong>
              <button type="button" className="leaveCase" onClick={() => focus("")}>
                回一般對話{drafts.has("") ? "（有草稿）" : ""}
              </button>
              {idleCommand}
            </div>
          ) : agent.choices.length > 0 ? (
            <div className="resolve">
              {agent.choices.map((id, i) => (
                <button
                  type="button"
                  disabled={sending || busy}
                  key={id}
                  onClick={() => send(id, {choice: id})}
                >
                  {i + 1} · {id} {b.cases[id]?.title}
                </button>
              ))}
              <button type="button" disabled={!!b.model.question} onClick={() => act("agent_reset")}>
                取消
              </button>
              {idleCommand}
            </div>
          ) : (advanced || context.length > 0) && (
            <div className="routing" data-context={context.join(",")}>
              <Sparkles size={14} />
              {b.model.company ? "指定編號或按「追問這件事」查案" : context.length
                ? "接續 " + context.join(" 與 ")
                : "自動辨識追問對象"}
              {context.length > 0 && (
                <button
                  type="button"
                  aria-label="清除追問脈絡"
                  disabled={!!b.model.question}
                  onClick={() => act("agent_reset")}
                >
                  <X size={13} />
                </button>
              )}
              {advanced && context.length > 0 && agent.recent.length >= 2 && !agent.comparing && (
                <button
                  type="button"
                  disabled={sending || busy}
                  onClick={() => send("這兩件事有關係嗎？")}
                >
                  比對最近兩件
                </button>
              )}
              {idleCommand}
            </div>
          )}
          {visible && b.model.enabled && editing === undefined && !local && scope && !hidden &&
            <RecentCheckHint b={b} key={scope} id={scope} gap={!sourcesReady} input={prompt} time={time}/>}
          {editing === undefined && !local && (busy || !!command) && <div className="routing commandChoice">
            {busy && <span>{advanced && b.model.sent?.automatic ? "正在自動初查，可先寫下一題，或用本機指令查狀態。" : "查證中，可先寫下一題。"}</span>}
            {(advanced || command) && <button type="button" className="localToggle" onClick={() => switchMode("command")}>
              {command ? "回本機指令草稿" : "本機指令"}
            </button>}
          </div>}
          {pageChanged ? <div className="routing pageChanged" role="status">
            <strong>{currentPage ? "清單已更新，請先核對編號。" : "原清單已失效，請重新列出或輸入完整單號。"}</strong>
            {currentPage?.page && <button type="button" disabled={sending} onClick={() => {
              const updated = numberedDraft(q, currentPage);
              if (local) setCommand(updated);
              else edit("", updated);
              prompt.current?.focus();
            }}>改用最新清單第 {currentPage.page[1] + 1} 頁{rowPreview && "，" + rowPreview}</button>}
          </div> : rowPreview && <div className="routing pageReference" role="status">本頁{rowPreview}</div>}
          {canRoute && routeFailure && routeFailure.draft === draft &&
            <p role="alert" className="warning">{routeFailure.message}</p>}
          <div>
            <input
              ref={prompt}
              aria-label={editing !== undefined ? "重新編輯問題" : local ? "輸入本機指令" : "傳訊給值班 Agent"}
              aria-describedby={editing !== undefined ? "editingTarget" : local ? "commandMode" : scope ? "questionScope" : undefined}
              value={q}
              readOnly={editing !== undefined ? stopped || sending : !local && unavailable}
              maxLength={900}
              onChange={(e) => {
                const text = e.target.value;
                if (pending && !local && editing === undefined && (pending.choosing || !text))
                  setPending({...pending, choosing:false, drafting:false});
                if (editing !== undefined) setRevisions(old => new Map(old).set(editing, text));
                else if (local) setCommand(text ? numberedDraft(text, currentPage, command) : undefined);
                else edit(scope, scope || !b.model.enabled ? {text} : numberedDraft(text, currentPage, draft));
              }}
              placeholder={
                editing !== undefined ? stopped ? "請回到原輸入" : "確認問題與單號後再送出…"
                : local ? "工作總覽、查狀態 單號、提醒我 30 分鐘後看 單號…"
                : unavailable ? "案件狀態已變更，請回一般對話"
                : scope ? "直接輸入問題，無需重複單號…"
                : agent.choices.length
                  ? "輸入編號，或直接問新的問題…"
                  : context.length
                    ? "接著追問，或直接提另一件事…"
                    : simple ? "問值班助手，或輸入 Ticket 單號…" : advanced ? "詢問值班狀況，或輸入案件編號…" : "例如「值班有什麼？」或輸入 Ticket 編號"
              }
            />
            {canRoute && <button type="button" className="ocRoute" disabled={sending}
              title="移到 Ticket 的 OpenCode 分頁，確認後才查案"
              onClick={() => void routeToOpenCode()}>移到 OpenCode 草稿</button>}
            <button
              className={local || editing !== undefined ? "primary runCommand" : "primary"}
              aria-label={editing !== undefined ? "重新送出問題" : local ? "執行本機指令" : "送出追問"}
              disabled={!q.trim() || sending || blocked || questionTargets?.choosing}
            >
              {editing !== undefined ? "重新提問" : local ? "執行" : <ArrowUp size={18} />}
            </button>
          </div>
        </form>
        <small>{b.model.company ? "請勿輸入超出查案權限的資料、個資或憑證。"
          : cloud ? "個人 OpenCode 會依設定傳送查詢。請勿輸入公司資料、個資或憑證。"
          : "請勿輸入公司資料、個資或憑證。"}</small>
      </div>
      </div>
      {detail && detailRow && <aside className="shiftPane" data-wide={wide || undefined}
        aria-label={detail.id + " 案件詳情"}>
        <header>
          <strong>{detail.id}</strong><span title={detail.title}>{detail.title}</span>
          <button type="button" aria-label={wide ? "還原詳情" : "放大詳情"} onClick={() => {rememberPosition(); setWide(!wide);}}>
            {wide ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
          </button>
          <button type="button" aria-label="關閉詳情" onClick={() => {rememberPosition(); setPeek(undefined);}}><X size={18}/></button>
        </header>
        <div className="scroll" key={detail.id + ":" + detail.opened}>{renderLine(detailRow, detailIndex, true)}</div>
      </aside>}
      </div>
    </div></ReviewEditors>
  );

  function renderLine(row: Line, index: number, side = false) {
    if (!side && index < beforeChat && !isNew(row)) return null;
    const c = row.item, page = row.page;
    const finalKey = row.current && c?.alert && c.sessions.standard
      ? `alert-${c.id}-${c.sessions.standard.generation}` : row.id;
    const hasFinal = b.model.final_keys?.includes(finalKey);
    // Unopened automatic results stay short even when they arrive
    // while the operator is writing a general question.
    if (!side && simple && row.current && c &&
        (row === detailRow || row.turn?.automatic || row.automatic || (row.id === "waiting" && b.model.sent?.automatic) ||
          (!row.turn && !c.sessions.standard && !c.changed && !c.unlisted) ||
          (!row.turn?.chat_message && row.turn?.question === "首次唯讀查證")) &&
        row !== landing) {
      return <div className="line" key={questions.key(row.id)}>
        <div className="msg" data-line={row !== detailRow ? row.id : undefined} data-case={c.id} data-current={row !== detailRow || undefined} tabIndex={-1}>
          <div className="byline"><b>ADE</b><small>{time(row.time)}</small></div>
          <ShiftPreview c={c} card={shiftCard(b,c,now)} visit={inspectShift}/>
        </div>
      </div>;
    }
    const session = row.current && c && !c.alert && !b.model.questions?.[c.id] &&
      b.model.analysis_engine === "opencode" && c.sessions.standard?.agent_dispatch
      ? c.sessions.standard : undefined;
    const customer = side && !c?.changed && session && session.state !== "running";
    const investigation = row.current && c
      ? ticketInvestigation(b, c, native.records[c.id]?.state === "running") : undefined;
    const activity = row.current && c && assignmentComment(c, !sourcesReady, now);
    const comment = row.current && c && replyComment(c, !sourcesReady);
    const work = row.overview && overviewPage(b, row.overview, now, totals);
    const original = row.original?.id !== events[index - 1]?.id ? row.original : undefined;
    const later = updates.get(row.id);
    const facts = b.model.enabled && c && !c.alert && row.current && !row.reviewMoved
      ? reviewFacts(b, c) : undefined;
    const controls = row === landing ? overviewActions ?? firstActions ?? resultActions : null;
    const back = row !== landing || controls ? null : destination?.brief
      ? <ViewedChange visit={destination.brief} brief={brief} act={act} advance={visitChange}
          back={() => {showPanel("changes", destination.brief); navigate(undefined);}}/>
      : destination?.schedule ? <button className="backToSchedule backToList" onClick={() => {
          if (sourceIndex >= 0) returnToList();
          else {showPanel("schedule", destination.schedule); navigate(undefined);}
        }}>回到值班排程</button>
      : destination?.returnFrom === "list" ? <button className="backToReturns backToList" onClick={() => {
          if (sourceIndex >= 0) returnToList();
          else {showPanel("returns", {returnId: destination.id}); navigate(undefined);}
        }}>回到轉回清單</button>
      : destination?.returnFrom === "status" && sourceIndex >= 0
      ? <button className="backToReturnStatus backToList" onClick={returnToList}>回到轉回狀態</button>
      : destination?.returnFrom === "case" && sourceIndex >= 0
      ? <button className="backToCaseStatus backToList" onClick={returnToList}>回到案件狀態</button>
      : destination?.returnFrom === "dailyReplies" && sourceIndex >= 0
      ? <button className="backToDailyReplies backToList" onClick={returnToList}>回到當日回覆</button>
      : destination?.returnFrom === "edits" && events[sourceIndex]?.unfinished
      ? <button type="button" className="backToEdits backToList" onClick={returnToList}>回到未完成編輯</button>
      : destination?.returnFrom === "investigations" && events[sourceIndex]?.investigations
      ? <button type="button" className="returnInvestigation backToList" onClick={returnToList}>回到調查清單</button>
      : fromPriority && events[sourceIndex]?.firstTask === "earlier"
      ? <button className="backToFirstTask backToList" onClick={returnToList}>回到優先建議</button>
      : sourceIndex >= 0 ? <button className="backToList" onClick={returnToList}>
          {destination?.mode === "answer" || destination?.dailyButton ? "回到每日總結"
            : destination?.mode === "question" ? "回到回覆" : "回到原訊息"}
        </button> : null;
    const replyProps = session && c && {
      id: c.id, generation: session.generation, running: session.state === "running", simple,
    };
    const record = <>
          <div className="byline">
            <b>{row.mine ? "你" : "ADE"}</b>
            <small>{time(row.time)}</small>
            {c && <button type="button" onClick={() => simple && !side && row.current ? inspectShift(c.id) : open(c.id)}>
              {simple && !side && row.current ? `查看 ${c.id} 詳情` : `${c.id} ↗`}
            </button>}
            {row.current && c && !c.review?.at && c.prompt?.kind !== "follow_up" &&
              <JiraTicket b={b} c={c}/>}
            {(destination?.mode === "answer" || destination?.mode === "question" ||
              destination?.mode === "proof" || destination?.id === c?.id) && back}
          </div>
          {original && <button type="button" className="originalQuestion"
            onClick={() => {
              stick.current = false;
              navigate({mode: "question", id: original.id, from: row.id, previous: answerOrigin(row)});
            }}>
            <span>查看原問題 · {time(original.time)}</span>
            <b>{original.text}</b>
          </button>}
          {row.title && !(simple && row.title === "值班助手") && <h3>{row.title}</h3>}
          {hasFinal && <LocalFinalReply key={finalKey} replyKey={finalKey}/>}
          {!customer && replyProps && <OpenCodeFinalReply {...replyProps}/>}
          {activity && <small className="reviewBlock" data-comment-at={activity.at}>
            {time(activity.at)} {activity.label}。{c?.assignment_comment?.prior_turns
              ? "請核對上次判斷是否仍適用。" : "請核對留言內容。"}
          </small>}
          {later && <div className="laterUpdates" role="group" aria-label="查證後的變化">
            <span>後續進度</span>
            {later.map(change => change.kind === "closed"
              ? <span key={change.id}>{change.id} · {updateLabels.closed}</span>
              : <button type="button" key={change.id} data-kind={change.kind} data-later={change.id}
                  title={time(change.at) + " · 前往查看"}
                  onClick={() => jump(change.id, row, change)}>
                  {change.id} · {updateLabels[change.kind]} →
                </button>)}
            {!sourcesReady && <span>來源待確認</span>}
          </div>}
          {row.linked && <small>系統關聯 · {row.topics?.join(" ↔ ")}</small>}
          {row.investigations === "live"
            ? <InvestigationList rows={running} results={results} queue={resultQueue} gap={!sourcesReady} sources={sources}
                clear={() => changeView(old => clearResults(old, results))}
                visit={(id, owner) => visitInvestigation(id, owner, row.id)}/>
            : row.investigations === "earlier"
            ? <button type="button" className="askInvestigationsAgain openSchedule" disabled={sending}
                onClick={() => void send("進行中調查", {localOnly:true})}>查看目前進行中調查</button>
            : row.unfinished === "live"
            ? <UnfinishedEdits b={b} gap={!sourcesReady} sources={sources}
                visit={id => visitCase({id, mode:"task", from:row.id, returnFrom:"edits"}, true)}/>
            : row.unfinished === "earlier"
            ? <button type="button" className="askEditsAgain openSchedule" disabled={sending}
                onClick={() => void send("未完成編輯", {localOnly:true})}>查看目前未完成編輯</button>
            : row.firstTask === "live"
            ? <FirstTaskCard priority={priority} schedule={schedule} sources={sources}
                target={item => currentTarget(item, sourcesReady).kind}
                visit={(id, related) => visitPriority(id, row.id, related)}/>
            : row.firstTask === "earlier"
            ? <button type="button" className="askFirstAgain openSchedule" disabled={sending}
                onClick={() => void send("優先建議", {localOnly:true})}>查看目前優先建議</button>
            : simple && row.statusId && row.title === "值班助手"
            ? <ShiftAnswer b={b} c={b.cases[row.statusId]} now={now}
                visit={() => inspectShift(row.statusId!)}
                ask={() => focus(row.statusId!)}/>
            : row.statusId
            ? <CaseStatusCard b={b} id={row.statusId} now={now} schedule={schedule} sources={sources} visible={visible}
                target={item => currentTarget(item, sourcesReady).kind}
                visit={id => visitCase({id, mode:"task", from:row.id, returnFrom:"case"}, true)}/>
            : row.returnTicket
            ? <ReturnStatus b={b} c={row.returnTicket} now={now} sources={sources} visit={id => visitReturn(id, row)}/>
            : row.returnView === "live"
            ? <ReturnList list={returns} visit={id => visitReturn(id, row)}/>
            : row.returnView === "earlier"
            ? <button className="openReturns openSchedule" onClick={() => showPanel("returns")}>查看目前轉回清單</button>
            : row.scheduleView === "live"
            ? <ScheduleList b={b} rows={schedule} now={now} act={act} pinCard={pinCard}
                visit={origin => visitCase({id: origin.id, mode: "task", from: row.id, schedule: origin})}/>
            : row.scheduleView === "earlier"
            ? <button className="openSchedule" onClick={() => showPanel("schedule")}>查看目前排程</button>
            : row.day
            ? <DailySummary day={row.day} b={b} text={row.text} time={time}
                replyTasks={row === latestDaily ? replyTasks : undefined}
                replies={replies.get(row.day.start)} now={now}
                visitReply={(id, dailyButton) => visitCase({
                  id, mode:"task", from:row.id, returnFrom:"dailyReplies", dailyButton,
                }, true)}
                hasUpdate={number => updates.has("agent-" + number)}
                visit={(number, button) => visitAnswer(number, row, button)}
                jump={(id, button) => jump(id, row, undefined, true, button)}/>
            : row.overview ? null
            : row.followResult
            ? <FollowSummary result={row.followResult} time={time}/>
            : row.id === "waiting" && b.model.subscription
            ? <PendingCheck model={b.model}/>
            : row.mine ? <><p>{row.text}</p>{b.model.question_links?.volatile?.includes(row.id) && <small data-local-analysis-input>本機暫存分析問題｜原文不保存；重開後僅保留已送出紀錄</small>}</>
            : <AdoptionDetails separate={!!hasFinal || !!(row.current && c?.sessions.standard?.agent_dispatch &&
                (row.turn || c.sessions.standard.issue?.received))}>
                {b.model.question_links?.volatile?.includes(row.id)
                  ? <p data-local-analysis-reply onCopy={e=>e.preventDefault()} onCut={e=>e.preventDefault()}
                      style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",userSelect:"none"}}>{row.text}</p>
                  : row.advice ? <InvestigationBrief conclusion={row.text} advice={row.advice}/>
                  : row.title === "跨案件分析" ? <div className="comparison"><AnswerText text={row.text}/></div>
                  : <AnswerText text={row.text}/>}
              </AdoptionDetails>}
          {row.current && row.turn && c?.sessions.standard?.state === "done" &&
            c.sessions.standard.runtime?.startsWith("OpenCode") &&
            row.turn === c.sessions.standard.turns.at(-1) &&
            <small data-runtime="">{c.sessions.standard.runtime} · {c.sessions.standard.model}</small>}
          {questions.steps(row.id)}
          {work && <OverviewCard board={b} now={now} page={work} latest={!!row.latestOverview} sending={sending}
            target={ticket => currentTarget(ticket, sourcesReady).kind}
            refresh={command => void send(command, {localOnly:true})}
            visit={id => visitCase({id, mode:"task", from:row.id, overviewSeen:new Map()}, true)}
            sources={sources}/>}
          {row.revision && (row.revision.reason
            ? <small className="revisionNotice">{row.revision.reason}</small>
            : <button type="button" className="editFailure" disabled={sending}
                onClick={() => editFailure(row.revision!.number)}>
                {revisions.has(row.revision.number) ? "繼續編輯" : "重新編輯"}
                {row.revision.scope ? " · " + row.revision.scope : " · 一般提問"}
              </button>)}
          {row.recovered && (
            <section className="recoveryList" aria-label="關聯工單現況">
              <strong>關聯工單 · {row.recovered.length} 件未結</strong>
              {row.recovered.map(ticket => (
                <RecoveryTicket key={ticket.id} b={b} c={ticket} act={act} onEdit={keepReview}
                  checkReturn={checkReturn(ticket.id)}
                  back={destination?.id === ticket.id ? back : null}
                  footer={destination?.id === ticket.id ? controls : null}
                  inspect={() => jump(ticket.id, row)} />
              ))}
            </section>
          )}
          {row.reminderAt !== undefined && row.topics?.length === 1 &&
            <ReminderReceipt at={row.reminderAt} item={b.cases[row.topics[0]]}/>}
          {!!row.topics?.length && row.title !== "確認對象" && (
            <div className="topicLinks">
              {row.taskLinks && row.topics.length > 0 && <span>目前</span>}
              {row.topics.map(id => {
                if (id === "Runner Queue") return <button key={id} onClick={watch}>Runner Queue ↗</button>;
                const ticket = b.cases[id];
                if (!visibleCase(ticket)) return null;
                const link = row.taskLinks ? currentTarget(ticket, sourcesReady) : undefined;
                if (link?.kind === "closed") return <span key={id}>{id} · {link.label}</span>;
                const topic = <button key={id} data-topic={id} data-target-kind={link?.kind}
                  title={link ? "前往 " + id + " · " + link.label + "，不執行操作" : "查看案件 " + id}
                  onClick={() => b.model.enabled ? jump(id, row) : open(id)}>
                  {link ? <><b>{id}</b>{link.label} →</> : <>{id} {b.model.enabled ? "↑" : "↗"}</>}
                </button>;
                if (!row.digest) return topic;
                const seq = ticket.update?.seq;
                return <span className="digestCase" key={id}>
                  {topic}
                  {seq && seq <= row.digest.through ?
                    <ReadOne className="ackDigestCase" act={act} id={id}
                      shown={{source: "digest", number: row.digest.number, seq}}/>
                    : <small>{seq ? "有新異動" : "已讀"}</small>}
                </span>;
              })}
            </div>
          )}
          {visible && b.unified && sourcesReady && row.answerComment &&
            <AnswerComment item={row.answerComment} now={now}/>}
          {row.digest && !!row.topics?.length && (
            <div className="readChanges">
              {row.topics.some(id => (b.cases[id]?.update?.seq ?? Infinity) <= row.digest!.through)
                ? <button className="ackChanges" onClick={() => void act("ack_changes", String(row.digest!.number))}>
                    標示本頁已讀
                  </button>
                : <small>本頁顯示的版本已讀或已有更新</small>}
              {unread > 0 && <button onClick={() => send("異動摘要")}>查看最新未讀</button>}
            </div>
          )}
          {page && <div className="listPages" role="group" aria-label="清單翻頁">
            {page.index > 0 && <button disabled={sending}
              onClick={() => send("上一頁", {page: page.number})}>上一頁</button>}
            <small>第 {page.index + 1} / {page.pages} 頁</small>
            {page.index + 1 < page.pages && <button disabled={sending}
              onClick={() => send("下一頁", {page: page.number})}>下一頁</button>}
          </div>}
          {row.current && c && c.observation.since > 0 && <small className="observedCase">
            {time(c.observation.since)} 起由助手觀察，沿用現有巡檢。升級、資料異動、失聯或恢復會提醒。
            <button onClick={() => void act("take_back",c.id,String(c.observation.version))}>現在接回</button>
          </small>}
          {row.current && c && c.observation.reason && <small className="reviewBlock">
            助手已停止觀察 · {c.observation.reason}
          </small>}
          {row.turn && row.previous && <EvidenceDelta before={row.previous} after={row.turn}/>}
          {row.current && c?.contact?.next === null && <small className="reviewBlock">
            {new Date(c.contact.at * 1000).toLocaleString("zh-TW")} 曾記錄已在外部回覆
            {comment && c.reply_comment && <> · {time(c.reply_comment.at)} {comment}</>}
            {comment && visible && b.unified && b.cases[c.id] === c && <ReplyCommentButton item={c}/>}
          </small>}
          {row.reply && c && (b.model.enabled ? (
            <details className="draftPreview" onToggle={e => {
              if (e.currentTarget.open) e.currentTarget.scrollIntoView({block: "nearest"});
            }}>
              <summary>回覆草稿 · 請先確認{edits[row.id] !== undefined && " · 已編輯"}</summary>
              <Reply c={c} draft={edits[row.id] ?? c.sessions.standard.draft}
                edit={v => keep(old => ({ ...old, [row.id]: v }))}/>
            </details>
          ) : (
            <Reply c={c} draft={edits[row.id] ?? suggested(c)}
              edit={v => keep(old => ({ ...old, [row.id]: v }))}/>
          ))}
          {!customer && row.evidence && facts?.history?.evidence !== row.evidence && <Evidence rows={row.evidence} raw={!!row.advice}/>}
          {row.runner && <button onClick={watch}>查看巡檢紀錄</button>}
          {c && row.current && b.model.enabled && !c.alert && (
            row.reviewMoved ? (
              <button className="goToReview" onClick={() => jump(c.id)}>
                {c.prompt?.kind === "follow_up" ? "查看跟進" : c.review?.at ? "核對轉回草稿" : "前往恢復訊息確認影響"}
              </button>
            ) : <ReviewPanel key={c.id+"-"+c.review?.revision} b={b} c={c} act={act} facts={facts} onEdit={keepReview}/>
          )}
          {c && row.current && (
            <div className="contextActions">
              {investigation && !initialTicketLabel(b, c) && c.contact?.next == null && c.sessions.standard?.state !== "running" &&
                <button type="button" className="recheckCase" data-investigate={c.id}
                  disabled={sending || !!investigation.reason}
                  title={investigation.reason ?? ("交給主 Agent 派工 · " + investigation.provider)}
                  onClick={() => void requestInvestigation(c)}>
                  {row.sharingActive ? "另行查證本單" : investigation.label}
                </button>}
              {!customer && !c.unlisted && c.sessions.standard?.state !== "running" && (
                <button className="askCase" onClick={() => focus(c.id)}>追問這件事</button>
              )}
              {advanced && b.model.enabled && <button type="button" className="checkStatus" data-case={c.id}
                disabled={sending} onClick={() => void send("查狀態 " + c.id, {localOnly:true})}>查狀態</button>}
              {b.model.enabled && !c.alert && checkReturn(c.id)}
              {!investigation && !c.unlisted && c.contact?.next == null &&
                (!row.turn || c.changed || c.prompt?.kind === "retry" || (sourcesReady && c.source_check === "retry")) &&
                c.sessions.standard?.state !== "running" && (
                  <button className="recheckCase"
                    onClick={() => act("standard", c.id, "重新查證")}
                  >
                    {row.sharingActive ? "另行查證本單" : b.model.enabled && (!cloud || (c.alert && !b.kuma))
                      ? "查看來源摘要" : c.prompt?.kind === "start" ? "開始查證" : "重新查證"}
                  </button>
                )}
              {b.model.enabled && c.sessions.standard?.state === "running" && (
                <>
                  <button onClick={() => act("cancel_standard", c.id, String(c.sessions.standard.generation))}>
                    取消調查
                  </button>
                  {(c.sessions.standard.agent_dispatch || (c.alert && investigation)) && <small>{cancelDispatchHint}</small>}
                </>
              )}
              {advanced && b.model.enabled && !b.model.company && !cloud && !c.alert && !c.unlisted && (
                <button type="button" data-native-open={c.id} onClick={() => openNative(c.id)}>
                  OpenCode · {openCodeStatus(native.records[c.id]) || "手動查案"}
                </button>
              )}
              {!simple && <button type="button" onClick={() => open(c.id)}>查看詳情</button>}
              {(advanced || b.model.follows[c.id]) && <FollowControl c={c} b={b} act={act}/>}
            </div>
          )}
          {c && c.id === destination?.id && controls}
    </>;
    return (
      <div className={row.mine ? "line mine" : "line"} key={questions.key(row.id)}>
        {!simple && !row.mine && (
          <div className="avatar">
            <Sparkles size={16} />
          </div>
        )}
        <div className="msg" data-line={row.id} data-case={c?.id} data-current={row.current && (side || row !== detailRow) || undefined}
          data-follow-result={row.followResult && row.topics?.[0]}
          ref={!side && row === tail && (page || row.overview || row.returnView === "live" || row.unfinished === "live" || row.firstTask === "live" || row.investigations === "live") ? list : undefined}
          data-closed={c && row.id === c.id+"-closed" || undefined}
          tabIndex={row.mine || row.original || row.id === "waiting" || row.current || row.turn || row.checked || row.returnTicket || row.statusId || (c && row.id === c.id+"-closed") ? -1 : undefined}>
          {customer && replyProps && c ? <OpenCodeFinalReply key={replyProps.generation} {...replyProps}
            recipient={{evidence: row.evidence ?? [], ask: c.unlisted ? undefined : () => focus(c.id, true), record}}/> : record}
        </div>
      </div>
    );
  }
}

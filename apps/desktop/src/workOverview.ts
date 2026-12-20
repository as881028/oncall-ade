import type {Board, Item} from "./main";
import type {Task} from "./NextAction";
import {visibleCase} from "./laterUpdates.ts";
import {sourceGap, active, priorityReason, taskOrder} from "./workPriority.ts";
import {returnStatus} from "./returnStatus.ts";
import {localMidnight, registeredReply} from "./dailyReplies.ts";
import {companyAssignments} from "./companyAssignments.ts";
import type {unfinishedEdits} from "./reviewEdits";

type Message = Board["agent"]["messages"][number];
export type ChatDraft = {text:string; page?:number};

// A hidden or removed page never hands its shortcuts to a previous list.
export function numberedPage(b: Board) {
  if (!b.model.enabled) return;
  const after = Math.max(b.model.reset_at, b.agent.removed_page ?? 0);
  const m = [...b.agent.messages].reverse().find(row => row.page && row.number > after);
  return m && validRows(b, m) ? m : undefined;
}

function validRows(b: Board, m: Message) {
  if (m.topics.length > 10 || [...m.topics, ...m.page_owners ?? [], ...m.sent?.cases ?? []]
    .some(id => !visibleCase(b.cases[id]) || b.cases[id].id !== id)) return false;
  const rows = m.page_state?.rows;
  return !rows || (rows.length === m.topics.length && rows.every((r, i) => r.id === m.topics[i]));
}

const ordinal = /第\s*([0-9]+|[一二兩三四五六七八九十]+)\s*[張件筆]/g;

// Only preview a single unambiguous row. The host decides what a question
// means and rechecks the page, the selected case and its visibility.
export function numberedPreview(text: string, current?: Message) {
  if (!current) return;
  const matches = [...text.normalize("NFKC").matchAll(ordinal)];
  if (matches.length !== 1) return;
  const token = matches[0][1];
  const index = token === "兩" ? 2 : Number(token) || [..." 一二三四五六七八九十"].indexOf(token);
  const id = current.topics[index - 1];
  if (id) return "第 " + index + " 張 · " + id;
}

// Bind the draft when a reference first appears, including across a mode switch.
export function numberedDraft(text: string, current: Message | undefined, previous?: ChatDraft): ChatDraft {
  if (!text.normalize("NFKC").match(ordinal)) return {text};
  return {text, page:previous?.page ?? current?.number ?? 0};
}

type PageRow = {
  id:string; kind?:string; until:number; revision:number; updated:number; severity:number;
  state:string; observing:boolean; owner?:string; own:boolean; unlisted:boolean; changed:boolean;
};
export type PageState = {total:number; gap:boolean; restarted:boolean; opening:boolean; rows:PageRow[]};

const queries = {
  open: ["未結工作", "工作總覽"], alerts: ["未結告警", "未結告警"], tickets: ["未結工單", "未結工單"],
  attention: ["優先處理", "優先處理"], review: ["待覆核", "待覆核"],
  observing: ["助手觀察中", "助手觀察中"], waiting: ["回覆跟進", "等待更新"],
  reply_tasks: ["回覆後待辦", "回覆後待辦"],
} as const;
type Query = keyof typeof queries;

// Mirror the host's ReplyTasks query. A previous registration alone is
// insufficient. There must still be a live task that calls for a person.
function replyTask(c: Item, now: number) {
  const contact = registeredReply(c, now);
  if (!contact || !active(c) || c.sessions.standard?.state === "running" ||
      c.source_check === "running" || c.source_check === "tracked") return;
  if (c.prompt.kind === "follow_up" ? contact.next === 0 : contact.next == null) return contact;
}

// Aggregate once for all retained pages. The original page's IDs, including
// those no longer matching the filter, are never replaced with today's order.
export function overviewCounts(b: Board, now = Math.floor(Date.now() / 1000)) {
  const counts = {open:0, alerts:0, tickets:0, attention:0, review:0, observing:0, waiting:0, reply_tasks:0};
  const start = localMidnight(now);
  let later = 0, waiting = 0, due = 0, other = 0, earlier = 0;
  for (const [id, c] of Object.entries(b.cases)) {
    if (c.closed || !visibleCase(c)) continue;
    counts.open++;
    if (c.alert) counts.alerts++;
    else counts.tickets++;
    if (c.prompt?.kind === "review") counts.review++;
    const registered = c.id === id && replyTask(c, now);
    if (registered) {
      counts.reply_tasks++;
      if (registered.at < start) earlier++;
    }
    if (c.contact?.next != null) {
      counts.waiting++;
      if (!c.contact.next) due++;
    }
    if (c.observation.since) counts.observing++;
    else if (!c.prompt) other++;
    else if (active(c)) counts.attention++;
    else if (c.prompt.kind === "follow_up") waiting++;
    else later++;
  }
  const openSummary = ["待處理 " + counts.attention + " 件", later && "稍後提醒 " + later + " 件",
    waiting && "等待更新 " + waiting + " 件", counts.observing && "觀察中 " + counts.observing + " 件",
    other && "其他未結 " + other + " 件"].filter(Boolean).join(" · ");
  const followSummary = "等待更新 " + (counts.waiting - due) + " 件 · 已到期 " + due + " 件";
  const replySummary = counts.reply_tasks
    ? "今天以前登記 " + earlier + " 件 · 今天登記 " + (counts.reply_tasks - earlier) + " 件"
    : "已登記外部回覆的工單目前沒有待處理事項。";
  return {counts, openSummary, followSummary, replySummary, earlierReplyTasks:earlier};
}

export function isOverview(m: Message) {
  return !!m.page && m.through === undefined && Object.hasOwn(queries, m.page[0]);
}

function differs(old: PageRow, c: Item, owner?: string) {
  return c.closed || old.kind !== c.prompt?.kind || old.until !== (c.prompt?.until ?? 0) ||
    old.revision !== (c.review?.revision ?? 0) || old.updated !== (c.alert ? 0 : c.updated) ||
    old.severity !== c.severity || old.state !== (c.sessions.standard?.state ?? "") ||
    old.observing !== !!c.observation.since || old.owner !== owner || old.own !== (c.reply_base != null) ||
    old.unlisted !== c.unlisted || old.changed !== c.changed;
}

// Use the same live eligibility as the single-ticket card. The old text can
// include a return recommendation or a countdown and is never a fallback.
export function workStage(b: Board, c: Item, now: number) {
  if (c.closed) return {label:c.alert ? "告警已解除" : "工單已結束"};
  if (c.alert) return {label:c.observation.since ? "助手觀察中" :
    c.sessions.standard?.state === "running" ? "查證中" : c.severity ? "告警未解除" : "監控資料中斷"};
  const status = returnStatus(b, c, now);
  if (!status) return {label:"查看工單"};
  return {label:ticketStage(status, c)};
}

function ticketStage(status: NonNullable<ReturnType<typeof returnStatus>>, c: Item) {
  switch (status.state) {
    case "ready": return "核對轉回草稿";
    case "later": return c.reply_base != null ? "確認是否已回覆" : "核對轉回草稿";
    case "review": return "待人工覆核";
    case "waiting": return "等待更新";
    case "blocked": return status.reason;
    case "gap": return "來源待確認";
    default: return status.label;
  }
}

// Recommendations may skip tasks that still need to be visible in the full list.
// A pending recovery check can share its investigation, never its manual review.
export function actionable(b: Board, c: Task, now: number, gap: boolean) {
  const kind = c.prompt.kind;
  if (c.sessions.standard?.state === "running" || c.source_check === "running" ||
      c.source_check === "tracked" || (gap && kind !== "follow_up")) return;
  if (kind === "retry" || kind === "start" || kind === "alert") {
    if (c.source_check === "pending") return;
    const root = b.unified && c.signal?.owner;
    if (root && root !== c.id && !c.sessions.standard) {
      const owner = b.cases[root];
      if (visibleCase(owner) && !owner.closed && !owner.unlisted && owner.signal?.owner === root &&
          owner.sessions.standard?.state === "running") return;
    }
  }
  if (c.alert) return c.source_check === "retry" ? "待補查" : workStage(b, c, now).label;
  const status = returnStatus(b, c, now);
  if (!status || !["review","ready","check","due","retry","start","unlisted"].includes(status.state)) return;
  return c.source_check === "retry" ? "待補查" : ticketStage(status, c);
}

export const replyCheckLabel = "回覆後待補查";

// One ordering pass feeds both the task bar and the live priority answer.
// Explain the difference from the runner-up among actionable tasks only.
export function taskPriority(b: Board, now: number) {
  const items = Object.entries(b.model.enabled ? b.cases : {})
    .filter(([id, c]) => visibleCase(c) && id === c.id && !c.closed)
    .map(([, c]) => c);
  const tasks = items.filter((c): c is Task => !!c.prompt).sort(taskOrder);
  const gap = sourceGap(b, now);
  const choices = [];
  const unread = new Map<string, string>();
  const replyChecks = new Set<string>();
  for (const c of tasks) {
    if (!active(c)) break;
    // Only the representative selected by the host can match. A related
    // ticket can have its own reply, even after the top two have been read.
    const overlap = !gap && !c.unlisted && c.source_check === "retry" &&
      (c.prompt.kind === "retry" || c.prompt.kind === "start") && replyTask(c, now);
    if (choices.length === 2 && !c.update && !overlap) continue;
    const action = actionable(b, c, now, gap);
    if (!action) continue;
    if (overlap) replyChecks.add(c.id);
    const label = overlap ? replyCheckLabel : action;
    if (choices.length < 2) choices.push({item:c, label});
    if (c.update) unread.set(c.id, label);
  }
  const [first, second] = choices;
  const pick = choices.length ? {...first, reason:priorityReason(first.item, second?.item)} : undefined;
  return {items, tasks, gap, pick, unread, replyChecks};
}

// The primary action stays independent of read and edit state. Include
// interrupted work even if its reminder was postponed, without promoting it.
export function priorityContext(priority: ReturnType<typeof taskPriority>, groups: ReturnType<typeof unfinishedEdits>) {
  const {pick, tasks, unread, gap} = priority;
  const edits = new Map<string, typeof groups[number][0]>();
  if (!gap) {
    for (const [kind, entries] of groups) {
      for (const {id} of entries) edits.set(id, kind);
    }
  }
  const related = [];
  for (const item of tasks) {
    if (item === pick?.item || item.observation.since) continue;
    const edit = edits.get(item.id);
    const label = unread.get(item.id);
    if (!label && !edit) continue;
    related.push({item, edit, unread:!!label, label:label ?? (edit === "review"
      ? "繼續覆核" : edit === "check" ? "確認是否已回覆" : "繼續改寫")});
  }
  return {primaryEdit:pick && edits.get(pick.item.id), related};
}

// Visit each row on this particular page once, starting after the current
// row. A later unread event can bring a visited case back into this pass.
// These sequence numbers are local to navigation and never mark work read.
export function nextOverviewTask(b: Board, m: Message, current: string, seen: ReadonlyMap<string,number>, now: number) {
  const start = m.topics.indexOf(current);
  if (!b.model.enabled || start < 0 || !isOverview(m) || !validRows(b,m)) return;
  const gap = sourceGap(b, now);
  for (let step = 1; step < m.topics.length; step++) {
    const id = m.topics[(start + step) % m.topics.length];
    const c = b.cases[id];
    if (id === current || !active(c)) continue;
    if (m.page?.[0] === "reply_tasks" && !replyTask(c, now)) continue;
    const earlier = seen.get(id);
    if (earlier !== undefined && (c.update?.seq ?? 0) <= earlier) continue;
    const label = actionable(b, c, now, gap);
    if (!label) continue;
    return {id, label, reopened:earlier !== undefined,
      key:JSON.stringify([id, c.update?.seq, c.prompt.revision, c.prompt.updated, label])};
  }
}

export function overviewPage(b: Board, m: Message, now: number, totals = overviewCounts(b, now)) {
  if (!isOverview(m) || !m.page || !b.model.enabled ||
      [...m.topics, ...m.page_owners ?? []].some(id => !visibleCase(b.cases[id]))) return;
  const [key, index] = m.page;
  const query = key as Query;
  const [label, command] = queries[query];
  const gap = sourceGap(b, now);
  const assignments = query === "alerts" || query === "observing" ? undefined : companyAssignments(b, now);
  const uncertain = assignments && !assignments.ready;
  const total = totals.counts[query];
  const saved = m.page_state;
  const original = saved && saved.rows.length === m.topics.length &&
    saved.rows.every((r, i) => r.id === m.topics[i]) ? saved : undefined;
  const rows = m.topics.map((id, i) => {
    const c = b.cases[id];
    const root = c.signal?.owner;
    const owner = root && root !== id && visibleCase(b.cases[root]) ? root : undefined;
    const reply = query === "reply_tasks";
    const inactive = reply && !replyTask(c, now);
    const changed = original && (inactive || differs(original.rows[i], c, owner));
    const until = c.closed || c.observation.since ? 0 : c.prompt?.until ?? 0;
    const follow = c.prompt?.kind === "follow_up";
    const registered = reply ? registeredReply(c, now)?.at : undefined;
    const label = reply && !gap && !c.closed && c.source_check === "tracked" ? "定時追蹤"
      : reply && !gap && !inactive && c.source_check === "retry" ? "待補查"
      : workStage(b, c, now).label;
    return {c, label, owner, changed, until, follow, registered, inactive};
  });
  return {
    query, label, command:m.daily_start !== undefined ? "每日總結" : command,
    index, pages:m.pages ?? 1, original, rows, gap, total, assignments,
    // The original page is never renumbered by a poll. An incomplete list
    // can still contain useful work, but cannot establish that none exists.
    totalLabel: uncertain ? (total ? "已載入 " + total + " 件" : "") : "目前共 " + total + " 件",
    showOriginalCount: !assignments || (!uncertain && !original?.gap),
    relist: assignments?.ready && original && original.total !== total,
    changed:rows.filter(r => r.changed).length,
    summary:uncertain ? "" : query === "open" ? totals.openSummary : query === "waiting" ? totals.followSummary
      : query === "reply_tasks" ? totals.replySummary : "",
  };
}

import type { Board, Item } from "./main";
import { visibleCase } from "./laterUpdates.ts";

export const replyStates = ["due", "changed", "waiting", "closed"] as const;
type State = typeof replyStates[number];
export type ReplyFilter = State | "all";
type Row = {c: Item; at: number; next: number | null; state: State};
export type ReplyDay = {rows: Row[]; counts: Record<ReplyFilter, number>};

// Match the local midnight saved by the daily command, even on 23/25-hour days.
export function localMidnight(at: number) {
  return new Date(at * 1000).setHours(0, 0, 0, 0) / 1000;
}

export function registeredReply(c: Item, now: number) {
  if (!visibleCase(c) || c.alert || !c.contact) return;
  const {at} = c.contact;
  if (Number.isSafeInteger(at) && at > 0 && at <= now) return c.contact;
}

// Only the adapter can attest to an author and a public comment. The generic
// unread "Edited" event can outlive this registration or describe other work.
export function replyComment(c: Item, gap: boolean) {
  const reason = c.reply_comment;
  if (gap || !reason || !c.changed || c.closed || c.unlisted || c.signal?.origin !== "Jira" ||
      !reason.from || !reason.through || reason.from === reason.through || reason.through !== c.source_version ||
      !Number.isSafeInteger(reason.at) || !(reason.at > reason.registered && reason.at <= c.updated)) return;
  const contact = registeredReply(c,c.updated);
  if (contact?.next === null && contact.at === reason.registered) return "其他人新增公開留言";
}

// This is a revision of an assigned Ticket, not a reply to a registration.
// "other" can also be a colleague. Never use this to request a body preview.
export function assignmentComment(c: Item, gap: boolean, now = Math.floor(Date.now() / 1000)) {
  const event = c.assignment_comment;
  if (!event || gap || c.reply_comment || !visibleCase(c) || c.alert || c.closed || c.unlisted ||
      event.prior_registration !== c.contact?.at ||
      (c.contact && (c.contact.next !== null || !registeredReply(c, event.at) || c.contact.at >= event.at)) ||
      c.signal?.origin !== "Jira" || c.updated !== event.through || c.source_version !== String(event.through) ||
      ![event.from, event.at, event.through, event.received].every(Number.isSafeInteger) ||
      !(c.opened <= event.from && event.from < event.at && event.at <= event.through &&
        event.through <= event.received && event.received <= now)) return;
  return {at:event.at, label:"其他人新增公開留言"};
}

export function taskTitle(c: Item, gap: boolean) {
  const reason = replyComment(c, gap) ?? assignmentComment(c, gap)?.label;
  return reason ? reason + " · " + c.title : c.title;
}

// A contact is the operator's latest registration, never a delivery receipt.
// Its deadline can change independently. Only the host can expire a deadline.
export function replyDays(b: Board, now: number) {
  const days = new Map<number, ReplyDay>();
  if (!b.model.enabled) return days;
  for (const [id, c] of Object.entries(b.cases)) {
    const contact = registeredReply(c, now);
    if (!contact || c.id !== id) continue;
    const {at, next} = contact;
    const start = localMidnight(at);
    let day = days.get(start);
    if (!day) {
      day = {rows: [], counts: {all: 0, due: 0, changed: 0, waiting: 0, closed: 0}};
      days.set(start, day);
    }
    const state = c.closed ? "closed" : next == null ? "changed" : next === 0 ? "due" : "waiting";
    day.rows.push({c, at, next, state});
    day.counts[state]++;
    day.counts.all++;
  }
  for (const {rows} of days.values()) {
    rows.sort((a, b) => replyStates.indexOf(a.state) - replyStates.indexOf(b.state) ||
      (a.state === "waiting" ? (a.next ?? 0) - (b.next ?? 0) : 0) ||
      b.at - a.at || a.c.id.localeCompare(b.c.id));
  }
  return days;
}

export function replyPage(day: ReplyDay, filter: ReplyFilter, page: number) {
  const rows = filter === "all" ? day.rows : day.rows.filter(row => row.state === filter);
  const pages = Math.max(1, Math.ceil(rows.length / 10));
  const index = Math.max(0, Math.min(page, pages - 1));
  return {rows: rows.slice(index * 10, index * 10 + 10), index, pages};
}

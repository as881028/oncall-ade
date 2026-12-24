import type {Board, Item} from "./main";
import {investigationState} from "./ticketInvestigation.ts";
import {visibleCase} from "./laterUpdates.ts";
import {lastInvestigation} from "./reviewFacts.ts";
import {workStage} from "./workOverview.ts";
import {sourceGap} from "./workPriority.ts";
import {assignmentComment, registeredReply, replyComment} from "./dailyReplies.ts";

// Read a standard investigation only. Its completion says nothing about
// whether the alert cleared or who still needs to respond to a ticket.
function investigation(c: Item) {
  const s = c.sessions.standard;
  if (!s) return;
  switch (investigationState(s)) {
    case "running": return {label:"查證中"};
    case "cancelled": return {label:"查證已取消"};
    case "interrupted": return {label:"查證已中斷"};
    case "received": return {label:"已收到回覆，證據待核對"};
    case "blocked": return {label:"查證受阻"};
    case "done": {
      const turn = lastInvestigation(s.turns);
      if (!turn?.evidence.some(line => line.trim())) return {label:"尚無查證依據"};
      return {label:c.changed || c.unlisted ? "上次查證，資料待核對" : "查證完成", at:turn.time};
    }
    default: return {label:"尚未完成查證"};
  }
}

// Only an explicit, still-visible root can establish common membership.
// An inaccessible root must not expose its ID or bridge two other cases.
export function incident(b: Board, c: Item) {
  if (!b.unified || c.unlisted || !c.signal?.owner) return;
  const root = b.cases[c.signal.owner];
  if (visibleCase(root) && root.id === c.signal.owner && !root.unlisted && root.signal?.owner === root.id) return root;
}

type Summary = Pick<Item, "id" | "title" | "alert">;
export type Investigation = Summary & {waiting?:boolean; resuming?:boolean; started:number; executing:boolean; shared:Summary[]};

export function executing(b: Board, c: Item) {
  const s = c.sessions.standard;
  return s?.state === "running" && b.model.executing?.[0] === c.id && b.model.executing[1] === s.generation;
}

// A case with its own session has its own outcome. Only members without
// a session can inherit a visible owner's in-flight investigation.
export function investigations(b: Board) {
  if (!b.model.enabled) return [];
  const groups = new Map<string, Investigation>();
  const members: Item[] = [];
  const summary = ({id, title, alert}: Item): Summary => ({id, title, alert});
  for (const [id, c] of Object.entries(b.cases)) {
    if (id !== c.id || !visibleCase(c) || c.closed || c.unlisted) continue;
    const s = c.sessions.standard;
    if (s?.state === "running") {
      const pending = b.model.questions?.[id];
      const state = pending ? (pending.queued ? {resuming:true} : {waiting:true}) : {};
      groups.set(id, {...summary(c), ...state, started:s.started, shared:[], executing:executing(b,c)});
    } else if (!s && b.unified && c.signal?.owner) {
      members.push(c);
    }
  }
  for (const c of members) {
    const root = incident(b, c);
    if (root) groups.get(root.id)?.shared.push(summary(c));
  }
  const byId = (a: Summary, b: Summary) => a.id.localeCompare(b.id);
  const rows = [...groups.values()];
  for (const row of rows) row.shared.sort(byId);
  return rows.sort((a, b) => Number(b.executing) - Number(a.executing) || a.started - b.started || byId(a, b));
}

export function sameIncident(b: Board, ids: string[]) {
  const first = b.cases[ids[0]];
  const root = visibleCase(first) && incident(b, first);
  return !!root && ids.every(id => visibleCase(b.cases[id]) && incident(b, b.cases[id]) === root);
}

// Only the selected ticket owns a registration. A deadline is a local
// reminder, never proof that the other party has (or hasn't) replied.
function replyProgress(c: Item, gap: boolean, now: number) {
  if (c.alert || c.closed) return;
  if (c.unlisted) return {state:"unlisted", text:"工單已移出清單，無法核對新留言。"};
  if (gap) return {state:"gap", text:"來源待確認，暫時無法核對新留言。"};
  const event = assignmentComment(c, gap, now);
  if (event) return {state:"assignment", text:event.label + "，請核對內容。", at:event.at};
  const contact = registeredReply(c, now);
  if (!contact) return {state:"missing", text:c.contact
    ? "無法核對回覆登記時間及後續留言。" : "本機尚無回覆登記，無法確認後續留言。"};
  const reason = replyComment(c, gap);
  if (reason && c.reply_comment && c.reply_comment.at <= now)
    return {state:"comment", text:"登記回覆後，" + reason, at:c.reply_comment.at};
  if (contact.next === 0) return {state:"due", text:"跟進時間已到，無法確認是否有新留言。"};
  if (contact.next != null) return {state:"waiting", text:"仍在等待更新，無法確認是否有新留言。"};
  return c.changed
    ? {state:"changed", text:"工單有更新，無法確認是否有新留言。"}
    : {state:"unknown", text:"已登記回覆，無法確認後續是否有新留言。"};
}

export function caseStatus(b: Board, id: string, now: number) {
  const c = b.cases[id];
  if (!b.model.enabled || !visibleCase(c) || c.id !== id) return;
  const gap = sourceGap(b, now);
  const root = incident(b, c);
  const linked = root && root.id !== id && (!c.closed || c.alert);
  const sharing = linked && !c.sessions.standard;
  const unavailable = !root && b.unified && !c.closed && !c.unlisted &&
    !!c.signal?.owner && c.signal.owner !== id;
  const line = (item: Item, role: string) => {
    const stage = workStage(b, item, now);
    let label = gap && item.alert && !item.closed ? "監控狀態待確認" : stage.label;
    const session = item.sessions.standard, progress = investigation(item);
    // A queued investigation also has state "running". Use the same host
    // claim as the investigation list, keeping any source warning above it.
    if (progress && session?.state === "running" && session.generation > 0 && !item.closed && !item.unlisted) {
      const phase = b.model.questions?.[item.id] ? (b.model.questions[item.id].queued ? "等待接續" : "等待人工補充") : executing(b,item) ? "查證執行中" : "等待執行";
      if (label === progress.label) label = phase;
      progress.label = phase;
    }
    return {id:item.id, title:item.title, role, label, progress};
  };
  const main = line(c, c.alert ? "告警" : "工單");
  const related = [];
  if (linked) {
    related.push(line(root, sharing ? "共用調查" : root.alert ? "關聯告警" : "關聯工單"));
  }
  if (root && (c.alert || !c.closed)) {
    for (const peer of Object.values(b.cases)) {
      if (peer.id === id || peer === root || !visibleCase(peer) || incident(b, peer) !== root) continue;
      if (peer.alert && !c.alert) related.push(line(peer, "關聯告警"));
      if (!peer.alert && !peer.closed && c.alert) related.push(line(peer, "關聯工單"));
    }
  }
  return {main, related, gap, unavailable, reply:replyProgress(c, gap, now)};
}

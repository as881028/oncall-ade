import type {Board, Item} from "./main";
import type {Task} from "./NextAction";
import {visibleCase} from "./laterUpdates.ts";
import {companyAssignments} from "./companyAssignments.ts";

// Match the host's heartbeat window. The clock also advances between polls.
export function sourceGap(b: Board, now = Math.floor(Date.now() / 1000)) {
  return !!(b.unknown || b.monitor_error || b.jira_error ||
    (b.assignments?.state === "ready" && companyAssignments(b, now)?.ready === false) ||
    (b.kuma && (!b.sample || now > b.sample + 2 * b.kuma.interval + 5)));
}

// For tasks due together, explain the comparison that actually determines their order.
function rank(a: Item, b: Item) {
  const severity = b.severity - a.severity;
  if (severity) return {order: severity, reason: "嚴重度較高"};
  const retry = Number(b.prompt?.kind === "retry") - Number(a.prompt?.kind === "retry");
  if (retry) return {order: retry, reason: "同級優先重查"};
  const age = a.opened - b.opened;
  if (age) return {order: age, reason: "同順位較早開單"};
  return {order: a.id < b.id ? -1 : a.id > b.id ? 1 : 0, reason: "同順位依單號"};
}

export function priorityReason(first: Task, second?: Task) {
  return second ? rank(first, second).reason : "目前唯一可立即處理的案件";
}

export function taskOrder(a: Item, b: Item) {
  return Number(!!a.observation.since) - Number(!!b.observation.since) ||
    (a.prompt?.until ?? 0) - (b.prompt?.until ?? 0) || rank(a, b).order;
}

export type Unread = Item & {update: NonNullable<Item["update"]>};
type Group = {key: string; items: Unread[]; newest: number};
export type UnreadVersion = {id: string; owner: string; seq: number};
export type BriefVisit = UnreadVersion & {dueOnly: boolean; limit: number; refreshed?: boolean};

// Match the host's single-case acknowledgement. A new version of another
// member of the same incident does not invalidate the selected ticket.
export function selectedUnread(groups: Group[], id: string, shown?: UnreadVersion) {
  for (const {key, items} of groups) {
    const item = items.find(c => c.id === id);
    if (!item) continue;
    const seq = item.update.seq;
    const changed = shown?.id !== id || shown.owner !== key || shown.seq !== seq;
    return {item, version:{id, owner:key, seq}, changed};
  }
}

// A refresh is an offer. Only an explicit click replaces the version being read.
export function unreadAtVisit(groups: Group[], visit: BriefVisit) {
  const current = selectedUnread(groups, visit.id, visit);
  if (!current) return;
  const refresh = current.changed ? {...visit, ...current.version, refreshed:true} : undefined;
  return {item:current.item, refresh};
}

export function active(c: Item): c is Task {
  return !c.closed && !!c.prompt && !c.prompt.until && !c.observation.since;
}

export function unreadCase(c: Item): c is Unread {
  return !!c.update && !!visibleCase(c);
}

function priority(a: Unread, b: Unread) {
  if (active(a) && active(b)) return taskOrder(a, b);
  return Number(active(b)) - Number(active(a)) || b.update.seq - a.update.seq;
}

// A due reminder includes its incident, even if another member is the first action.
// An empty filtered list must not silently advance to an unrelated incident.
export function matchingGroups(groups: Group[], dueOnly: boolean) {
  return dueOnly ? groups.filter(g => g.items.some(c => c.update.reminder_due_at)) : groups;
}

export function firstAction(groups: Group[]) {
  const group = groups[0];
  if (!group) return;
  const [item, sibling] = group.items;
  if (!active(item)) return;
  // Both levels are sorted. The runner-up may belong to the very same incident.
  const other = groups[1]?.items[0];
  const second = !sibling || (other && priority(other, sibling) < 0) ? other : sibling;
  const reason = second && active(second) ? rank(item, second).reason : "唯一待處理的未讀案件";
  return {item, owner: group.key, reason};
}

export function unreadGroups(b: Board) {
  const rows = Object.values(b.cases).filter(unreadCase);
  const groups = new Map<string, Group>();
  let newest = 0;
  for (const c of rows) {
    const owner = b.unified && c.signal?.owner;
    const key = owner && visibleCase(b.cases[owner]) ? owner : c.id;
    const group = groups.get(key) ?? {key, items: [] as Unread[], newest: 0};
    group.items.push(c);
    group.newest = Math.max(group.newest, c.update.seq);
    newest = Math.max(newest, group.newest);
    groups.set(key, group);
  }
  const sorted = Array.from(groups.values());
  for (const group of sorted) group.items.sort(priority);
  sorted.sort((a, b) => active(a.items[0]) || active(b.items[0])
    ? priority(a.items[0], b.items[0]) : b.newest - a.newest);
  return {rows, groups: sorted, newest, first: firstAction(sorted)};
}

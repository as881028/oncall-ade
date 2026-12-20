import type { Board, Item, Turn } from "./main";

type Message = Board["agent"]["messages"][number];

export type LaterUpdate =
  | {id: string; at: number; kind: "updated" | "unlisted" | "closed" | "recovery"}
  | {id: string; at: number; kind: "proof"; line: string};

// Only evidence-bearing answers can be compared. A recalled topic, an ID in
// the answer text or a shared service name cannot establish evidence scope.
export function checkedTopics(b: Board, m: Message): string[] {
  if (!m.question || m.sop || m.page || m.through !== undefined || m.daily_start !== undefined ||
      !m.time || !m.evidence.some(line => line.trim()) ||
      m.topics.some(id => !visibleCase(b.cases[id]))) return [];
  const named = m.question.normalize("NFKC").toUpperCase().split(/[^A-Z0-9_-]+/);
  return m.topics.filter(id => {
    if (!b.unified && !b.kuma) return named.includes(id.toUpperCase());
    return m.evidence.some(line => matchesSource(b, b.cases[id], line));
  });
}

// A standalone Kuma alert has no signal. Its evidence still carries the
// same exact source and incident key as a shared workspace.
export function matchesSource(b: Board, c: Item, line: string) {
  const origin = b.unified || (b.model.company && !c.alert && c.signal?.origin === "Jira")
    ? c.signal?.origin : b.kuma && c.alert && c.kuma_id > 0 ? "Uptime Kuma" : undefined;
  if (!origin) return false;
  const key = origin + " " + c.id + " · ";
  return line.startsWith(key) && !!line.slice(key.length).trim();
}

export function retainedTopics(b: Board, m: Message) {
  if (m.number <= b.model.reset_at || m.retry || !m.question.trim() || !m.text.trim() ||
      m.sent?.cases?.some(id => !visibleCase(b.cases[id]))) return [];
  return checkedTopics(b, m);
}

export function visibleCase(c?: Item) {
  return c && (c.alert || c.assignee === "demo");
}

type RecordLine = {
  id: string;
  time: number;
  order?: number;
  turn?: Turn;
  item?: Item;
  checked?: string[];
};

function later(c: Item, row: RecordLine, newest: RecordLine): LaterUpdate | undefined {
  const {id, updated: at} = c;
  // A live monitor's sample time advances on normal polls. Only a recorded
  // closure proves a recovery. A chat posted after it can share its timestamp.
  if (c.closed) {
    const closedLater = at > row.time || (at === row.time && (
      (c.alert && !!row.turn) ||
      (row.order !== undefined && row.order < c.closed_after_message * 2 + 1)
    ));
    if (closedLater) return {id, at, kind: c.alert ? "recovery" : "closed"};
    return;
  }
  const edited = !c.alert && at > row.time;
  if (c.unlisted) return edited ? {id, at, kind: "unlisted"} : undefined;
  // A newer revision can reach the poller after a check even though Jira
  // timestamps the edit before that local check.
  if (!c.alert && (c.changed || c.assignment_comment || at > newest.time)) return {id, at, kind: "updated"};
  // For old data the relative order of a turn and a chat message in the
  // same second is unknown. Within one case, turn array order is stable.
  if (row !== newest && (newest.time > row.time ||
      (newest.time === row.time && ((row.turn && newest.turn) ||
        (row.order !== undefined && newest.order !== undefined && newest.order > row.order))))) {
    return {id, at: newest.time, kind: "proof", line: newest.id};
  }
  if (edited) return {id, at, kind: "updated"};
}

// Input is the chronological conversation before the display limit. Track
// the last proven check per case independently of read/unread notifications.
export function caseTimeline(b: Board, rows: RecordLine[]) {
  const updates = new Map<string, LaterUpdate[]>();
  const latest = new Map<string, Extract<LaterUpdate, {kind:"proof"}>>();
  const checks = new Map<string, RecordLine[]>();
  for (const row of rows) {
    const ids = row.turn && row.item && row.time && !row.turn.sop && row.turn.evidence.some(s => s.trim())
      ? [row.item.id] : row.checked;
    for (const id of ids ?? []) {
      if (!visibleCase(b.cases[id])) continue;
      const history = checks.get(id) ?? [];
      history.push(row);
      checks.set(id, history);
    }
  }
  for (const [id, history] of checks) {
    const newest = history[history.length - 1];
    latest.set(id, {id, at:newest.time, kind:"proof", line:newest.id});
    if (!b.model.enabled) continue;
    for (const row of history) {
      const change = later(b.cases[id], row, newest);
      if (!change) continue;
      const list = updates.get(row.id) ?? [];
      list.push(change);
      updates.set(row.id, list);
    }
  }
  return {updates, latest};
}

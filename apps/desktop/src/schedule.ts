import type { Board } from "./main";
import { visibleCase } from "./laterUpdates.ts";

export type ScheduleRow = {
  id: string;
  kind: "reminder" | "follow_up" | "compare" | "end";
  role: "human" | "assistant";
  at: number;
};

// Read the live board only. Receipts and past expiry reports cannot create schedules.
export function scheduleRows(b: Board, now: number): ScheduleRow[] {
  if (!b.model.enabled) return [];
  const rows: ScheduleRow[] = [];
  for (const c of Object.values(b.cases)) {
    if (!visibleCase(c) || c.closed) continue;
    const {id, prompt} = c;
    const reply = c.contact?.next;
    if (reply != null) {
      // Zero is an actionable follow-up. Null means the wait ended.
      if (!c.alert && !c.unlisted && prompt?.kind === "follow_up" && prompt.until === reply) {
        rows.push({id, kind: "follow_up", role: "human", at: reply});
      }
      continue;
    }
    if (prompt && prompt.kind !== "follow_up" && prompt.until > 0 && !c.observation.since) {
      rows.push({id, kind: "reminder", role: "human", at: prompt.until});
    }

    // A one-off reminder and a comparison may coexist. The host never compares
    // at the tracking deadline itself, even if the next slot falls exactly on it.
    const tracking = b.model.follows[id];
    if (!c.unlisted && tracking && tracking.interval > 0 && tracking.until > now) {
      const compare = tracking.next < tracking.until;
      rows.push({id, kind: compare ? "compare" : "end", role: "assistant",
        at: compare ? tracking.next : tracking.until});
    }
  }
  return rows.sort((a, b) => a.at - b.at ||
    Number(a.role === "assistant") - Number(b.role === "assistant") ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

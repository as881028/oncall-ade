import type { Board, Item } from "./main";
import { visibleCase } from "./laterUpdates.ts";
import { belongs, scopedTicketEvidence } from "./reviewFacts.ts";
import type { DailyAnswer } from "./dailyQuestions";

type Round = {session: string; index: number; time: number};
export type DayCase = {id: string; rounds: Round[]; recovered_at?: number};
export type Day = {entries: DayCase[]; answers: DailyAnswer[]; start: number; at: number};

function owner(c: Item) {
  return c.signal?.owner || c.id;
}

// Resolve the original positions only. New turns can share the timestamp,
// and a later investigation can have entirely different evidence.
export function dailyPage(b: Board, day: Day, page: number) {
  const inDay = (t: number) => t >= day.start && t <= day.at;
  const entries = day.entries.filter(({id}) => visibleCase(b.cases[id]) && b.cases[id].id === id);
  const pages = Math.max(1, Math.ceil(entries.length / 10));
  const index = Math.max(0, Math.min(page, pages - 1));
  const visible = Object.values(b.cases).filter(visibleCase);
  const rows = entries.slice(index * 10, index * 10 + 10).map(entry => {
    const c = b.cases[entry.id];
    const sameGroup = (peer: Item) => b.unified && owner(peer) === owner(c);
    const members = b.unified ? visible.filter(sameGroup) : [c];
    const recovered = c.alert && c.closed && c.updated > 0 && c.opened <= c.updated &&
      c.updated === entry.recovered_at && inDay(c.updated);
    const related = recovered ? visible.filter(peer => !peer.alert && !peer.closed &&
      (peer.related === c.id || sameGroup(peer))) : [];
    const rounds = entry.rounds.map(ref => {
      const turn = c.sessions[ref.session]?.turns?.[ref.index];
      if (!turn || turn.sop || turn.time !== ref.time || !inDay(ref.time))
        return {...ref, evidence: [], note: "原始查證紀錄無法核對"};
      const source = turn.evidence.filter(line => line.trim());
      const evidence = (b.unified || c.signal) && !scopedTicketEvidence(b, c, turn)
        ? source.filter(line => members.some(peer => belongs(line, peer))) : source;
      const note = !source.length ? "這輪沒有留存依據"
        : evidence.length < source.length ? "部分來源已無法核對，僅列可見依據" : "";
      return {...ref, evidence, note};
    });
    return {c, rounds, related, recovered};
  });
  return {rows, pages, index, count: entries.length};
}

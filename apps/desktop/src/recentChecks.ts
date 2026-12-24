import type { Board, Item, Turn } from "./main";
import {investigationState} from "./ticketInvestigation.ts";
import { matchesSource, retainedTopics, visibleCase } from "./laterUpdates.ts";

export type RecentCheck = Pick<Turn, "question" | "answer" | "evidence" | "advice" | "time"> & {
  key: string;
  kind: "standard" | "personal" | "chat";
  topics: string[];
  order?: number;
};

// A conclusion can mention any of its sources. Don't preview a mixed
// conclusion if even one source has disappeared or changed scope.
function scope(b: Board, c: Item, evidence: string[], allowed: Item[], scoped: boolean) {
  const companyTicket = b.model.company && !c.alert && c.signal?.origin === "Jira";
  if (!b.unified && !b.kuma && !companyTicket) return [c.id];
  const ids = new Set<string>();
  for (const line of evidence) {
    // The tool reading can accompany a single identified Ticket, but only
    // the Jira reading below can establish the preview's owning Ticket.
    if (companyTicket && scoped && /^MCP [a-zA-Z0-9._-]+ · \S/.test(line)) continue;
    const source = allowed.find(peer => matchesSource(b, peer, line));
    if (!source) return [];
    ids.add(source.id);
  }
  return [...ids];
}

export function recentChecks(b: Board, id: string): RecentCheck[] {
  const c = b.cases[id];
  if (!b.model.enabled || !visibleCase(c) || c.id !== id) return [];
  const group = b.unified ? Object.values(b.cases).filter(peer =>
    visibleCase(peer) && (peer.signal?.owner || peer.id) === (c.signal?.owner || id)) : [c];
  const checks: RecentCheck[] = [];
  const linked = new Set<number>();
  for (const kind of ["standard", "personal"] as const) {
    const turns = c.sessions[kind]?.turns ?? [];
    for (let index = turns.length - 1; index >= 0; index--) {
      const turn = turns[index];
      if (!turn.time || turn.sop || !turn.answer.trim()) continue;
      const evidence = turn.evidence.filter(line => line.trim());
      if (!evidence.length) continue;
      const topics = scope(b, c, evidence, group, !!turn.chat_message);
      if (!topics.includes(id)) continue;
      if (kind === "standard" && turn.chat_message) linked.add(turn.chat_message);
      checks.push({
        key: [kind, index, turn.time].join("-"), kind, topics, evidence,
        order: turn.after_message === undefined ? undefined : turn.after_message * 2 + 1,
        time: turn.time, question: turn.question, answer: turn.answer, advice: turn.advice,
      });
    }
  }
  for (const m of b.agent.messages) {
    if (linked.has(m.number) || !m.topics.includes(id)) continue;
    const topics = retainedTopics(b, m);
    if (!topics.includes(id)) continue;
    const evidence = m.evidence.filter(line => line.trim());
    const scoped = m.sent?.cases?.length === 1 && m.sent.cases[0] === id && m.topics.length === 1;
    if (!scope(b, c, evidence, topics.map(key => b.cases[key]), scoped).includes(id)) continue;
    checks.push({
      key: "chat-" + m.number, kind: "chat", topics, evidence, order: m.number * 2,
      time: m.time, question: m.question, answer: m.text, advice: m.advice,
    });
  }
  // Stable sort preserves reverse turn order within one session. Unknown
  // same-second order across sessions is flagged by the preview.
  return checks.sort((a, z) => z.time - a.time || (z.order ?? 0) - (a.order ?? 0));
}

export function checkWarnings(b: Board, id: string, check: RecentCheck, gap: boolean) {
  const notices: string[] = [];
  if (gap) notices.push("來源待確認");
  for (const key of check.topics) {
    const c = b.cases[key];
    if (!visibleCase(c)) continue;
    const prefix = key === id ? "" : key + " ";
    if (c.closed) {
      const later = c.updated > check.time || (c.updated === check.time && check.order !== undefined &&
        c.closed_after_message * 2 + 1 > check.order);
      if (key === id || later) notices.push(prefix + (c.alert ? "告警已解除" : "工單已結束"));
    } else if (c.unlisted) notices.push(prefix + "清單未列出，待核對");
    else if (!c.alert && (c.changed || c.assignment_comment || c.updated > check.time))
      notices.push(prefix + "工單已更新");
  }
  const c = b.cases[id];
  if (!c.closed && !c.unlisted) {
    const sessions = Object.values(c.sessions);
    if (c.source_check === "running" || sessions.some(s => s.state === "running")) notices.push("另有查證進行中");
    else if (c.source_check === "pending" || c.source_check === "retry") notices.push("待補查");
    else if (c.source_check === "tracked") notices.push("等待定時查證");
    else if (sessions.some(s => s.started >= check.time && ["blocked", "interrupted", "cancelled"].includes(investigationState(s))))
      notices.push("另有查證未完成");
    else if (sessions.some(s => s.started >= check.time && investigationState(s) === "received"))
      notices.push("另有回覆待核對證據");
  }
  return notices;
}

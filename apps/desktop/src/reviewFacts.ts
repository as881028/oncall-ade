import type { Board, Item, Turn } from "./main";

export function lastInvestigation(turns: Turn[]) {
  for (let i = turns.length - 1; i >= 0; i--) {
    if (!turns[i].sop) return turns[i];
  }
}

type RecordWithProof = Pick<Turn, "time" | "evidence" | "advice">;
export type ReviewHistory = {
  scope: "ticket" | "linked" | "alert";
  id: string;
  time: number;
  evidence: string[];
  gap?: string;
};

function investigation(c: Item) {
  const s = c.sessions.standard;
  return s?.state === "done" ? lastInvestigation(s.turns) : undefined;
}

// Match only the source keys emitted by unified::evidence. Text in the
// payload (including ticket numbers) cannot establish a relationship.
export function belongs(line: string, c: Item) {
  return !!c.signal?.origin && line.startsWith(c.signal.origin + " " + c.id + " · ");
}

// A host-linked company Ticket can carry exact tool quotes alongside its
// Jira reading. A quote alone can never identify the Ticket it came from.
export function scopedTicketEvidence(b: Board, c: Item, turn: Turn) {
  return !!b.model?.company && !!turn.chat_message && !c.alert && c.signal?.origin === "Jira" &&
    c.signal.owner === c.id && turn.evidence.some(line => belongs(line, c)) &&
    turn.evidence.every(line => belongs(line, c) || /^MCP [a-zA-Z0-9._-]+ · \S/.test(line));
}

function proof(record: RecordWithProof, c: Item, scope: ReviewHistory["scope"], rows: string[]): ReviewHistory | undefined {
  if (!rows.length || !record.time) return;
  // A worker's gap applies to its entire scope. Don't attribute it to a
  // partial selection or display it after another case loses visibility.
  const whole = rows.length === record.evidence.length;
  return {
    scope, id: c.id, time: record.time,
    evidence: whole ? record.evidence : rows,
    gap: whole ? record.advice?.gap.trim() || undefined : undefined,
  };
}

export function linkedAlerts(b: Board, c: Item) {
  if (!b.unified || !c.signal?.owner) return [];
  return Object.values(b.cases).filter(a => a.alert && !a.unlisted &&
    a.signal?.owner === c.signal?.owner).sort((a, z) => z.updated - a.updated || z.id.localeCompare(a.id));
}

export function reviewHistory(b: Board, c: Item, alerts = linkedAlerts(b, c)): ReviewHistory | undefined {
  if (c.alert || c.closed || c.unlisted || c.changed || c.assignee !== "demo") return;
  const own = investigation(c);
  const ticketProof = (r: RecordWithProof, allowed: Item[]) => {
    if (r.time < c.updated || !r.evidence.length) return;
    if (!b.unified || (r === own && scopedTicketEvidence(b, c, own))) return proof(r, c, "ticket", r.evidence);
    const direct = r.evidence.filter(line => belongs(line, c));
    if (!direct.length) return;
    const rows = r.evidence.filter(line => belongs(line, c) || allowed.some(a => belongs(line, a)));
    return proof(r, c, rows.length > direct.length ? "linked" : "ticket", rows);
  };
  // The latest standard investigation wins same-second ties. An empty
  // non-SOP result must not silently revive an older ticket investigation.
  let latest = own && ticketProof(own, alerts);
  let fallback: ReviewHistory | undefined;
  for (const alert of alerts) {
    const turn = investigation(alert);
    if (!turn) continue;
    const linked = ticketProof(turn, alerts);
    if (linked && linked.time > (latest?.time ?? own?.time ?? 0)) latest = linked;
    if (turn.time > (fallback?.time ?? 0)) {
      const rows = turn.evidence.filter(line => belongs(line, alert));
      fallback = proof(turn, alert, "alert", rows) ?? fallback;
    }
  }
  // Chat topics are recall candidates. Require both explicit user scope
  // and matching evidence. Never guess a case from a worker's prose.
  for (let i = b.agent.messages.length - 1; i >= 0; i--) {
    const m = b.agent.messages[i];
    if (m.number <= b.model.reset_at || m.sop || m.page || !m.question ||
        m.time <= (latest?.time ?? own?.time ?? 0) || !m.topics.includes(c.id) ||
        !m.question.normalize("NFKC").toUpperCase().split(/[^A-Z0-9_-]+/).includes(c.id.toUpperCase())) continue;
    const peers = alerts.filter(a => m.topics.includes(a.id));
    if (m.topics.some(id => id !== c.id && !peers.some(a => a.id === id))) continue;
    const chat = ticketProof(m, peers);
    if (chat && chat.evidence.length === m.evidence.length) latest = chat;
  }
  return latest ?? fallback;
}

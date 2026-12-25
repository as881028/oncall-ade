import type {Board, Item} from "./main";
import {canResumeDetail, identity, type DetailOrigin} from "./questionReturn.ts";

// Only a human question with a single confirmed subject can establish
// conversational context. Background jobs and reading a detail never do.
export function conversationCase(b: Board, scope: string) {
  if (scope) return b.cases[scope];
  const last = [...b.agent.messages].reverse().find(m => m.number > b.model.reset_at && m.question && !m.sent?.automatic);
  const ids = b.model.question && !b.model.sent?.automatic ? b.model.sent?.cases
    : last?.sent?.cases ?? (last?.case_status ? last.topics : undefined);
  if (ids?.length === 1) return b.cases[ids[0]];
}

export type Interruption = {
  original: DetailOrigin;
  incoming: DetailOrigin[];
  choosing: boolean;
  drafting: boolean;
};

export function arrivals(before: Board, b: Board) {
  return Object.values(b.cases).filter(c => !c.closed && canResumeDetail(c) &&
    !canResumeDetail(before.cases[c.id], c));
}

export function interrupt(old: Interruption | undefined, original: Item | undefined, news: Item[], drafting: boolean) {
  if (!original || original.closed || !canResumeDetail(original)) return;
  const current = old && canResumeDetail(original, old.original) ? old : undefined;
  // Freeze the choices once Enter is pressed. A later poll cannot relabel a button.
  if (current?.choosing) return current;
  const incoming = new Map(current?.incoming.map(c => [c.id, c]));
  for (const c of news) if (c.id !== original.id) incoming.set(c.id, identity(c));
  if (!incoming.size) return;
  return {original:identity(original), incoming:[...incoming.values()], choosing:false, drafting:current?.drafting ?? drafting};
}

// Match a single explicit reference. Unclear pronouns, multiple tickets
// and more than one new ticket all require a deliberate choice.
export function addressed(b: Board, pending: Interruption, text: string) {
  const words = text.normalize("NFKC").toUpperCase();
  const tokens = new Set(words.split(/[^A-Z0-9_-]+/));
  const ids = Object.keys(b.cases).filter(id => tokens.has(id.toUpperCase()));
  const {original, incoming} = pending;
  const named = ids.length ? [original, ...incoming].find(c => ids.length === 1 && c.id === ids[0])
    : /^(?:剛(?:剛|才)?(?:來|收到|進來)?的?)?(?:那|這)?(?:一?張)?新單(?:呢|怎麼處理|怎麼辦)?[?。!]*$/.test(words.trim()) &&
      incoming.length === 1 ? incoming[0] : undefined;
  return named && canResumeDetail(b.cases[named.id], named) ? named.id : undefined;
}

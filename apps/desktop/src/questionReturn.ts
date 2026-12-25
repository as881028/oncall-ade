import type {Board, Item} from "./main";
import {visibleCase} from "./laterUpdates.ts";

type Line = {id:string; original?:{id:string}};
export type QuestionPoint = {token:number; line:string};
export type QuestionHistory = {saved:number[]; opened:number[]};
export type QuestionEvent = {keep:number} | {opened:number};

export type DetailOrigin = Pick<Item,"id" | "opened" | "alert" | "closed" | "assignee">;

export function identity({id,opened,assignee,alert,closed}: DetailOrigin) {
  return {id,opened,assignee,alert,closed};
}

// The inbox normally falls back to the first match. A return trip must
// never follow that fallback, a new occurrence, or a reassigned ticket.
export function canResumeDetail(current?:Item, origin?:DetailOrigin) {
  return !!current && !!visibleCase(current) && !current.unlisted &&
    (!origin || (current.id === origin.id && current.opened === origin.opened && current.alert === origin.alert &&
      current.closed === origin.closed && current.assignee === origin.assignee));
}

// Only deliberate ticket navigation counts. A changing default selection in
// the inbox or a background source update is not a visit.
export function otherCase(b:Board, id:string) {
  const token = b.model.question_links?.active;
  const c = b.cases[id];
  if (b.model.enabled && token && b.model.question && !b.model.sent?.automatic && visibleCase(c) && c.id === id && !b.model.sent?.cases?.includes(id))
    return {keep:token};
}

// Called only on successful action responses. A local command may reach the
// host just after a reply. In that case follow the question at click time,
// never the next one which may already own the worker.
export function interruptedBy(b:Board, op:string, atClick?:number): QuestionEvent | undefined {
  const links = b.model.question_links;
  if (op === "read" || op === "agent_reset" || !links) return;
  if (atClick && atClick !== links.active) {
    if (["local_command","daily","list_page"].includes(op) && links.replies.some(([id]) => id === atClick))
      return {keep:atClick};
    return;
  }
  if (links.interrupted && links.interrupted === links.active) return {keep:links.active};
}

// Retain only identities still present on this host. Remembering an opened
// result prevents a second, late response from enrolling it again.
export function updateQuestions(b:Board, previous?:QuestionHistory, event?:QuestionEvent): QuestionHistory {
  const links = b.model.enabled && b.model.question_links;
  if (!links) return {saved:[],opened:[]};
  const live = new Set(links.replies.filter(([,n]) => n > b.model.reset_at).map(([id]) => id));
  if (links.active && b.model.question) live.add(links.active);
  const saved = new Set(previous?.saved.filter(id => live.has(id)));
  const opened = new Set(previous?.opened.filter(id => live.has(id)));
  if (event && "opened" in event && live.has(event.opened)) {
    saved.delete(event.opened);
    opened.add(event.opened);
  }
  if (event && "keep" in event && live.has(event.keep) && !opened.has(event.keep)) saved.add(event.keep);
  return {saved:[...saved], opened:[...opened]};
}

function valid(n?:number): n is number {
  return n !== undefined && Number.isSafeInteger(n) && n > 0;
}

function findReply(b:Board, lines:Line[], token:number):QuestionPoint | undefined {
  const links = b.model.question_links;
  if (!b.model.enabled || !links || !valid(token) || token === links.active || links.queued.includes(token)) return;
  const matches = links.replies.filter(([id]) => id === token);
  if (matches.length !== 1) return;
  const number = matches[0][1];
  if (!valid(number) || number <= b.model.reset_at) return;
  const line = "agent-" + number;
  if (lines.some(row => row.id === line && row.original?.id === line + "-q")) return {token,line};
}

// Resolve host identities against the already filtered conversation, including
// lines outside the current viewport. No text or timestamp matching.
export function questionTargets(b: Board, lines: Line[], selected?: number) {
  const links = b.model.question_links;
  const pending:QuestionPoint[] = [];
  if (!b.model.enabled || !links) return {pending, reply:undefined};
  if (b.model.question && valid(links.active) && lines.some(row => row.id === "waiting")) {
    if (!b.model.sent?.automatic) pending.push({token:links.active, line:"waiting"});
    if (links.queued.length === b.model.queued.length) {
      for (const [i,token] of links.queued.entries()) {
        const line = "queued-" + i;
        if (valid(token) && lines.some(row => row.id === line)) pending.push({token,line});
      }
    }
  }
  return {pending, reply:selected === undefined ? undefined : findReply(b,lines,selected)};
}

// One button for all available results. An explicitly chosen question takes
// precedence, then return to interrupted work in the order it was set aside.
export function availableReplies(b:Board, lines:Line[], saved:number[], selected?:QuestionPoint) {
  const results = selected ? [selected] : [];
  for (const id of saved) {
    if (id === selected?.token) continue;
    const reply = findReply(b,lines,id);
    if (reply) results.push(reply);
  }
  return results;
}

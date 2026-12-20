import type {Board} from "./main";

type Line = {id:string; original?:{id:string}};
export type QuestionPoint = {token:number; line:string};

// Resolve host identities against the already filtered conversation, including
// lines outside the current viewport. No text or timestamp matching.
export function questionTargets(b: Board, lines: Line[], selected?: number) {
  const links = b.model.question_links;
  const pending:QuestionPoint[] = [];
  if (!b.model.enabled || !links) return {pending, reply:undefined};
  const valid = (n?:number): n is number => n !== undefined && Number.isSafeInteger(n) && n > 0;
  if (b.model.question && valid(links.active) && lines.some(row => row.id === "waiting")) {
    pending.push({token:links.active, line:"waiting"});
    if (links.queued.length === b.model.queued.length) {
      for (const [i,token] of links.queued.entries()) {
        const line = "queued-" + i;
        if (valid(token) && lines.some(row => row.id === line)) pending.push({token,line});
      }
    }
  }
  const noReply = {pending, reply:undefined};
  if (!valid(selected) || pending.some(p => p.token === selected)) return noReply;
  const match = links.replies.filter(([token]) => token === selected);
  if (match.length !== 1) return noReply;
  const number = match[0][1];
  if (!valid(number) || number <= b.model.reset_at) return noReply;
  const line = "agent-" + number;
  if (!lines.some(row => row.id === line && row.original?.id === line + "-q")) return noReply;
  return {pending, reply:{token:selected, line}};
}

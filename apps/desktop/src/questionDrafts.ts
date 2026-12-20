import type {Board} from "./main";
import type {ChatDraft} from "./workOverview";
import {canResumeDetail, type DetailOrigin} from "./questionReturn.ts";

// These editors have different send paths. An empty id belongs to general
// chat only. Keep the occurrence identity, never a copy of the whole Ticket.
type Round = "chat" | "standard" | "personal";
type Draft = ChatDraft & {origin?:DetailOrigin};
export type QuestionDrafts = Record<Round, Map<string,Draft>>;
export type DraftEdit = {round:Round; id:string} & ({value:ChatDraft} | {submitted:ChatDraft});

function identity({id,opened,assignee,alert,closed}: DetailOrigin) {
  return {id,opened,assignee,alert,closed};
}

function current(b: Board, id: string, origin?: DetailOrigin) {
  const c = b.cases[id];
  return origin?.id === id && canResumeDetail(c,origin) && !c.closed;
}

// Reconcile on every host response, including a withdrawal immediately
// followed by a reassignment before React paints the next frame.
export function currentDrafts(b: Board, previous?: QuestionDrafts): QuestionDrafts {
  if (!previous) return {chat:new Map(), standard:new Map(), personal:new Map()};
  let next = previous;
  for (const round of ["chat","standard","personal"] as const) {
    const rows = previous[round];
    for (const [id,draft] of rows) {
      if (!id || current(b,id,draft.origin)) continue;
      if (next[round] === rows) next = {...next,[round]:new Map(rows)};
      next[round].delete(id);
    }
  }
  return next;
}

export function editDraft(old: QuestionDrafts, b: Board, origin: DetailOrigin | undefined, edit: DraftEdit) {
  const {id,round} = edit;
  if (id ? !current(b,id,origin) : round !== "chat") return old;
  // An acknowledgement may arrive after the editor was reopened or retyped.
  if ("submitted" in edit && old[round].get(id) !== edit.submitted) return old;
  const rows = new Map(old[round]);
  if ("value" in edit && edit.value.text) {
    rows.set(id,{...edit.value,origin:origin && identity(origin)});
  } else rows.delete(id);
  return {...old,[round]:rows};
}

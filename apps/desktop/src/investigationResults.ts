import type {Board, Item} from "./main";
import {investigationState} from "./ticketInvestigation.ts";
import {currentDrafts, type QuestionDrafts} from "./questionDrafts.ts";
import {incident, investigations, type Investigation} from "./caseStatus.ts";
import {visibleCase} from "./laterUpdates.ts";
import {actionable, type taskPriority, workStage} from "./workOverview.ts";
import {active, priorityReason, sourceGap} from "./workPriority.ts";
import {interruptedBy, updateQuestions, type QuestionHistory} from "./questionReturn.ts";

// Only identities and the boundary before the next turn stay in this window.
// Do not keep copies of tickets, titles, drafts, answers or source readings.
type Seen = {
  id:string; opened:number; owner?:string; generation:number; started:number; turns:number;
  requested:boolean; shared:{id:string; opened:number}[];
};
export type ViewedInvestigations = {reset:number; through:number; seen:Seen[]};

export function initialView(b: Board): ViewedInvestigations {
  // A stored message from a different window isn't a new request.
  return {reset:b.model.reset_at, through:b.agent.messages.at(-1)?.number ?? 0, seen:[]};
}

function current(b: Board, seen: Seen) {
  const c = b.cases[seen.id];
  if (!visibleCase(c) || c.unlisted || c.id !== seen.id || c.opened !== seen.opened ||
      c.signal?.owner !== seen.owner) return;
  const s = c.sessions.standard;
  if (s?.generation === seen.generation && s.started === seen.started) return c;
}

function member(b: Board, root: Item, entry: Seen["shared"][number]) {
  const c = b.cases[entry.id];
  if (visibleCase(c) && !c.closed && !c.unlisted && c.opened === entry.opened &&
      c.id === entry.id && !c.sessions.standard && incident(b,c) === root) return c;
}

// Capture the pending rows of an explicitly requested list. A later background
// poll can remove a reference but can't enroll an unrelated investigation.
export function updateView(b: Board, previous: ViewedInvestigations, rows: Investigation[],
  visible: boolean, selected?: string, accepted?: [string, number]): ViewedInvestigations {
  if (!b.model.enabled) return previous.seen.length ? initialView(b) : previous;
  const view = previous.reset === b.model.reset_at ? previous : initialView(b);
  const request = visible && [...b.agent.messages].reverse().find(m =>
    m.investigations && m.number > view.through && m.number > view.reset);
  const seen = new Map<string, Seen>();
  for (const entry of view.seen) {
    const c = current(b,entry);
    if (!c) continue;
    const shared = entry.shared.filter(ref => member(b,c,ref));
    seen.set(entry.id, shared.length === entry.shared.length ? entry : {...entry, shared});
  }
  if (request || selected || accepted) {
    for (const row of rows) {
      const c = b.cases[row.id], s = c.sessions.standard;
      const requested = accepted?.[0] === row.id && accepted[1] === s.generation;
      if (!request && !requested && row.id !== selected && !row.shared.some(c => c.id === selected)) continue;
      if (!Number.isSafeInteger(s.generation) || s.generation <= 0 || !s.started || s.state !== "running") continue;
      seen.set(row.id, {id:row.id, opened:c.opened, owner:c.signal?.owner, generation:s.generation,
        requested:requested || !!seen.get(row.id)?.requested,
        started:s.started, turns:s.turns.length,
        shared:row.shared.map(({id}) => ({id, opened:b.cases[id].opened}))});
    }
  }
  if (!request && seen.size === view.seen.length && view.seen.every(entry => seen.get(entry.id) === entry))
    return view;
  return {...view, through:request ? request.number : view.through, seen:[...seen.values()]};
}

export type Workspace = {board:Board; view:ViewedInvestigations; running:Investigation[]; questions:QuestionHistory; drafts:QuestionDrafts};

// Consume a successful command response before a fast worker's next poll can
// replace it. React can batch both responses into a single visible frame.
export function receiveWorkspace(previous: Workspace | undefined, b: Board, op: string, atClick?:number): Workspace {
  const running = investigations(b);
  // An idle chat submission uses ask_analysis, even for a local recheck.
  const requested = ["standard", "investigate", "ask_shift", "agent", "ask_analysis", "local_command"].includes(op)
    ? b.model.requested : undefined;
  const view = op === "agent_reset" ? initialView(b)
    : updateView(b, previous?.view ?? initialView(b), running, false, undefined, requested);
  const questions = updateQuestions(b, op === "agent_reset" ? undefined : previous?.questions,
    interruptedBy(b,op,atClick));
  return {board:b, view, running, questions, drafts:currentDrafts(b,previous?.drafts)};
}

function outcome(c: Item, entry: Seen, gap: boolean) {
  const s = c.sessions.standard;
  switch (investigationState(s)) {
    case "cancelled": return "已取消";
    case "received": return "已收到回覆，證據待核對";
    case "blocked": return "查證受阻";
    case "interrupted": return "查證中斷";
    case "done": {
      const turn = s.turns[entry.turns];
      if (s.turns.length !== entry.turns + 1 || !turn || turn.time < entry.started ||
          turn.question !== s.question || turn.sop || !turn.evidence.some(line => line.trim()))
        return "尚無本輪查證依據";
      if (gap || c.changed || c.source_check) return "查證資料待核對";
      return "查證完成";
    }
  }
}

export type ResultRow = {id:string; title:string; alert:boolean; stage:string};
export type InvestigationResult = {
  id:string; generation:number; requested:boolean; outcome:string; rows:ResultRow[];
};

export function clearResults(view: ViewedInvestigations, results: InvestigationResult[]) {
  const remove = new Map(results.map(row => [row.id, row.generation]));
  return {...view, seen:view.seen.filter(row => remove.get(row.id) !== row.generation)};
}

export function investigationResults(b: Board, view: ViewedInvestigations, now: number) {
  const results: InvestigationResult[] = [];
  if (!b.model.enabled || view.reset !== b.model.reset_at) return results;
  const gap = sourceGap(b,now);
  const line = (c: Item): ResultRow => ({
    id:c.id, title:c.title, alert:c.alert,
    stage:gap && !c.closed ? "來源待確認" : workStage(b,c,now).label,
  });
  for (const entry of view.seen) {
    const c = current(b,entry);
    if (!c) continue;
    const label = outcome(c,entry,gap);
    if (!label) continue;
    const rows = [line(c)];
    for (const ref of entry.shared) {
      const linked = member(b,c,ref);
      if (linked) rows.push(line(linked));
    }
    results.push({id:c.id, generation:entry.generation, requested:entry.requested, outcome:label, rows});
  }
  return results.sort((a,b) => b.generation - a.generation);
}

type Round = {owner:string; generation:number};
export type ResultVisit = Round & {remaining?:ReadonlyMap<string,Round>};
export type ResultTasks = ReturnType<typeof resultTasks>;

// Intersect this render's validated result rows with the host's current tasks.
// A shared investigation can have several independent human decisions.
export function resultTasks(b: Board, results: InvestigationResult[], priority: ReturnType<typeof taskPriority>, now: number) {
  const members = new Map<string,Round>();
  for (const group of results) {
    const round = {owner:group.id, generation:group.generation};
    for (const row of group.rows) members.set(row.id, round);
  }
  const tasks = [];
  if (members.size && !priority.gap) {
    for (const item of priority.tasks) {
      if (!active(item)) break;
      const round = members.get(item.id);
      if (!round) continue;
      const label = actionable(b, item, now, priority.gap);
      if (label) tasks.push({item, label, round});
    }
  }
  const reason = tasks.length > 1 ? priorityReason(tasks[0].item, tasks[1].item) : undefined;
  return {members, tasks, reason, total:results.length, gap:priority.gap};
}

// Count investigations and the actions they produced separately. No
// recommendation during a source outage does not mean the work is done.
export function resultSummary({total, tasks, gap}: ResultTasks) {
  if (!total) return;
  const first = tasks[0];
  const work = gap ? "來源待確認" : first ? `可處理 ${tasks.length} 件` : "暫無待辦";
  const title = gap ? "查看來源狀態與本視窗的調查結果"
    : first ? `本批先看 ${first.item.id} · ${first.label}` : "查看本視窗的調查結果";
  return {total:`調查結果 ${total} 份`, work, title, state:gap ? "gap" : first ? "ready" : "idle"};
}

// Freeze identities only. Re-evaluate eligibility and priority on every poll.
// A visit consumes one stop, never a review, a draft or an unread update.
export function visitResult(queue: ResultTasks, id: string, previous?: ResultVisit) {
  const round = queue.members.get(id);
  if (!round) return;
  const remaining = previous?.remaining ? new Map(previous.remaining)
    : new Map(queue.tasks.map(({item,round}) => [item.id, round]));
  remaining.delete(id);
  return {...round, remaining};
}

export function nextResultTask(queue: ResultTasks, id: string, visit: ResultVisit) {
  const same = (a:Round|undefined, b:Round) => a?.owner === b.owner && a.generation === b.generation;
  if (!visit.remaining || !same(queue.members.get(id), visit)) return;
  return queue.tasks.find(({item,round}) => same(visit.remaining?.get(item.id), round));
}

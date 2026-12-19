import type {Board, Item} from "./main";
import {incident, investigations, type Investigation} from "./caseStatus.ts";
import {visibleCase} from "./laterUpdates.ts";
import {workStage} from "./workOverview.ts";
import {sourceGap} from "./workPriority.ts";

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

export type Workspace = {board:Board; view:ViewedInvestigations; running:Investigation[]};

// Consume a successful command response before a fast worker's next poll can
// replace it. React can batch both responses into a single visible frame.
export function receiveWorkspace(previous: Workspace | undefined, b: Board, op: string): Workspace {
  const running = investigations(b);
  const requested = op === "standard" || op === "agent" || op === "local_command"
    ? b.model.requested : undefined;
  const view = op === "agent_reset" ? initialView(b)
    : updateView(b, previous?.view ?? initialView(b), running, false, undefined, requested);
  return {board:b, view, running};
}

function outcome(c: Item, entry: Seen, gap: boolean) {
  const s = c.sessions.standard;
  switch (s.state) {
    case "cancelled": return "已取消";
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

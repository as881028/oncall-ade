import type {Board, Item} from "./main";
import {visibleCase} from "./laterUpdates.ts";
import {lastInvestigation} from "./reviewFacts.ts";
import {workStage} from "./workOverview.ts";
import {sourceGap} from "./workPriority.ts";

// Read a standard investigation only. Its completion says nothing about
// whether the alert cleared or who still needs to respond to a ticket.
function investigation(c: Item) {
  const s = c.sessions.standard;
  if (!s) return;
  switch (s.state) {
    case "running": return {label:"查證中"};
    case "cancelled": return {label:"查證已取消"};
    case "interrupted": return {label:"查證已中斷"};
    case "blocked": return {label:"查證受阻"};
    case "done": {
      const turn = lastInvestigation(s.turns);
      if (!turn?.evidence.some(line => line.trim())) return {label:"尚無查證依據"};
      return {label:c.changed || c.unlisted ? "上次查證，資料待核對" : "查證完成", at:turn.time};
    }
    default: return {label:"尚未完成查證"};
  }
}

// Only an explicit, still-visible root can establish common membership.
// An inaccessible root must not expose its ID or bridge two other cases.
function incident(b: Board, c: Item) {
  if (!b.unified || c.unlisted || !c.signal?.owner) return;
  const root = b.cases[c.signal.owner];
  if (visibleCase(root) && !root.unlisted && root.signal?.owner === root.id) return root;
}

export function sameIncident(b: Board, ids: string[]) {
  const first = b.cases[ids[0]];
  const root = visibleCase(first) && incident(b, first);
  return !!root && ids.every(id => visibleCase(b.cases[id]) && incident(b, b.cases[id]) === root);
}

export function caseStatus(b: Board, id: string, now: number) {
  const c = b.cases[id];
  if (!b.model.enabled || !visibleCase(c)) return;
  const gap = sourceGap(b, now);
  const root = incident(b, c);
  const linked = root && root.id !== id && (!c.closed || c.alert);
  const sharing = linked && !c.sessions.standard;
  const unavailable = !root && b.unified && !c.closed && !c.unlisted &&
    !!c.signal?.owner && c.signal.owner !== id;
  const line = (item: Item, role: string) => {
    const stage = workStage(b, item, now);
    const label = gap && item.alert && !item.closed ? "監控狀態待確認" : stage.label;
    return {id:item.id, title:item.title, role, label, progress:investigation(item)};
  };
  const main = line(c, c.alert ? "告警" : "工單");
  const related = [];
  if (linked) {
    related.push(line(root, sharing ? "共用調查" : root.alert ? "關聯告警" : "關聯工單"));
  }
  if (root && (c.alert || !c.closed)) {
    for (const peer of Object.values(b.cases)) {
      if (peer.id === id || peer === root || !visibleCase(peer) || incident(b, peer) !== root) continue;
      if (peer.alert && !c.alert) related.push(line(peer, "關聯告警"));
      if (!peer.alert && !peer.closed && c.alert) related.push(line(peer, "關聯工單"));
    }
  }
  return {main, related, gap, unavailable};
}

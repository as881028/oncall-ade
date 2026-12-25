import type { Progress } from "./OpenCodeProgress";

export type ReplyView = {
  caseId?: string;
  parts: string[] | null;
  generation: number | null;
  revision?: number | null;
  state: string;
  completion?: "complete" | "length" | "content_filter" | "unconfirmed" | null;
  source_failed?: boolean;
  verified_quotes?: {source_order:number; text:string}[];
  history_labels?: string[];
  progress?: Progress | null;
};
type Listener = (v: ReplyView) => void;
type Entry = {
  id: string;
  generation: number;
  listeners: Set<Listener>;
  pending: boolean;
  revision?: number;
  parts?: string[];
};

export function replyUpdates(invoke: Window["__TAURI__"]["core"]["invoke"]) {
  const entries = new Map<string, Entry>();
  const added = new Set<Entry>();
  let timer: number | undefined;

  async function refresh(items: Iterable<Entry>) {
    const batch = [...items].filter(e => !e.pending && e.listeners.size);
    if (!batch.length) return;
    for (const e of batch) e.pending = true;
    let answers: [string, ReplyView][] = [];
    try {
      if (batch.length === 1) {
        const {id, generation, revision:knownRevision} = batch[0];
        answers = [[id, await invoke<ReplyView>("opencode_final_text", {id, generation, knownRevision})]];
      } else {
        const queries = batch.map(e => [e.id, e.generation, e.revision]);
        answers = await invoke<[string, ReplyView][]>("opencode_final_texts", {queries});
      }
    } catch {
      // A failed read revokes displayed text until the next successful check.
    }
    batch.forEach((e, i) => {
      e.pending = false;
      if (!e.listeners.size) return;
      const pair = answers[i];
      const value = pair?.[0] === e.id ? pair[1] : undefined;
      const current = value?.generation === e.generation;
      // Only text is reusable, after this refresh confirmed the same revision.
      const reuse = current && e.revision != null && value.revision === e.revision;
      const parts = current ? (reuse ? e.parts : value.parts) : null;
      e.parts = parts ?? undefined;
      e.revision = parts ? value?.revision ?? undefined : undefined;
      const view = current
        ? {...value, caseId:e.id, parts:parts ?? null}
        : {caseId:e.id, generation:null, parts:null, state:value?.state ?? "read_unconfirmed"};
      for (const listener of e.listeners) listener(view);
    });
  }

  return (id: string, generation: number, listener: Listener) => {
    const key = JSON.stringify([id, generation]);
    let entry = entries.get(key);
    if (!entry) {
      entry = {id, generation, pending:false, listeners:new Set()};
      entries.set(key, entry);
    }
    if (entry.pending) {
      // A late response cannot authorize a reader that mounted after the request.
      const listeners = new Set(entry.listeners);
      entry.listeners.clear();
      entry = {...entry, listeners, pending:false};
      entries.set(key, entry);
    }
    entry.listeners.add(listener);
    // A newly opened detail never displays the previous reader's cached verdict.
    if (!added.size) queueMicrotask(() => { void refresh(added); added.clear(); });
    added.add(entry);
    timer ??= window.setInterval(() => void refresh(entries.values()), 400);
    return () => {
      const active = entries.get(key);
      if (!active?.listeners.delete(listener)) return;
      if (!active.listeners.size) {
        entries.delete(key);
        added.delete(active);
      }
      if (!entries.size) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
  };
}

import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Board, Item } from "./main";
import { visibleCase } from "./laterUpdates";
import { ticketOpenCode } from "./ticketInvestigation";
import { Evidence, InvestigationBrief } from "./Activity";
import { AdoptionDetails, LocalFinalReply } from "./OpenCodeFinalReply";
import "./openCode.css";

type Environment = {
  path: string; directory: string; version: string; agent: string; model: string; skills: string[]; mcp: string[];
  connected: boolean; warnings: string[];
};
type Turn = {
  question: string; conclusion: string; evidence: string[]; gaps: string[]; next: string;
  round: number; at: number; model: string; agent: string; tools: string[];
};
type Investigation = {
  revision: number; round: number; note: string; question: string; at: number;
  state: "running" | "done" | "received" | "cancelled" | "interrupted" | "failed" | "stale";
  reviewed: boolean; turns: Turn[]; has_final?: boolean;
};
type Snapshot = {
  environment: Environment | null; records: Record<string, Investigation>; error: string;
};
type Action = "start" | "follow" | "cancel" | "recover" | "review";
type Draft = {key: string; text: string; fresh: boolean};
const invoke = window.__TAURI__.core.invoke;

function draftKey(c?: Item) {
  if (!c || c.alert || !visibleCase(c) || c.closed || c.unlisted) return;
  return JSON.stringify([c.id, c.opened, c.updated, c.source_version, c.assignee]);
}

// Status reads never launch OpenCode. The host can also check the installation
// when accepting a question, independently of the settings panel.
export function useOpenCode(board?: Board) {
  const enabled = !!board?.model.enabled;
  const analysisStatus = board && ticketOpenCode(board) ? board.model.status : undefined;
  const assignmentsAt = board?.assignments?.at;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>());
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [failure, setFailure] = useState<{id: string; text: string}>();
  const lock = useRef(false);
  const epoch = useRef(0);
  const attempted = useRef(false);
  const records = snapshot?.records ?? {};
  const running = Object.values(records).some(r => r.state === "running");
  const hasRecords = Object.keys(records).length > 0;

  // A transfer from chat becomes an unsent ticket draft. It cannot follow a
  // ticket ID through a reassignment, replacement or content change.
  useEffect(() => {
    const lost = [...drafts].filter(([id, draft]) => draftKey(board?.cases[id]) !== draft.key);
    if (lost.length) setDrafts(old => {
      const next = new Map(old);
      for (const [id, draft] of lost) if (next.get(id) === draft) next.delete(id);
      return next;
    });
  }, [board, drafts]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true, reading = false;
    async function read() {
      if (lock.current || reading) return;
      const before = epoch.current;
      reading = true;
      try {
        const value = await invoke<Snapshot>("native_status");
        if (alive && before === epoch.current) {
          setSnapshot(value);
          setOffline(false);
        }
      } catch {
        if (alive && before === epoch.current) setOffline(true);
      } finally {
        reading = false;
      }
    }
    void read();
    // A reassignment can invalidate a completed investigation too.
    const timer = hasRecords || offline ? setInterval(read, running ? 650 : 3000) : undefined;
    return () => { alive = false; clearInterval(timer); };
  }, [enabled, running, hasRecords, offline, analysisStatus, assignmentsAt]);

  // Hold the lock only until the host acknowledges the action. Workers for
  // different tickets can run concurrently. A failed request is never replayed.
  const submit = useCallback(async (id: string, args: object) => {
    if (lock.current) return false;
    lock.current = true;
    epoch.current++;
    setBusy(id);
    setFailure(undefined);
    try {
      setSnapshot(await invoke<Snapshot>(id ? "native_action" : "native_check", args));
      setOffline(false);
      return true;
    } catch (error) {
      setFailure({id, text: String(error)});
      return false;
    } finally {
      lock.current = false;
      setBusy(undefined);
    }
  }, []);
  const check = useCallback((path: string | null = null) => {
    attempted.current = true;
    return submit("", {path});
  }, [submit]);
  const unchecked = !!snapshot && !snapshot.environment && !snapshot.error;
  const autoCheck = useCallback(() => {
    if (unchecked && !attempted.current && !running && !offline && busy === undefined) void check();
  }, [unchecked, running, offline, busy, check]);
  const environment = snapshot?.environment;
  const error = offline ? "暫時無法取得查案狀態，正在重新連線。" :
    failure?.id === "" ? failure.text : snapshot?.error;
  return {
    environment, records, running, autoCheck, check, error, failure, busy,
    checking: busy === "", ready: !!environment?.connected && !error && busy !== "",
    draft(c: Item) {
      const draft = drafts.get(c.id);
      return draft?.key === draftKey(c) ? draft : undefined;
    },
    edit(c: Item, text: string, fresh = false) {
      const key = draftKey(c);
      if (!key) return;
      setDrafts(old => {
        const next = new Map(old);
        if (text || fresh) next.set(c.id, {key, text, fresh});
        else if (next.get(c.id)?.key === key) next.delete(c.id);
        return next;
      });
    },
    action(id: string, op: Action, question = "") {
      return submit(id, {id, op, question, revision: records[id]?.revision ?? 0});
    },
  };
}
type Client = ReturnType<typeof useOpenCode>;

export function openCodeStatus(record?: Investigation) {
  if (!record) return "";
  return {
    running: "查證中", done: record.reviewed ? "已覆核" : "待覆核", received: "回覆已收到",
    cancelled: "已取消", interrupted: "待接續", failed: "查證失敗", stale: "結果已失效",
  }[record.state];
}

export function OpenCodeQueue({client, board, open}: {
  client: Client; board: Board; open: (id: string) => void;
}) {
  const rows = Object.values(board.cases).flatMap(c => {
    if (!draftKey(c)) return [];
    const r = client.records[c.id];
    const active = r?.state === "running" || r?.state === "interrupted" || (r?.state === "received" && r.has_final) ||
      (r?.state === "done" && !r.reviewed);
    const draft = !!client.draft(c)?.text;
    if (!active && !draft) return [];
    return <button key={c.id} type="button" data-native-resume={c.id} onClick={() => open(c.id)}>
      {c.id} · {active ? openCodeStatus(r) : "草稿"}
    </button>;
  });
  return rows.length ? <div className="ocQueue" role="group" aria-label="OpenCode 待處理 Ticket">
    {board.model.company || board.model.cloud_chat ? "過往 OpenCode 紀錄" : "OpenCode 手動查案"} {rows}
  </div> : null;
}

function EnvironmentPanel({client, settings = false}: {client: Client; settings?: boolean}) {
  const {environment: env, error, ready, checking, busy, running, check} = client;
  const [path, setPath] = useState("");
  const checkingDisabled = busy !== undefined || running;
  const state = checking ? "正在檢查…" : ready ? "OpenCode 已連線" :
    env || error ? "需完成設定" : "尚未檢查";
  return <div className="ocEnvironment" data-ready={ready}>
    <div className="ocRow">
      <span role="status">{state}</span>
      {env && <span>{env.agent || "Agent 待確認"} · {env.model || "模型待確認"}</span>}
      <button type="button" onClick={() => void check(env?.path || null)} disabled={checkingDisabled}>
        <RefreshCw size={13} aria-hidden="true"/>{env ? "重新檢查" : "檢查環境"}
      </button>
    </div>
    {error && <p className="warning" role="alert">{error}</p>}
    {env?.warnings.map((line, i) => <small key={i}>{line}</small>)}
    <details open={settings || (!!error && !ready) || undefined}>
      <summary>查看查案環境與指定路徑</summary>
      {env && <dl>
        <dt>OpenCode</dt><dd>{env.version} · {env.path}</dd>
        <dt>工作目錄</dt><dd>{env.directory || "待確認"}</dd>
        <dt>Skill</dt><dd>{env.skills.join("、") || "待確認"}</dd>
        <dt>MCP</dt><dd>{env.mcp.join("、") || "待確認"}</dd>
      </dl>}
      <small>檢查只核對環境，不送出查案問題。若缺少預期的 Skill 或 MCP，可用 ADE_OPENCODE_DIR 指定日常工作目錄後重啟 ADE。</small>
      <form onSubmit={e => { e.preventDefault(); void check(path.trim() || null); }}>
        <input aria-label="OpenCode 執行檔絕對路徑" placeholder="既有執行檔的絕對路徑，留空自動偵測"
          autoComplete="off" spellCheck={false} value={path} disabled={checkingDisabled}
          onChange={e => setPath(e.target.value)}/>
        <button disabled={checkingDisabled}>{path.trim() ? "檢查指定路徑" : "自動偵測"}</button>
      </form>
      {running && <small>請等查案結束後再檢查環境。</small>}
    </details>
  </div>;
}

export function OpenCodeSettings({client, board}: {client: Client; board: Board}) {
  const ticketAI = ticketOpenCode(board);
  return <section aria-labelledby="openCodeTitle">
    <h2 id="openCodeTitle">查案環境 · OpenCode</h2>
    <p>對話、Ticket 調查與追問、跨案分析、手冊和告警分析都使用日常的 OpenCode。由 OpenCode 選擇模型，依需要使用既有 Skill 與 MCP。</p>
    {board.model.company && <small>處理公司資料前，請確認 OpenCode 使用公司帳號、內部允許的模型與唯讀工具。</small>}
    {board.model.company && <small className="ratingNotice">第一代回答的評價與理由由公司 Skill 提供。ADE 不會另外評分或寫回，記錄狀態請以第一代系統為準。</small>}
    {ticketAI?.paused && <p className="warning">{ticketAI.paused}</p>}
    <EnvironmentPanel client={client} settings={board.config.advanced_ui}/>
  </section>;
}

function Result({turn, status, hasFinal = false}: {turn: Turn; status?: string; hasFinal?: boolean}) {
  return <article data-round={turn.round}>
    <small>{status && <b role="status">{status} · </b>}第 {turn.round} 輪 · {new Date(turn.at * 1000).toLocaleString("zh-TW")} · {turn.agent} · {turn.model}</small>
    <p>{turn.question}</p>
    <AdoptionDetails separate={hasFinal}>
      <InvestigationBrief conclusion={turn.evidence.length ? turn.conclusion : "AI 初判，引用待核對\n" + turn.conclusion}
        advice={{gap:turn.gaps.join("\n") || "未列出資訊缺口", next:turn.next}}/>
    </AdoptionDetails>
    <small data-tools="">OpenCode 工具紀錄　{turn.tools.join("、") || "未取得工具事件"}</small>
    {turn.evidence.length ? <Evidence rows={turn.evidence} raw expanded={!!status}/> : <p>未取得查證依據</p>}
  </article>;
}

export function OpenCodeCase({client, item, sourceReady, historyOnly}: {
  client: Client; item: Item; sourceReady: boolean; historyOnly: boolean;
}) {
  const {action, autoCheck, busy, ready, failure, records} = client;
  const {id} = item;
  const record = item.unlisted ? undefined : records[id];
  const {text: draft, fresh} = client.draft(item) ?? {text: "", fresh: false};
  const scroll = useRef<HTMLDivElement>(null);
  const running = record?.state === "running";
  const complete = record?.state === "done";
  const turns = record?.turns ?? [];
  // A received, unverified answer has no new durable turn. Its predecessor
  // may belong to the same round, but it is still a historical result.
  const latest = complete ? turns.at(-1) : undefined;
  const previous = latest ? turns.slice(0, -1) : turns;
  const limit = turns.filter(t => t.round === record?.round).length >= 6;
  const follow = complete && !limit && !fresh;
  const allowed = !item.closed && !item.unlisted && sourceReady;
  const investigating = item.sessions.standard?.agent_dispatch && item.sessions.standard.state === "running";
  const disabled = busy !== undefined || !ready || !allowed || !!investigating;
  const recoverable = record?.state === "interrupted";
  useEffect(() => { if (allowed && (!historyOnly || recoverable)) autoCheck(); },
    [allowed, historyOnly, recoverable, autoCheck]);
  useEffect(() => { scroll.current?.scrollTo(0, 0); }, [record?.revision]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (historyOnly || disabled || running || !draft.trim()) return;
    if (await action(id, follow ? "follow" : "start", draft.trim())) {
      client.edit(item, "");
    }
  }
  return <div className="investigation ocCase" data-native-case={id} data-state={record?.state ?? "idle"}>
    <div className="scroll" ref={scroll}>
      <section>
        {historyOnly && <p>這裡保留過往的手動查案紀錄。如需重查或追問，請回到「調查」分頁。</p>}
        {(!historyOnly || recoverable) && <EnvironmentPanel client={client}/>}
        {!allowed && <p className="warning">{item.closed ? "Ticket 已結束。" : "請等 Ticket 來源與指派狀態確認後再查案。"}</p>}
        {investigating && <p className="warning" role="status">主 Agent 已在調查這張 Ticket，可到「調查」分頁查看進度。</p>}
        {record && !complete && <>
          <div className="ocRow ocProgress">
            <b role="status">第 {record.round} 輪 · {openCodeStatus(record)}</b>
            {running && <button data-native="cancel" disabled={busy !== undefined}
              onClick={() => void action(id, "cancel")}>取消這次查案</button>}
            {record.state === "interrupted" && <button data-native="recover" disabled={disabled}
              onClick={() => void action(id, "recover")}>核對原任務</button>}
          </div>
          <p>{record.question}</p>
          <p role="status" className={record.state === "interrupted" ? "warning" : undefined}>{record.note}</p>
        </>}
        {allowed && record?.has_final && <LocalFinalReply
          key={JSON.stringify([draftKey(item), item.comment_epoch, record.revision])}
          id={id} revision={record.revision}/>}
        {latest && record && <>
          <Result turn={latest} status={openCodeStatus(record)} hasFinal={allowed && record.has_final}/>
          {complete && !!latest.evidence.length && !record.reviewed && <div className="ocRow">
            <button data-native="review" disabled={!allowed || busy !== undefined}
              onClick={() => void action(id, "review")}>確認已覆核</button>
            <small>只在工作區記錄，不會回寫工單。</small>
          </div>}
        </>}
        {!!previous.length && <details>
          <summary>先前查證紀錄（{previous.length}）</summary>
          {previous.slice().reverse().map((turn, index) =>
            <Result key={index} turn={turn}/>)}
        </details>}
      </section>
    </div>
    <div className="compose">
      {failure?.id === id && <p className="warning" role="alert">{failure.text}</p>}
      {!historyOnly && allowed && !running && <>
        <div className="ocRow">
          <small>{follow ? "沿用本輪對話" : complete && limit ? "本輪已達 6 次，請另開新輪" :
            record ? "建立新對話，保留先前紀錄" : "僅送至上述 OpenCode，請確認此環境已獲授權"}</small>
          {complete && !limit && <button type="button" data-native="toggle" onClick={() => client.edit(item, draft, !fresh)}>
            {fresh ? "改為追問" : "另開新輪"}
          </button>}
        </div>
        <form onSubmit={send}>
          <input aria-label={"OpenCode 提問 " + id} placeholder={"詢問 " + id + "，請勿貼入敏感資料"}
            maxLength={900} value={draft} onChange={e => client.edit(item, e.target.value, fresh)}
            disabled={busy === id} autoComplete="off"/>
          <button className="primary" data-native={follow ? "follow" : "start"} disabled={disabled || !draft.trim()}>
            {follow ? "送出追問" : record ? "開始新輪" : "開始查案"}
          </button>
        </form>
      </>}
    </div>
  </div>;
}

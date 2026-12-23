import type { Action, Board } from "./main";
import React, { useState, useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
type Question = {
  header?: string;
  question: string;
  multiple?: boolean;
  custom?: boolean;
  options: { label: string; description: string }[];
};
type Card = {
  key: string;
  case: string;
  path: string[];
  kind: string;
  once: boolean;
  data: { questions?: Question[]; permission?: string; patterns?: string[] };
};
type View = { live: boolean; cards: Card[]; error: string; receipt: string };
type Send = (key: string, action: string, answers?: string[][]) => void;
const call = window.__TAURI__.core.invoke;
// The host chooses live mode once at startup. Offline cards change only
// through a local decision, including the preview and desktop fixture.
const previewInbox = new EventTarget();
export async function previewQuestion() {
  const view = await call<View>("inbox", {decision: {key:"", action:"demo"}});
  previewInbox.dispatchEvent(new CustomEvent("change", {detail:view}));
}

export function useRequests(tickets:Board["model"]["questions"], act:Action) {
  const [view, set] = useState<View>(),
    [busy, lock] = useState(false),
    [error, warn] = useState(""),
    [expanded, toggle] = useState(false);
  const sending = useRef(false),
    epoch = useRef(0);
  useEffect(() => {
    function onPreview(event: Event) {
      epoch.current++;
      set((event as CustomEvent<View>).detail);
    }
    previewInbox.addEventListener("change", onPreview);
    return () => previewInbox.removeEventListener("change", onPreview);
  }, []);
  const disabled = view?.live === false;
  useEffect(() => {
    if (disabled) return;
    let alive = true,
      reading = false;
    async function poll() {
      if (reading || sending.current) return;
      reading = true;
      const id = epoch.current;
      try {
        const v = await call<View>("inbox");
        if (alive && id === epoch.current) set(v);
      } catch {
        if (alive && id === epoch.current) set(undefined);
      } finally {
        reading = false;
      }
    }
    void poll();
    const h = setInterval(poll, 1200);
    return () => {
      alive = false;
      clearInterval(h);
    };
  }, [disabled]);
  async function send(key: string, action: string, answers?: string[][]) {
    if (sending.current) return;
    sending.current = true;
    epoch.current++;
    lock(true);
    warn("");
    try {
      const v = await call<View>("inbox", {
        decision: { key, action, answers },
      });
      set(v);
    } catch (e) {
      warn(String(e));
    } finally {
      sending.current = false;
      lock(false);
    }
  }
  const current = Object.entries(tickets ?? {}).filter(([, item]) => !item.queued);
  async function answer(key:string, action:string, answers?:string[][]) {
    const item = current.find(([, v]) => v.key === key);
    if (!item || sending.current) return;
    sending.current = true;
    lock(true);
    try {
      await act("answer_question", item[0], JSON.stringify({key, action, answers}));
    } finally {
      sending.current = false;
      lock(false);
    }
  }
  const count = (view?.cards.length ?? 0) + current.length;
  const button = count ? (
    <button
      aria-expanded={expanded}
      className="waiting"
      onClick={() => toggle(!expanded)}
    >
      {count} 件待回覆{" "}
      {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </button>
  ) : null;
  const panel = (
    <>
      {!view ? (
        <small role="status">正在確認待回覆清單…</small>
      ) : (
        view.live && (
          <div className="ocStatus" role="status">
            {view.error || "OpenCode 1.3.0 · 真實請求，回覆會送回本機服務"}
          </div>
        )
      )}
      {error ? (
        <div className="ocStatus" role="alert">
          {error} <button onClick={() => warn("")}>關閉</button>
        </div>
      ) : (
        view?.receipt && (
          <div className="receipt" role="status">
            {view.receipt}
          </div>
        )
      )}
      {!!count && (
        <section
          className="questions"
          hidden={!expanded}
          aria-label="待回覆清單"
        >
          <div className="requestHead">
            <b>
              {current.length ? "OpenCode · 等待人工補充" : view?.live ? "OpenCode · 即時請求" : "本機提問 · 不會執行指令"}
            </b>
            <button onClick={() => toggle(false)}>稍後處理</button>
          </div>
          {current.map(([id, {key}]) => (
            <TicketQuestion key={key} id={id} requestKey={key} expanded={expanded} busy={busy} send={answer} />
          ))}
          {view?.cards.map((c) => (
            <Request key={c.key} c={c} busy={busy} send={send} />
          ))}
        </section>
      )}
    </>
  );
  return { button, panel, count };
}
function TicketQuestion({id, requestKey, expanded, busy, send}: {
  id: string; requestKey: string; expanded: boolean; busy: boolean; send: Send;
}) {
  const [card, show] = useState<Card | null>();
  useEffect(() => {
    if (!expanded || card) return;
    let active = true;
    call<Card | null>("ticket_question", {id, key:requestKey})
      .catch(() => null)
      .then(value => { if (active) show(value); });
    return () => { active = false; };
  }, [expanded, id, requestKey, card]);
  if (!card) return <small>{id} · {card === null ? "無法核對問題，請重新開啟待回覆" : "正在讀取問題…"}</small>;
  return <Request c={card} busy={busy} send={send} ticket />;
}
function Request({ c, busy, send, ticket }: { c: Card; busy: boolean; send: Send; ticket?:boolean }) {
  const [confirm, ask] = useState(false);
  const qs = c.data.questions ?? [];
  const [answers, set] = useState<string[][]>(() => qs.map(() => []));
  const [custom, write] = useState<string[]>(() => qs.map(() => ""));
  const selected = answers.map((a, i) =>
    Array.from(
      new Set([...a, ...(custom[i].trim() ? [custom[i].trim()] : [])]),
    ),
  );
  function update(i: number, a: string[], text: string) {
    set(answers.map((v, j) => (i === j ? a : v)));
    write(custom.map((v, j) => (i === j ? text : v)));
  }
  return (
    <article className="request" data-human-ticket={ticket ? c.case : undefined}>
      <small>
        {c.case}　·　
        {c.path.length === 1
          ? "主調查"
          : "子代理 第 " + (c.path.length - 1) + " 層"}
      </small>
      <div className="source">{ticket ? "補充內容會交給 OpenCode 接續原案。其他案件照常調查。" : c.path.join("　›　")}</div>
      {c.kind === "permission" ? (
        <>
          <b>
            <ShieldCheck size={15} /> 需要授權 · {c.data.permission}
          </b>
          {c.data.patterns?.map((p, i) => (
            <code key={i}>{p}</code>
          ))}
          {!c.once && <p>請在 OpenCode 檢視完整操作後決定是否允許。</p>}
        </>
      ) : (
        qs.map((q, i) => (
          <div key={i}>
            {ticket && q.header && <small style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{q.header}</small>}
            <b style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{q.question}</b> <small>{q.multiple ? "可複選" : "單選"}</small>
            <div className="options">
              {q.options.map((o) => {
                const on = answers[i].includes(o.label);
                return (
                  <button
                    key={o.label}
                    disabled={busy}
                    aria-pressed={on}
                    onClick={() =>
                      update(
                        i,
                        q.multiple
                          ? on
                            ? answers[i].filter((a) => a !== o.label)
                            : [...answers[i], o.label]
                          : [o.label],
                        q.multiple ? custom[i] : "",
                      )
                    }
                  >
                    {o.label}
                    <small>{o.description}</small>
                  </button>
                );
              })}
              {q.multiple && q.options.length > 1 && (
                <button
                  disabled={busy}
                  onClick={() =>
                    update(
                      i,
                      q.options.map((o) => o.label),
                      "",
                    )
                  }
                >
                  全選
                </button>
              )}
            </div>
            {q.custom !== false && (
              <input
                aria-label={"自訂回答 " + q.question}
                disabled={busy}
                maxLength={500}
                placeholder="或輸入自己的回答…"
                value={custom[i]}
                onChange={(e) =>
                  update(i, q.multiple ? answers[i] : [], e.target.value)
                }
              />
            )}
          </div>
        ))
      )}
      <div className="options">
        {qs.length > 0 ? (
          <button
            className="primary"
            disabled={busy || selected.some((a) => !a.length)}
            onClick={() => send(c.key, "answer", selected)}
          >
            {ticket ? "補充並接續原案" : "送出回答"}
          </button>
        ) : (
          c.once && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => (confirm ? send(c.key, "once") : ask(true))}
            >
              {confirm ? "確認允許本次讀取" : "允許一次"}
            </button>
          )
        )}
        <button disabled={busy} onClick={() => send(c.key, "reject")}>
          {ticket ? "取消本輪調查" : qs.length ? "略過此題組" : "拒絕授權"}
        </button>
      </div>
    </article>
  );
}

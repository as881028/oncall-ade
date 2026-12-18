import React, { useState, useRef, useLayoutEffect } from "react";
import {
  Sparkles,
  ArrowUp,
  ArrowDown,
  Paperclip,
  Check,
  Copy,
  Radio,
  Plus,
} from "lucide-react";
import type { Action, Board, Item, Turn } from "./main";
import "./chat.css";

function suggested(c: Item) {
  const action =
    c.id === "DEMO-101"
      ? "已收到付款逾時的回報，目前正核對請求紀錄。請提供發生時間與遮蔽後的請求編號，方便我們確認影響範圍。"
      : c.id === "DEMO-102"
        ? "收到查詢偶爾逾時的回報。請提供一次失敗查詢的發生時間與操作步驟，我們會比對同時段的服務紀錄。"
        : "收到付款後訂單仍在處理中的回報。目前還無法確認扣款結果，請先避免重複付款，並提供發生時間與遮蔽後的訂單編號，方便我們核對。";
  return action;
}
function Reply({
  c,
  draft,
  edit,
}: {
  c: Item;
  draft: string;
  edit: (s: string) => void;
}) {
  const [copied, set] = useState(false),
    [manual, fallback] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(draft);
      set(true);
      fallback(false);
    } catch {
      ref.current?.focus();
      ref.current?.select();
      set(false);
      fallback(true);
      if (ref.current) ref.current.title = "已選取，請手動複製";
    }
  }
  return (
    <div className="proposal">
      <div>
        <b>建議回覆</b>
        <small>可編輯 · 未送出</small>
        <button disabled={!draft.trim()} onClick={copy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "已複製" : "複製"}
        </button>
      </div>
      <textarea
        ref={ref}
        aria-label={"建議回覆 " + c.id}
        rows={3}
        value={draft}
        onChange={(e) => {
          edit(e.target.value);
          set(false);
        }}
      />
      {manual && <small>已選取文字，請使用系統複製快捷鍵。</small>}
    </div>
  );
}
type Line = {
  id: string;
  time: number;
  mine?: boolean;
  title: string;
  text: string;
  item?: Item;
  turn?: Turn;
  reply?: boolean;
  current?: boolean;
  runner?: boolean;
};
function lines(b: Board): Line[] {
  const rows: Line[] = [];
  for (const c of Object.values(b.cases)) {
    if (!c.alert && c.assignee !== "demo") continue;
    const s = c.sessions.standard;
    const title = c.alert
      ? (c.severity ? "監控告警 · " : "監控資料中斷 · ") + c.title
      : "已派給你 · " + c.title;
    const turns = s?.turns || [];
    turns.forEach((t, i) => {
      if (!["首次唯讀查證", "重新查證"].includes(t.question))
        rows.push({
          id: c.id + "-q" + i,
          time: t.time,
          mine: true,
          title: c.id,
          text: t.question,
        });
      const current = i === turns.length - 1 && !c.closed && s.state === "done";
      rows.push({
        id: c.id + "-a" + i,
        time: t.time,
        item: c,
        turn: t,
        title: i ? "追問結果 · " + c.title : title,
        text: t.answer,
        reply: current && !c.alert && !c.changed,
        current,
      });
    });
    if (!c.closed && (!s || s.state !== "done" || c.changed)) {
      const status = !s
        ? "自動調查尚未啟動，可手動查證。"
        : s.state === "running"
          ? s.partial ||
            "正在核對 " +
              (s.events.slice(-1)[0]?.split(" · ")[0] || "監控與案件紀錄") +
              "…"
          : c.changed
            ? "案件內容有更新，請重新查證。"
            : "本次調查未完成。請確認 AI 連線與權限，或手動重試。";
      if (
        s?.state === "running" &&
        !["首次唯讀查證", "重新查證"].includes(s.question)
      )
        rows.push({
          mine: true,
          id: c.id + "-q" + turns.length,
          time: s.started,
          title: c.id,
          text: s.question,
        });
      rows.push({
        id: c.id + "-pending",
        time: s?.started || c.opened,
        title: turns.length ? "重新查證 · " + c.title : title,
        item: c,
        text: status,
        current: true,
      });
    }
    if (c.closed && c.alert)
      rows.push({
        id: c.id + "-closed",
        title: "告警解除 · " + c.title,
        time: Math.max(c.updated, turns.slice(-1)[0]?.time || 0),
        text: "監控來源已不再回報這個事件。請再確認實際使用是否恢復。",
        item: c,
      });
  }
  const w = b.watch;
  for (const index of [w.triggered, w.recovered]) {
    if (index == null || !w.samples[index]) continue;
    const r = index === w.recovered;
    rows.push({
      id: "runner-" + w.samples[index].at,
      runner: true,
      time: w.samples[index].at,
      title: r ? "Runner Queue 已回落" : "Runner Queue 持續超標",
      text: r
        ? "連續兩筆已回到門檻內，最後一筆排隊 " +
          w.samples[index].queue +
          " 件。"
        : w.finding || "排隊已持續超過 " + w.threshold + " 件，尚無查證結果。",
    });
  }
  return rows.sort((a, b) => a.time - b.time);
}
function time(t: number) {
  return new Date(t * 1000).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
export function AgentChat({
  visible,
  b,
  act,
  open,
  watch,
}: {
  visible: boolean;
  b: Board;
  act: Action;
  open: (id: string) => void;
  watch: () => void;
}) {
  const [edits, keep] = useState<Record<string, string>>({});
  const [local, append] = useState<Line[]>([]);
  const events = [...lines(b), ...local].sort((a, b) => a.time - b.time);
  const active = Object.values(b.cases).filter(
    (c) => !c.closed && (c.alert || c.assignee === "demo"),
  );
  const [target, choose] = useState(""),
    [drafts, save] = useState<Record<string, string>>({}),
    [unseen, more] = useState(false),
    [limit, expand] = useState(40);
  const feed = useRef<HTMLDivElement>(null),
    prompt = useRef<HTMLInputElement>(null),
    stick = useRef(true);
  const current = active.find((c) => c.id === target);
  const q = drafts[target] || "";
  const busy = current?.sessions.standard?.state === "running";
  const down = b.demo_outage;
  const tail = events.slice(-1)[0];
  function end() {
    const x = feed.current;
    if (x) x.scrollTop = x.scrollHeight;
    stick.current = true;
    more(false);
  }
  useLayoutEffect(() => {
    if (!visible) return;
    if (stick.current) end();
    else more(true);
  }, [visible, tail?.id, tail?.text, events.length]);
  function focus(id: string) {
    choose(id);
    requestAnimationFrame(() => prompt.current?.focus());
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim() || busy) return;
    if (!target) {
      const t = Math.floor(Date.now() / 1000),
        key = "summary" + Date.now();
      const alerts = active
        .filter((c) => c.alert)
        .sort((a, b) => b.severity - a.severity);
      const tickets = active.filter((c) => !c.alert);
      const w = b.watch,
        last = w.samples.slice(-1)[0];
      const status = [b.monitor_error, b.jira_error].filter(Boolean).join(" ");
      const overview =
        "目前有 " +
        alerts.length +
        " 件監控事件、" +
        tickets.length +
        " 張指派給你的單。" +
        (alerts[0]
          ? "優先看 " + alerts[0].id + "，" + alerts[0].title + "。"
          : "") +
        (tickets.length
          ? "待辦包含 " +
            tickets
              .slice(0, 3)
              .map((c) => c.id)
              .join("、") +
            "。"
          : "") +
        status;
      const runner = last?.valid
        ? "最後取樣時排隊 " +
          last.queue +
          " 件，可用 " +
          last.free +
          " 台，離線 " +
          last.offline +
          " 台。" +
          (w.next ? "持續觀察中。" : "本輪觀察已結束。")
        : "目前沒有有效的 Runner 樣本。請到主動巡檢開始演練或確認取樣狀態。";
      const text = /runner|queue|排隊|佇列/i.test(q)
        ? runner
        : /總覽|狀況|狀態|告警|優先|待辦|案件|異常|派單|處理/.test(q)
          ? overview
          : "演練可查「目前有哪些待辦？」或「Runner 狀態」。若要問特定案件，請在該則訊息按「追問這件事」。";
      append((old) => [
        ...old.slice(-38),
        { id: key + "q", time: t, title: "值班總覽", mine: true, text: q },
        { id: key, time: t, title: "值班總覽", text },
      ]);
      save({ ...drafts, "": "" });
      end();
      return;
    }
    if (!current) return;
    const key = current.id;
    if (await act("standard", key, q.trim())) {
      save((old) => (old[key] === q ? { ...old, [key]: "" } : old));
      end();
    }
  }
  return (
    <div className="chat">
      <div className="chatTop">
        <div className="avatar">
          <Sparkles size={19} />
        </div>
        <div>
          <b>值班 Agent</b>
          <small>
            {b.config.auto ? "自動調查已開啟" : "自動調查已關閉"}　·　
            {b.config.ai ? "本機合成演練" : "模擬 AI 離線"}
          </small>
        </div>
        <div className="chatActions">
          <button disabled={!!b.jira_error} onClick={() => act("demo_assign")}>
            <Plus size={15} />
            模擬派單
          </button>
          <button onClick={() => act("demo_outage")}>
            <Radio size={15} />
            {down ? "模擬恢復" : "模擬服務中斷"}
          </button>
        </div>
      </div>
      <div
        ref={feed}
        className="scroll messages"
        role="log"
        aria-label="值班對話"
        onScroll={(e) => {
          const x = e.currentTarget;
          stick.current = x.scrollHeight - x.scrollTop - x.clientHeight < 65;
          if (stick.current) more(false);
        }}
      >
        <div className="chatWidth">
          {events.length > limit ? (
            <button onClick={() => expand(limit + 40)}>較早的訊息</button>
          ) : (
            <p className="introText">
              新派單與監控異常會出現在這裡。回覆由你確認後自行送出。
            </p>
          )}
          {events.slice(-limit).map((row) => {
            const c = row.item;
            return (
              <div className={row.mine ? "line mine" : "line"} key={row.id}>
                {!row.mine && (
                  <div className="avatar">
                    <Sparkles size={16} />
                  </div>
                )}
                <div className="msg" data-case={c?.id}>
                  <div className="byline">
                    <b>{row.mine ? "你" : "ADE"}</b>
                    <small>{time(row.time)}</small>
                    {c && <button onClick={() => open(c.id)}>{c.id} ↗</button>}
                  </div>
                  <h3>{row.title}</h3>
                  <p>{row.text}</p>
                  {row.reply && c && (
                    <Reply
                      c={c}
                      draft={edits[c.id] ?? suggested(c)}
                      edit={(v) => keep((old) => ({ ...old, [c.id]: v }))}
                    />
                  )}
                  {row.turn && (
                    <details>
                      <summary>查證依據 · {row.turn.evidence.length}</summary>
                      {row.turn.evidence.map((e) => (
                        <div key={e} className="evidence">
                          {e}
                        </div>
                      ))}
                    </details>
                  )}
                  {row.runner && <button onClick={watch}>查看巡檢紀錄</button>}
                  {c && row.current && (
                    <div className="contextActions">
                      {c.sessions.standard?.state !== "running" && (
                        <button onClick={() => focus(c.id)}>追問這件事</button>
                      )}
                      {(!row.turn || c.changed) &&
                        c.sessions.standard?.state !== "running" && (
                          <button
                            onClick={() => act("standard", c.id, "重新查證")}
                          >
                            重新查證
                          </button>
                        )}
                      <button onClick={() => open(c.id)}>查看詳情</button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="composer chatWidth">
        {unseen && (
          <button className="newer" onClick={end}>
            <ArrowDown size={15} />
            最新訊息
          </button>
        )}
        <form onSubmit={submit}>
          <div className="target">
            <Paperclip size={14} />
            <select
              aria-label="追問對象"
              value={target}
              onChange={(e) => focus(e.target.value)}
            >
              <option value="">值班總覽</option>
              {target && !current && (
                <option value={target}>{target} 已結束</option>
              )}
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} · {c.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <input
              ref={prompt}
              aria-label="傳訊給值班 Agent"
              value={q}
              maxLength={900}
              onChange={(e) => save({ ...drafts, [target]: e.target.value })}
              placeholder={
                busy
                  ? "正在查證，可先輸入下一個問題…"
                  : target
                    ? "問 Agent，還缺哪些證據？"
                    : "問 Agent，目前有哪些待辦？"
              }
            />
            <button
              className="primary"
              aria-label="送出追問"
              disabled={!q.trim() || (!!target && !current) || busy}
            >
              <ArrowUp size={18} />
            </button>
          </div>
        </form>
        <small>演練使用固定回答，請勿輸入真實資料。草稿僅留在本次對話。</small>
      </div>
    </div>
  );
}

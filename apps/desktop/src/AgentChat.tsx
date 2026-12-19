import React, { useState, useRef, useLayoutEffect } from "react";
import {
  Sparkles,
  ArrowUp,
  ArrowDown,
  X,
  Activity,
} from "lucide-react";
import type { Action, Advice, Board, Item, Turn } from "./main";
import type { useRequests } from "./Requests";
import "./chat.css";
import { groupUnread, ReturnHint, useReturnHint } from "./ChangeBrief";
import { WorkTools, type Panel } from "./WorkTools";
import { canReview, RecoveryTicket, Reply, ReviewPanel, recoveryGroups } from "./Review";
import { NextAction } from "./NextAction";
import { tw, Evidence, InvestigationBrief } from "./Activity";

export function lastInvestigation(turns: Turn[]) {
  for (let i = turns.length - 1; i >= 0; i--) {
    if (!turns[i].sop) return turns[i];
  }
}

function EvidenceDelta({before, after}: {before: Turn; after: Turn}) {
  const bySource = (turn: Turn) => new Map(turn.evidence.map(line => {
    const [key,...text] = line.split(" · ");
    return [key,text.join(" · ")] as const;
  }));
  const old = bySource(before), current = bySource(after);
  const keys = [...new Set([...old.keys(),...current.keys()])]
    .filter(key => old.get(key) !== current.get(key));
  if (!keys.length) return null;
  return <details className="evidenceDelta">
    <summary>與上次查證不同 · {keys.join("、")}</summary>
    {keys.map(key => <div key={key}>
      <b>{key}</b>
      <span>上次　{old.get(key) ?? "上輪未列入"}</span>
      <span>這次　{current.get(key) ?? "本輪未取得，不代表恢復"}</span>
    </div>)}
  </details>;
}

function suggested(c: Item) {
  const action =
    c.id === "DEMO-101" || c.id === "PAY-4827"
      ? "已收到付款逾時的回報，目前正核對請求紀錄。請提供發生時間與遮蔽後的請求編號，方便我們確認影響範圍。"
      : c.id === "DEMO-102" || c.id === "OPS-3142"
        ? "收到查詢偶爾逾時的回報。請提供一次失敗查詢的發生時間與操作步驟，我們會比對同時段的服務紀錄。"
        : "收到付款後訂單仍在處理中的回報。目前還無法確認扣款結果，請先避免重複付款，並提供發生時間與遮蔽後的訂單編號，方便我們核對。";
  return action;
}
type Line = {
  order?: number;
  id: string;
  time: number;
  mine?: boolean;
  title: string;
  text: string;
  advice?: Advice;
  item?: Item;
  turn?: Turn;
  reply?: boolean;
  current?: boolean;
  recovered?: Item[];
  reviewMoved?: boolean;
  runner?: boolean;
  linked?: boolean;
  previous?: Turn;
  digest?: {number:number; through:number};
  topics?: string[];
  evidence?: string[];
};
function lines(b: Board): Line[] {
  const rows: Line[] = [];
  const cases = Object.values(b.cases).filter(c => c.alert || c.assignee === "demo");
  const groups = recoveryGroups(b.unified && b.model.enabled ? cases : []);
  for (const c of cases) {
    const s = c.sessions.standard;
    const shared = c.signal && c.signal.owner !== c.id ? b.cases[c.signal.owner] : undefined;
    const title = (c.signal ? c.signal.origin + " · " : "") + (c.alert
      ? (c.severity ? "監控告警 · " : "監控資料中斷 · ") + c.title
      : "已派給你 · " + c.title);
    const turns = s?.turns || [];
    const draftTurn = lastInvestigation(turns);
    let previous:Turn|undefined;
    turns.forEach((t, i) => {
      if (!["首次唯讀查證", "重新查證"].includes(t.question))
        rows.push({
          id: c.id + "-q" + i,
          time: t.time,
          mine: true,
          title: c.id,
          text: t.question,
        });
      const current = i === turns.length - 1 && !c.closed && !c.changed && s.state === "done";
      rows.push({
        id: c.id + "-a" + i,
        time: t.time,
        item: c,
        turn: t,
        previous: !t.sop && b.model.enabled ? previous : undefined,
        title: i ? "追問結果 · " + c.title : title,
        text: t.advice ? t.answer : tw(t.answer),
        advice: t.advice,
        evidence: t.evidence,
        reply:
          t === draftTurn && !c.closed && s.state === "done" &&
          !c.alert && !c.changed && c.contact?.next == null && !c.review?.at && (!b.model.enabled || !!s.draft),
        current,
      });
      if(!t.sop) previous=t;
    });
    if (!c.closed && (!s || !turns.length || s.state !== "done" || c.changed)) {
      const status = c.unlisted ? "未列於最近一次完整 Jira 清單，請確認工單狀態。"
        : c.changed && !s ? "工單有更新，請核對最新資料。"
        : !s
        ? shared ? (shared.closed
            ? shared.id + " 已回報恢復。此單仍未結案。"
            : "與 " + shared.id + " 共用調查，可查看關聯事件或直接追問。")
          : "自動調查尚未啟動，可手動查證。"
        : s.state === "running"
          ? b.model.enabled
            ? "已排入平台查證，完成後會在這裡回報。"
            : s.partial ||
              "正在核對 " +
                (s.events.slice(-1)[0]?.split(" · ")[0] || "監控與案件紀錄") +
                "…"
          : s.state === "cancelled" ? "已取消調查，可重新查證。"
          : s.state === "interrupted" ? "調查已中斷，可重新查證。"
          : c.changed
            ? "案件內容有更新，請重新查證。"
            : "這次調查沒有完成。請在設定裡查看連線狀態，再按「重新查證」。";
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
        topics: shared ? [shared.id] : undefined,
        current: true,
      });
    }
    if (c.closed && c.alert)
      rows.push({
        id: c.id + "-closed",
        title: "告警解除 · " + (b.kuma ? c.title.replace(/ · 探測異常$/, "") : c.title),
        time: c.updated,
        order: c.closed_after_message * 2 + 1,
        text: b.kuma ? (c.signal?.origin || "Uptime Kuma") + " 已回報正常。" : "監控來源已不再回報這個事件。請再確認實際使用是否恢復。",
        recovered: groups.byAlert.get(c.id),
        item: c,
      });
  }
  for (const row of rows) {
    if (row.current && row.item && groups.hosted.has(row.item.id)) row.reviewMoved = true;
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
        : tw(w.finding) ||
          "排隊已持續超過 " + w.threshold + " 件，尚無查證結果。",
    });
  }
  for (const m of b.agent.messages) {
    // Old workspaces stored these two invitations permanently. The live panels
    // replace them, including after a new outage invalidates a prior approval.
    if (!m.question && (m.title === "關聯工單待覆核" || m.title === "建議轉回")) continue;
    if (m.through !== undefined && m.topics.some(id => {
      const c = b.cases[id];
      return !c || (!c.alert && c.assignee !== "demo");
    })) continue;
    const key = "agent-" + m.number;
    if (m.question)
      rows.push({
        id: key + "-q",
        order: m.number * 2,
        time: m.time,
        title: "",
        text: m.question,
        mine: true,
      });
    rows.push({
      id: key,
      order: m.number * 2,
      time: m.time,
      title: m.title,
      text: m.advice ? m.text : tw(m.text),
      advice: m.advice,
      evidence: m.evidence,
      digest: m.through === undefined || m.number <= b.model.reset_at ? undefined : {number:m.number,through:m.through},
      linked: b.unified && (m.title.startsWith("平台") || m.title.startsWith("OpenCode") || m.title.startsWith("公司主 Agent")) && m.topics.length > 1 &&
        m.topics.every(id => b.cases[id]?.signal?.owner === b.cases[m.topics[0]]?.signal?.owner),
      topics: m.topics,
    });
  }
  if (b.model.question) {
    rows.push(
      {
        id: "asking",
        mine: true,
        title: "",
        time: b.model.since,
        text: b.model.question,
      },
      {
        id: "waiting",
        time: b.model.since,
        title: b.model.subscription ? (b.model.company ? "公司模型" : "ChatGPT 訂閱") : "平台",
        text: b.model.subscription ? "正在確認查詢範圍…" : "正在比對案件和最新資料…",
      },
    );
  }
  return rows.sort(
    (a, b) => a.time - b.time || (a.order ?? 0) - (b.order ?? 0),
  );
}
// The native host exposes readings only once a worker actually receives the job.
function PendingCheck({model}: {model: Board["model"]}) {
  const preview = model.progress;
  const elapsed = Math.max(0, Math.floor(Date.now() / 1000) - model.since);
  const clock = <span className="elapsed" aria-hidden="true">{elapsed} 秒</span>;
  if (!preview) return <p className="checking" role="status">正在確認查詢範圍… {clock}</p>;
  if (preview.stale) return <p className="checking withdrawn" role="status">
    資料已變更或來源不完整，已撤下先前資料。{clock}
  </p>;
  const readings = Object.entries(preview.readings);
  return <section className="pendingCheck" aria-label="本次查證進度">
    <div className="checking" role="status">
      <strong>{preview.role}中</strong>
      <span>正核對 {readings.length} 個來源</span>{clock}
    </div>
    <details open>
      <summary>本次送查資料 · 尚未核對</summary>
      <dl>
        {readings.map(([name, value]) => <div key={name}>
          <dt>{name}</dt><dd>{value}</dd>
        </div>)}
      </dl>
    </details>
  </section>;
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
  sources,
  requests,
  visible,
  b,
  act,
  open,
  watch,
}: {
  sources: () => void;
  requests: ReturnType<typeof useRequests>;
  visible: boolean;
  b: Board;
  act: Action;
  open: (id: string) => void;
  watch: () => void;
}) {
  const [edits, keep] = useState<Record<string, string>>({});

  const events = lines(b);
  const cases = Object.values(b.cases);
  const brief = React.useMemo(() => groupUnread(b), [b]);
  const unread = brief.total;
  const hint = useReturnHint(visible, b, brief.newest);
  const [panel, setPanel] = useState<Panel>(null);
  function showPanel(next: Panel) {
    if (next === "changes" || panel === "changes") hint.dismiss();
    setPanel(next);
  }
  const running = cases.filter(c => !c.closed && c.sessions.standard?.state === "running").length;
  const agent = b.agent;
  const context = agent.recent.slice(0, agent.comparing ? 2 : 1);
  const cloud = b.model.cloud_chat;
  const [q, save] = useState(""),
    [sending, lock] = useState(false),
    [unseen, more] = useState(false),
    [limit, expand] = useState(40);
  const feed = useRef<HTMLDivElement>(null),
    prompt = useRef<HTMLInputElement>(null),
    stick = useRef(true);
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
  }, [visible, tail?.id, tail?.text, events.length, b.model.progress?.stale]);
  const [destination, navigate] = useState<{id: string; change: boolean; review: boolean}>();
  const [origin, remember] = useState<{line: string; topic: string}>();
  const canReturn = origin && events.slice(-limit).some(row =>
    row.id === origin.line && (row.topics?.includes(origin.topic) ||
      row.recovered?.some(ticket => ticket.id === origin.topic)));
  function returnToList() {
    if (!origin || !feed.current) return;
    const source = Array.from(feed.current.querySelectorAll<HTMLElement>(".msg[data-line]"))
      .find(el => el.dataset.line === origin.line);
    const button = Array.from(source?.querySelectorAll<HTMLButtonElement>("[data-topic]") ?? [])
      .find(el => el.dataset.topic === origin.topic);
    remember(undefined);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "center" });
  }
  function jump(id: string, from?: Line) {
    const index = events.findIndex(row =>
      (!from && row.recovered?.some(ticket => ticket.id === id && canReview(ticket))) ||
      (row.item?.id === id && (row.current || row.id === id + "-closed") && (from || !row.reviewMoved)));
    if (index < 0) return open(id);
    stick.current = false;
    expand(n => Math.max(n, events.length - index + 5));
    remember(from ? {line: from.id, topic: id} : undefined);
    navigate({id, change: !!from?.digest, review: !from});
  }
  useLayoutEffect(() => {
    if (!destination || !feed.current) return;
    const inline = destination.review && Array.from(feed.current.querySelectorAll<HTMLDetailsElement>(".recoveryTicket details"))
      .find(el => el.closest<HTMLElement>("[data-ticket]")?.dataset.ticket === destination.id);
    if (inline) inline.open = true;
    const row = inline || Array.from(feed.current.querySelectorAll<HTMLElement>(".msg[data-current], .msg[data-recovery]"))
      .find(el => el.dataset.case === destination.id);
    if (row) {
      const delta = row.querySelector<HTMLDetailsElement>(".evidenceDelta");
      if (delta && destination.change) delta.open=true;
      const target = destination.change
        ? (delta?.querySelector<HTMLElement>("summary") ?? row)
        : destination.review ? (row.querySelector<HTMLElement>(".reviewPanel textarea, .replyWait input") ?? row) : row;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:target === row ? "start" : "center"});
      more(true);
    }
    navigate(undefined);
  }, [destination]);
  function focus(id: string) {
    save((old) => id + " " + old);
    prompt.current?.focus();
  }
  async function send(text: string, choice = "", submitted = false) {
    if (!text.trim() || sending) return;
    lock(true);
    try {
      const daily = b.model.enabled && /^(每日總結|今日總結|今天的總結|幫我總結今天的工作)[。？?]?$/.test(text.trim());
      const ok = daily
        ? await act("daily", "", String(new Date().setHours(0, 0, 0, 0) / 1000))
        : await act("agent", choice, text.trim());
      if (ok) {
        if (submitted) save((old) => (old === text ? "" : old));
        end();
      }
    } finally {
      lock(false);
    }
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    void send(q, "", true);
  }
  return (
    <div className="chat">
      <div className="chatTop">
        <div className="avatar">
          <Sparkles size={19} />
        </div>
        <div className="chatIdentity">
          <b>值班 Agent</b>
          {b.model.enabled && running > 0 && <span role="status">調查中 {running} 件</span>}
          {b.model.question && <span role="status">追問待回覆 {1 + b.model.queued.length} 件</span>}
          <small>
            {b.model.enabled && (cloud
              ? (b.model.company ? "公司主 Agent · 僅使用公司介面" : "ChatGPT · 提問與異常查證會使用額度")
              : "平台 · 來源摘要（無模型）")}
            {b.model.enabled && "　"}
            <span>{b.config.auto ? "自動調查開啟" : "自動調查關閉"}</span>
          </small>
        </div>
        <div className="chatActions">
          {requests.button}
          {b.model.enabled ? (
            <WorkTools b={b} brief={brief} panel={panel} setPanel={showPanel} act={act} jump={jump}
              visible={visible} send={send} sources={sources} watch={watch} time={time}/>
          ) : (
            <button className="sourceStatus" onClick={sources}>
              <Activity size={15}/>{b.sample || b.jira_at ? "來源狀態" : "來源未連線"}
            </button>
          )}
        </div>
      </div>
      {requests.panel}
      {b.model.enabled && hint.show && !panel &&
        <ReturnHint brief={brief} open={() => showPanel("changes")} dismiss={hint.dismiss}/>}
      {b.model.enabled && <NextAction b={b} act={act} jump={jump} sources={sources}/>}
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
          {!events.length ? (
            <div className="chatWelcome">
              <div className="avatar">
                <Sparkles size={26} />
              </div>
              <h2>今天的值班動態</h2>
              <p>
                {requests.count
                  ? "有待回覆的問題，請從上方清單查看。"
                  : b.unified ? "多來源主動巡檢已啟動。" : b.kuma ? "Uptime Kuma 主動巡檢已啟動。" : b.jira_at || b.sample
                    ? "目前沒有新的值班訊息。"
                    : "尚未連接 Jira 與監控來源。"}
                <br />
                新派單、異常通知和調查結果都會出現在這裡。
              </p>
              <button onClick={sources}>查看來源狀態</button>
            </div>
          ) : events.length > limit ? (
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
                <div className="msg" data-line={row.id} data-case={c?.id} data-current={row.current || undefined}
                  data-recovery={c && row.id === c.id+"-closed" || undefined}
                  tabIndex={row.current || (c && row.id === c.id+"-closed") ? -1 : undefined}>
                  <div className="byline">
                    <b>{row.mine ? "你" : "ADE"}</b>
                    <small>{time(row.time)}</small>
                    {c && <button onClick={() => open(c.id)}>{c.id} ↗</button>}
                    {canReturn && c && origin.topic === c.id && (row.current || row.id === c.id + "-closed") && (
                      <button className="backToList" onClick={returnToList}>回到原訊息</button>
                    )}
                  </div>
                  {row.title && <h3>{row.title}</h3>}
                  {row.linked && <small>系統關聯 · {row.topics?.join(" ↔ ")}</small>}
                  {row.id === "waiting" && b.model.subscription
                    ? <PendingCheck model={b.model}/>
                    : row.advice
                      ? <InvestigationBrief conclusion={row.text} advice={row.advice}/>
                      : <p className={row.title === "跨案件分析" ? "comparison" : ""}>{row.text}</p>}
                  {row.recovered && (
                    <section className="recoveryList" aria-label="關聯工單現況">
                      <strong>關聯工單 · {row.recovered.length} 件未結</strong>
                      {row.recovered.map(ticket => (
                        <RecoveryTicket key={ticket.id} c={ticket} act={act}
                          inspect={() => jump(ticket.id, row)} />
                      ))}
                    </section>
                  )}
                  {row.topics && row.title !== "確認對象" && (
                    <div className="topicLinks">
                      {row.topics.map((id) =>
                        id === "Runner Queue" ? (
                          <button key={id} onClick={watch}>
                            Runner Queue ↗
                          </button>
                        ) : (
                          b.cases[id] && (
                            <button key={id} data-topic={id} title={"查看案件 " + id}
                              onClick={() => b.model.enabled ? jump(id, row) : open(id)}>
                              {id} {b.model.enabled ? "↑" : "↗"}
                            </button>
                          )
                        ),
                      )}
                    </div>
                  )}
                  {row.digest && !!row.topics?.length && (
                    <div className="readChanges">
                      {row.topics.some(id => (b.cases[id]?.update?.seq ?? Infinity) <= row.digest!.through)
                        ? <button className="ackChanges" onClick={() => void act("ack_changes", String(row.digest!.number))}>
                            標示本頁已讀
                          </button>
                        : <small>本頁顯示的版本已讀或已有更新</small>}
                      {unread > 0 && <button onClick={() => send("異動摘要")}>查看最新未讀</button>}
                    </div>
                  )}
                  {row.current && c && c.observation.since > 0 && <small className="observedCase">
                    {time(c.observation.since)} 起由助手觀察，沿用現有巡檢。升級、資料異動、失聯或恢復會提醒。
                    <button onClick={() => void act("take_back",c.id,String(c.observation.version))}>現在接回</button>
                  </small>}
                  {row.current && c && c.observation.reason && <small className="reviewBlock">
                    助手已停止觀察 · {c.observation.reason}
                  </small>}
                  {row.turn && row.previous && <EvidenceDelta before={row.previous} after={row.turn}/>}
                  {row.current && c?.contact?.next === null && <small className="reviewBlock">
                    {new Date(c.contact.at * 1000).toLocaleString("zh-TW")} 曾記錄已在外部回覆
                  </small>}
                  {row.reply && c && (b.model.enabled ? (
                    <details className="draftPreview" onToggle={e => {
                      if (e.currentTarget.open) e.currentTarget.scrollIntoView({block: "nearest"});
                    }}>
                      <summary>回覆草稿 · 待覆核{edits[row.id] !== undefined && " · 已編輯"}</summary>
                      <Reply c={c} draft={edits[row.id] ?? tw(c.sessions.standard.draft)}
                        edit={v => keep(old => ({ ...old, [row.id]: v }))}/>
                    </details>
                  ) : (
                    <Reply c={c} draft={edits[row.id] ?? suggested(c)}
                      edit={v => keep(old => ({ ...old, [row.id]: v }))}/>
                  ))}
                  {row.evidence && <Evidence rows={row.evidence} raw={!!row.advice}/>}
                  {row.runner && <button onClick={watch}>查看巡檢紀錄</button>}
                  {c && row.current && b.model.enabled && !c.alert && (
                    row.reviewMoved ? (
                      <button className="goToReview" onClick={() => jump(c.id)}>
                        {c.prompt?.kind === "follow_up" ? "查看跟進" : c.review?.at ? "核對轉回草稿" : "前往恢復訊息確認影響"}
                      </button>
                    ) : <ReviewPanel key={c.id+"-"+c.review?.revision} c={c} act={act}/>
                  )}
                  {c && row.current && (
                    <div className="contextActions">
                      {!c.unlisted && c.sessions.standard?.state !== "running" && (
                        <button onClick={() => focus(c.id)}>追問這件事</button>
                      )}
                      {!c.unlisted && c.contact?.next == null && (!row.turn || c.changed) &&
                        c.sessions.standard?.state !== "running" && (
                          <button
                            onClick={() => act("standard", c.id, "重新查證")}
                          >
                            重新查證
                          </button>
                        )}
                      {b.model.enabled && c.sessions.standard?.state === "running" && (
                        <button onClick={() => send("取消調查 " + c.id)}>取消調查</button>
                      )}
                      {b.model.enabled && !c.unlisted && c.contact?.next == null && !b.model.follows[c.id] && (
                        <button className="trackCase" disabled={!!q.trim()} onClick={() => {
                          save("追蹤 " + c.id + " 每 10 分鐘 共 60 分鐘");
                          prompt.current?.focus();
                        }}>定時追蹤</button>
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
          {agent.choices.length > 0 ? (
            <div className="resolve">
              {agent.choices.map((id, i) => (
                <button
                  type="button"
                  disabled={sending}
                  key={id}
                  onClick={() => send(id, id)}
                >
                  {i + 1} · {id} {b.cases[id]?.title}
                </button>
              ))}
              <button type="button" onClick={() => act("agent_reset")}>
                取消
              </button>
            </div>
          ) : (
            <div className="routing" data-context={context.join(",")}>
              <Sparkles size={14} />
              {context.length
                ? "接續 " + context.join(" 與 ")
                : "自動辨識追問對象"}
              {context.length > 0 && (
                <button
                  type="button"
                  aria-label="清除追問脈絡"
                  onClick={() => act("agent_reset")}
                >
                  <X size={13} />
                </button>
              )}
              {agent.recent.length >= 2 && !agent.comparing && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => send("這兩件事有關係嗎？")}
                >
                  比對最近兩件
                </button>
              )}
            </div>
          )}
          <div>
            <input
              ref={prompt}
              aria-label="傳訊給值班 Agent"
              value={q}
              maxLength={900}
              onChange={(e) => save(e.target.value)}
              placeholder={
                agent.choices.length
                  ? "輸入編號，或直接問新的問題…"
                  : context.length
                    ? "接著追問，或直接提另一件事…"
                    : "詢問值班狀況，或輸入案件編號…"
              }
            />
            <button
              className="primary"
              aria-label="送出追問"
              disabled={!q.trim() || sending || (cloud && !!b.model.question)}
            >
              <ArrowUp size={18} />
            </button>
          </div>
        </form>
        <small>請勿輸入公司資料、個資或憑證。</small>
      </div>
    </div>
  );
}

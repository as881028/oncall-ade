import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

type Turn = {
  answer: string;
  question: string;
  time: number;
  evidence: string[];
};
type Session = {
  partial: string;
  events: string[];
  budget: number;
  question: string;
  skill: string;
  id: string;
  state: string;
  tries: number;
  turns: Turn[];
};
type Item = {
  description: string;
  id: string;
  title: string;
  env: string;
  service: string;
  team: string;
  opened: number;
  closed: boolean;
  changed: boolean;
  alert: boolean;
  severity: number;
  sources: string[];
  previous: string;
  draft: string;
  related: string;
  comparison?: string;
  sessions: Record<string, Session>;
};
type Board = {
  acknowledged: string[];
  journal: string[];
  cases: Record<string, Item>;
  jira_at: number;
  sample: number;
  jira_error: string;
  monitor_error: string;
  notices: string[];
  unknown: boolean;
  pending: { id: string }[];
  feedback_error: string;
  source_checks: Record<string, string>;
  source_times: Record<string, number>;
  history: {
    local_seq: number;
    id: string;
    kind: string;
    time: number;
    data: unknown;
  }[];
  report: {
    metrics?: {
      count: number;
      adoption: number | null;
      correctness: number | null;
      pending: number;
      unrated: number;
    };
    scores?: unknown[];
    revisions?: unknown[];
  } | null;
  config: {
    native: boolean;
    short_budget: boolean;
    ai: boolean;
    auto: boolean;
    logs: boolean;
    scenario: string;
    jira: string;
    team: string;
    skill: string;
    feedback: boolean;
    onboarded: boolean;
  };
};
declare global {
  interface Window {
    __TAURI__: {
      core: { invoke: <T>(cmd: string, args?: object) => Promise<T> };
    };
  }
}
const call = window.__TAURI__.core.invoke;
const clock = (t: number) =>
  t
    ? new Date(t * 1000).toLocaleTimeString("zh-TW", { hour12: false })
    : "尚未取得";
const pct = (x: number | null) =>
  x === null ? "待評估" : Math.round(x * 100) + "%";
const states: Record<string, string> = {
  done: "已查證",
  running: "查證中",
  cancelled: "已取消",
  interrupted: "中斷 · 請核對",
  blocked: "AI 不可用",
  timeout: "預算耗盡",
};
const scenarios = {
  alert: "正式告警",
  critical: "升級嚴重度",
  partial: "一個來源失聯",
  denied: "權限不足",
  missing: "清單缺頁",
  offline: "查詢失敗",
  stale: "超過 15 分鐘無資料",
  recover: "完整查詢 · 恢復",
  metric: "指標超標但無告警",
  burst: "20 件告警 · 5 件限流",
};
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([k, v]) => (
    <option key={k} value={k}>
      {v}
    </option>
  ));
type Action = (op: string, id?: string, value?: string) => Promise<boolean>;
function Details({
  item: c,
  board: b,
  act,
  open,
}: {
  item: Item;
  board: Board;
  act: Action;
  open: (id: string) => void;
}) {
  const [round, setRound] = useState("standard"),
    [draft, setDraft] = useState<string>(),
    [q, ask] = useState(""),
    [reply, setReply] = useState("");
  const s = c.sessions[round],
    active = s?.state === "running",
    ready =
      c.closed &&
      !Object.values(c.sessions).some((x) => x.state === "running") &&
      !b.pending.some((r) => r.id === c.id) &&
      (b.acknowledged.includes(c.id) ||
        b.history.some((r) => r.id === c.id && r.kind === "closed"));
  const [checked, check] = useState(false);
  return (
    <>
      <div className="hero">
        <div>
          <small>
            {c.id}　/　{c.env} · {c.service}
          </small>
          <h2>{c.title}</h2>
          <p>{c.description}</p>
          <span>
            {c.closed ? "已結束" : "進行中"}　·　演練值班者　·　
            {clock(c.opened)}
          </span>
        </div>
        {!c.alert && !c.closed && (
          <button onClick={() => act("close", c.id)}>模擬 Jira 已結案</button>
        )}
      </div>
      {c.previous && (
        <button onClick={() => open(c.previous)}>上次事件 {c.previous}</button>
      )}
      {c.changed && <p className="warning">案件已更新，可手動重新查證。</p>}
      <div className="columns">
        <section>
          <div className="row">
            {["standard", "personal"].map((v, i) => (
              <button
                key={v}
                className={round === v ? "active" : ""}
                onClick={() => {
                  setRound(v);
                  ask("");
                }}
              >
                {i ? "個人獨立查證" : "標準分析"}
              </button>
            ))}
          </div>
          <p>
            <small>
              {s
                ? s.id + " · " + s.skill + " · " + states[s.state]
                : "尚未建立對話"}
              　
              {active && s.tries > 0 && !s.events.length ? "等待限流重試" : ""}
            </small>
          </p>
          {s?.turns.map((t, i) => (
            <article
              key={i}
              id={i === s.turns.length - 1 ? "evidence" : undefined}
            >
              <small>
                {clock(t.time)}　{t.question}
              </small>
              <p>{t.answer}</p>
              <details open={i === s.turns.length - 1}>
                <summary>查證紀錄 · {t.evidence.length}</summary>
                {t.evidence.map((e) => (
                  <p className="evidence" key={e}>
                    {e}
                  </p>
                ))}
              </details>
            </article>
          ))}
          {s && (active || s.events.length > 0 || s.partial) && (
            <article aria-live="polite">
              <small>
                {active
                  ? "串流模擬 · " + s.budget + " 秒預算"
                  : "未完成 · 以下為部分結果"}
                　{s.question}
              </small>
              {s.events.map((e, i) => (
                <p className="evidence" key={i}>
                  {e}
                </p>
              ))}
              <p>
                {s.partial}
                {active ? " ▌" : ""}
              </p>
            </article>
          )}
          {c.comparison && <p className="warning">{c.comparison}</p>}
          {active ? (
            <button onClick={() => act("cancel", c.id, round)}>取消調查</button>
          ) : (
            !c.closed && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (
                    await act(
                      round,
                      c.id,
                      q.trim() ||
                        (s && s.state !== "done" ? s.question : "重新查證"),
                    )
                  )
                    ask("");
                }}
              >
                <input
                  placeholder="輸入演練問題，請勿貼入真實資料"
                  maxLength={900}
                  value={q}
                  onChange={(e) => ask(e.target.value)}
                />
                <button className="primary">
                  {s?.turns.length
                    ? q
                      ? "追問"
                      : "重新查證"
                    : s
                      ? "手動重試"
                      : "開始調查"}
                </button>
              </form>
            )
          )}
        </section>
        <aside>
          <section>
            <h3>關聯與交接</h3>
            {b.cases[c.related] && <p>已確認關聯，調查與草稿仍分開。</p>}
            {c.alert &&
              Object.values(b.cases)
                .filter((t) => t.related === c.id)
                .map((t) => (
                  <button key={t.id} onClick={() => open(t.id)}>
                    已關聯 {t.id}
                  </button>
                ))}
            {c.alert ? (
              <div>
                {c.sources.length
                  ? c.sources.map((s) => (
                      <details key={s}>
                        <summary>
                          {s} · 最後有效 {clock(b.source_times[s])}
                        </summary>
                        來源事件 {c.id} · 演練服務 {c.service} · 首次觸發{" "}
                        {clock(c.opened)}
                      </details>
                    ))
                  : "事件已恢復"}
              </div>
            ) : c.related ? (
              <button onClick={() => open(c.related)}>{c.related}</button>
            ) : (
              !c.closed &&
              Object.values(b.cases)
                .filter(
                  (a) =>
                    a.alert &&
                    !a.closed &&
                    a.env === c.env &&
                    a.service === c.service,
                )
                .map((a) => (
                  <button key={a.id} onClick={() => act("related", c.id, a.id)}>
                    確認關聯 {a.id}
                  </button>
                ))
            )}
            <details>
              <summary>交接前檢查</summary>
              <p>
                核對責任人、已查事項、待確認項目與下一步。確認沒有敏感資訊後，自行交接。
              </p>
              {s?.turns.length ? (
                <a href="#evidence">查看本案查證紀錄</a>
              ) : null}
            </details>
            <textarea
              rows={6}
              placeholder="記下已查證事項、缺口、下一步和責任人"
              value={draft ?? c.draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              onClick={async () => {
                if (await act("draft", c.id, draft ?? c.draft))
                  setDraft(undefined);
              }}
            >
              儲存本機草稿
            </button>
            <p>
              <small>僅作演練，不送出至 Jira。</small>
            </p>
          </section>
          {!c.alert && (
            <section>
              <h3>回覆與解決證據</h3>
              <input
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                placeholder="補登已送出的合成實質回覆"
              />
              <button
                disabled={!reply.trim()}
                onClick={async () => {
                  if (await act("reply", c.id, reply)) setReply("");
                }}
              >
                補登回覆
              </button>
              <p>人工更正採用判定</p>
              {["Adopt", "Modify", "Reject"].map((v) => (
                <button key={v} onClick={() => act("correction", c.id, v)}>
                  {v}
                </button>
              ))}
              <p>模擬解決證據</p>
              <button onClick={() => act("proof", c.id, "effective")}>
                原方案有效
              </button>
              <button onClick={() => act("proof", c.id, "missingStep")}>
                缺必要步驟
              </button>
              {c.closed && (
                <p>
                  <label>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!ready}
                      onChange={(e) => check(e.target.checked)}
                    />
                    清除已完整回傳的本機副本
                  </label>
                  <button
                    disabled={!ready || !checked}
                    onClick={() => act("clear", c.id)}
                  >
                    確認清除
                  </button>
                </p>
              )}
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
function Notifications({ act, enabled }: { act: Action; enabled: boolean }) {
  const [status, setStatus] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    const update = async () => {
      const result = await call<number>("notification_status");
      if (!stop) setStatus(result);
    };
    void update();
    const timer = setInterval(update, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [enabled]);
  return (
    <div>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          onChange={() => act("native")}
        />{" "}
        macOS 原生通知
      </label>
      <p>
        <small>
          {enabled
            ? [
                "檢查中",
                "等待系統授權",
                "已授權，僅傳類型和數量",
                "未授權，請檢查系統設定中的通知",
                "系統無法送出通知",
                "請從 macOS 應用程式套件啟動",
              ][status]
            : "預設關閉，程式內通知不受影響。"}
        </small>
      </p>
    </div>
  );
}
function History({ latest }: { latest: Board["history"] }) {
  const [rows, setRows] = useState<Board["history"]>(),
    [id, input] = useState(""),
    [filter, select] = useState(""),
    [error, setError] = useState("");
  const visible = rows ?? latest;
  async function load(key: string, before?: number) {
    try {
      const page = await call<Board["history"]>("history_page", {
        id: key || null,
        before: before ?? null,
      });
      setError("");
      select(key);
      setRows(before ? [...visible, ...page] : page);
    } catch {
      setError("無法讀取本機歷史");
    }
  }
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(id.trim());
        }}
      >
        <input
          placeholder="輸入完整案件或事件 ID"
          value={id}
          onChange={(e) => input(e.target.value)}
        />
        <button>查詢本機歷史</button>
        <button
          type="button"
          onClick={() => {
            input("");
            select("");
            setRows(undefined);
            setError("");
          }}
        >
          回到最新
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!visible.length && <p>沒有符合的歷史紀錄</p>}
      {visible.map((r) => (
        <details key={r.local_seq}>
          <summary>
            {r.id} · {r.kind} · {clock(r.time)}
          </summary>
          <pre>{JSON.stringify(r.data, null, 2)}</pre>
        </details>
      ))}
      {visible.length > 0 && visible.length % 50 === 0 && (
        <button onClick={() => load(filter, visible.at(-1)?.local_seq)}>
          載入更早 50 筆
        </button>
      )}
    </>
  );
}
function App() {
  const [b, set] = useState<Board>(),
    [err, error] = useState(""),
    [page, go] = useState("值班首頁"),
    [id, select] = useState(""),
    [filter, team] = useState("全部"),
    [env, setEnv] = useState("全部"),
    [keyword, search] = useState("");
  const act: Action = async (op, id = "", value = "") => {
    try {
      const data = await call<Board>("action", { op, id, value });
      set(data);
      if (op !== "read") error("");
      return true;
    } catch (e) {
      error(String(e));
      return false;
    }
  };
  useEffect(() => {
    void act("read");
    const h = setInterval(() => act("read"), 400);
    return () => clearInterval(h);
  }, []);
  const open = (key: string) => {
    select(key);
    go("案件調查");
  };
  if (!b) return <section>{err || "載入本機資料…"}</section>;
  const cfg = b.config,
    cases = Object.values(b.cases),
    rows = cases.filter(
      (c) =>
        (filter === "全部" || c.team === filter) &&
        (env === "全部" || c.env === env) &&
        (c.id + c.title + c.service)
          .toLowerCase()
          .includes(keyword.toLowerCase()),
    );
  const active = rows.filter((c) => !c.closed),
    tickets = active.filter((c) => !c.alert),
    alerts = active.filter((c) => c.alert),
    m = b.report?.metrics;
  const render = (c: Item) => (
    <button className="ticket" key={c.id} onClick={() => open(c.id)}>
      <div>
        <small>
          {c.id}　·　{c.service} / {c.env}
        </small>
        <h3>{c.title}</h3>
        {c.related && <small>相關事件 {c.related} · </small>}
        {c.sessions.standard?.turns.length > 0 && <small>查看證據 ↗　</small>}
        {c.alert && (
          <small>
            {cases
              .filter((t) => t.related === c.id)
              .map((t) => t.id)
              .join(" · ")}{" "}
            最後有效 {clock(b.sample)}
            <br />
          </small>
        )}
        <small>
          {c.team}　·　{c.alert ? c.sources.join(" + ") : "演練值班者"}　·　
          {Math.max(0, Math.floor((Date.now() / 1000 - c.opened) / 60))} 分鐘
        </small>
      </div>
      <div>
        {c.alert && (
          <strong className={c.severity ? "red" : "amber"}>
            {c.closed
              ? "已恢復"
              : c.severity === 3
                ? "嚴重"
                : c.severity
                  ? "告警"
                  : "未知"}
          </strong>
        )}
        <small>
          {c.closed
            ? "已結束"
            : c.changed
              ? "有更新"
              : states[c.sessions.standard?.state] || "待調查"}
        </small>
      </div>
    </button>
  );
  const doctor = (
    <section>
      <h2>環境檢查</h2>
      {[
        "內網與個人登入 · 需公司環境，演練不連線",
        "Jira · " + (b.jira_error || "合成分頁資料"),
        "監控 · " + (b.monitor_error || "合成正式告警"),
        "OpenCode / AI Proxy · " + (cfg.ai ? "mock@1" : "模擬離線，請重新啟用"),
        "唯讀工具 · " +
          (cfg.logs ? "演練日誌可用" : "日誌權限不足，請申請讀取權限"),
        "團隊 Skill · " + cfg.skill,
      ].map((t) => (
        <p className="evidence" key={t}>
          {t}
        </p>
      ))}
      <button
        onClick={async () => {
          if (await act("start")) open("PRACTICE-1");
        }}
      >
        開啟首張練習單
      </button>
    </section>
  );
  const teams = (
    <label>
      團隊　
      <select
        value={cfg.team}
        onChange={(e) => act("team", "", e.target.value)}
      >
        <option>平台</option>
        <option>交付</option>
      </select>
    </label>
  );
  return (
    <>
      <header>
        <b>
          ◈　ONCALL <i>ADE</i>
        </b>
        <nav>
          {["值班首頁", "案件調查", "歷史與評估", "設定"].map((p) => (
            <button
              key={p}
              className={p === page ? "active" : ""}
              onClick={() => go(p)}
            >
              {p}
            </button>
          ))}
        </nav>
        <small>●　合成演練 · {cfg.team}</small>
      </header>
      <main>
        {cfg.onboarded &&
          page !== "值班首頁" &&
          b.notices.some((v) => !v.includes("Skill")) && (
            <div role="status" className="notification">
              <span>{b.notices.find((v) => !v.includes("Skill"))}</span>
              <button onClick={() => go("值班首頁")}>回首頁看事件</button>
            </div>
          )}
        {err && (
          <p role="alert" className="warning">
            {err}
          </p>
        )}
        {!cfg.onboarded ? (
          <div className="columns">
            <section>
              <small>首次使用　/　01</small>
              <h1>準備值班環境</h1>
              <p>
                這裡使用本機合成案件與固定回答。請勿輸入公司資料、個資或憑證。
              </p>
              {teams}
              <p>目前身分　demo · 本機演練</p>
              <button className="primary" onClick={() => act("start")}>
                載入演練資料
              </button>
            </section>
            {doctor}
          </div>
        ) : page === "設定" ? (
          <div className="columns">
            <section>
              <h2>演練控制台</h2>
              {teams}
              <p>
                監控情境　
                <select
                  value={cfg.scenario}
                  onChange={(e) => act("scenario", "", e.target.value)}
                >
                  {options(scenarios)}
                </select>
              </p>
              <p>
                Jira 同步　
                <select
                  value={cfg.jira}
                  onChange={(e) => act("jira", "", e.target.value)}
                >
                  {options({
                    ok: "正常",
                    limited: "限流",
                    offline: "缺頁",
                    updated: "案件更新",
                  })}
                </select>
              </p>
              <Notifications enabled={cfg.native} act={act} />
              <p>
                <label>
                  <input
                    type="checkbox"
                    checked={cfg.short_budget}
                    onChange={() => act("short_budget")}
                  />{" "}
                  模擬逾時（新任務限 2 秒）
                </label>
              </p>
              {(["auto", "ai", "logs", "feedback"] as const).map((k, i) => (
                <p key={k}>
                  <label>
                    <input
                      type="checkbox"
                      checked={cfg[k]}
                      onChange={() => act(k)}
                    />
                    {
                      [
                        "自動調查",
                        "模擬 AI Proxy",
                        "日誌與設定讀取權限",
                        "傳至本機回饋服務（含既有演練紀錄）",
                      ][i]
                    }
                  </label>
                </p>
              ))}
              <small>
                僅限合成資料 · 127.0.0.1:47831 · 待傳 {b.pending.length}
              </small>
              <p>{b.feedback_error}</p>
              <button onClick={() => act("upgrade")}>
                驗證並更新至 training-2
              </button>
              <button onClick={() => act("rollback")}>回滾 training-1</button>
            </section>
            {doctor}
          </div>
        ) : page === "案件調查" ? (
          b.cases[id] ? (
            <Details
              key={id}
              item={b.cases[id]}
              board={b}
              act={act}
              open={open}
            />
          ) : (
            <section>
              <h2>選擇案件或事件</h2>
              {cases.map(render)}
            </section>
          )
        ) : page === "歷史與評估" ? (
          <>
            <h1>歷史與評估</h1>
            <section>
              {m ? (
                <>
                  <h3>
                    採用率 {pct(m.adoption)}　正確率 {pct(m.correctness)}
                  </h3>
                  共 {m.count} 件 · 未評價 {m.unrated} · 正確性待確認{" "}
                  {m.pending}
                  <pre>{JSON.stringify(b.report?.scores, null, 2)}</pre>
                  <details>
                    <summary>查看重算歷程</summary>
                    <pre>{JSON.stringify(b.report?.revisions, null, 2)}</pre>
                  </details>
                </>
              ) : (
                <p>尚無評估結果。啟動本機回饋服務後，在設定開啟回傳。</p>
              )}
              <details>
                <summary>最近本機稽核</summary>
                <pre>{b.journal.join("\n")}</pre>
              </details>
              <p>
                待回傳 {b.pending.length} 筆　{b.feedback_error}
              </p>
              <History latest={b.history} />
            </section>
            <h2>本機已結束</h2>
            {cases.filter((c) => c.closed).map(render)}
          </>
        ) : (
          <>
            <div className="hero">
              <div>
                <small>
                  OVERVIEW　/　{new Date().toLocaleDateString("zh-TW")}
                </small>
                <h1>值班首頁</h1>
              </div>
              <div>
                <small>
                  Jira {clock(b.jira_at)}　監控 {clock(b.sample)}　
                </small>
                <button className="primary" onClick={() => act("refresh")}>
                  重新整理
                </button>
              </div>
            </div>
            <div className="row">
              <input
                placeholder="搜尋單號、服務或標題"
                value={keyword}
                onChange={(e) => search(e.target.value)}
              />
              <select value={filter} onChange={(e) => team(e.target.value)}>
                <option value="全部">所有團隊</option>
                <option>平台</option>
                <option>交付</option>
              </select>
              <select value={env} onChange={(e) => setEnv(e.target.value)}>
                <option value="全部">所有環境</option>
                <option>stage</option>
              </select>
            </div>
            {(b.jira_error || b.monitor_error) && (
              <p className="warning">
                {b.jira_error} {b.monitor_error} {b.unknown ? "· 狀態未知" : ""}
              </p>
            )}
            <div className="columns">
              <section>
                <h2>
                  Jira 待辦　<i>{tickets.length}</i>
                </h2>
                {tickets.map(render)}
                {!tickets.length && <p>目前篩選範圍無待辦</p>}
              </section>
              <aside>
                <section>
                  <h2>
                    需要注意　<i>{alerts.length}</i>
                  </h2>
                  {alerts.map(render)}
                  {!alerts.length && (
                    <p>
                      {b.monitor_error ? "來源未確認" : "範圍內未見正式告警"}
                    </p>
                  )}
                </section>
                <section>
                  <h3>來源狀態</h3>
                  {Object.entries(b.source_checks).map(
                    ([name, description]) => (
                      <p key={name} className="evidence">
                        {name} · {description}
                      </p>
                    ),
                  )}
                  <h3>值班通知</h3>
                  {b.notices.slice(0, 5).map((n, i) => (
                    <button
                      key={i}
                      className="evidence"
                      onClick={() => {
                        select("");
                        go(n.includes("Skill") ? "設定" : "案件調查");
                      }}
                    >
                      {n}
                    </button>
                  ))}
                </section>
              </aside>
            </div>
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

// Only the integration runner sets ADE_TEST_HOME. All writes go to its temporary DB.
void call<boolean>("testing").then(async (enabled) => {
  if (!enabled) return;
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 150; i++) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("Smoke timeout");
  };
  const find = (label: string) =>
    Array.from(document.querySelectorAll("button")).find((b) =>
      b.innerText.includes(label),
    );
  await wait(() => !!find("載入演練資料") || !!find("DEMO-101"));
  find("載入演練資料")?.click();
  await wait(() => !!find("DEMO-101")?.innerText.includes("已查證"));
  find("DEMO-101")!.click();
  await wait(() => document.body.innerText.includes("SOP-STAGE-7"));
  find("個人獨立查證")!.click();
  await wait(
    () => !!find("開始調查") || document.body.innerText.includes("personal-1"),
  );
  find("開始調查")?.click();
  if (!document.body.innerText.includes("先核對取樣鏈路")) {
    await wait(() => document.body.innerText.includes("串流模擬"));
    await wait(
      () =>
        document.body.innerText.includes("▌") &&
        document.body.innerText.includes("monitor.read"),
    );
  }
  await wait(() => document.body.innerText.includes("先核對取樣鏈路"));
  await wait(() => document.body.innerText.includes("補查"));
  if (await call<boolean>("test_feedback")) {
    const data = await call<Board>("action", { op: "read", id: "", value: "" });
    if (!data.config.feedback)
      await call("action", { op: "feedback", id: "", value: "" });
    find("歷史與評估")!.click();
    await wait(
      () =>
        document.body.innerText.includes("comparison") &&
        document.body.innerText.includes("待回傳 0"),
    );
  }
  await call("smoke_done");
});

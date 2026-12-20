import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, PackageCheck, RefreshCw } from "lucide-react";
import type { Board } from "./main";
import "./updates.css";

type Release = {version: string; title: string; changes: string[]};
type Info = {releases: Release[]; platform: string; configured: boolean; automatic: boolean};
type Status =
  | {state: "loading" | "unconfigured" | "idle" | "checking" | "latest"}
  | {state: "available" | "later" | "installing"; release: Release}
  | {state: "opened" | "error"; message: string};

const invoke = window.__TAURI__.core.invoke;
const sixHours = 6 * 60 * 60 * 1000;

// Keep the single in-flight request and the user's choice across page changes.
// The desktop host selects the source and installer. Only a version leaves the UI.
export function useUpdates() {
  const [info, setInfo] = useState<Info>();
  const [status, setStatus] = useState<Status>({state: "loading"});
  const pending = useRef(false);
  const deferred = useRef("");

  const check = useCallback(async (readInfo: boolean, automatic: boolean) => {
    if (pending.current) return;
    pending.current = true;
    try {
      if (readInfo) {
        setStatus({state: "loading"});
        const local = await invoke<Info>("update_info");
        setInfo(local);
        if (!local.configured || (automatic && !local.automatic)) {
          setStatus({state: local.configured ? "idle" : "unconfigured"});
          return;
        }
      }
      setStatus({state: "checking"});
      const release = await invoke<Release | null>("check_update");
      if (!automatic || release?.version !== deferred.current) deferred.current = "";
      setStatus(release
        ? {state: deferred.current ? "later" : "available", release}
        : {state: "latest"});
    } catch (error) {
      setStatus({state: "error", message: "無法檢查更新。" + String(error)});
    } finally {
      pending.current = false;
    }
  }, []);

  useEffect(() => { void check(true, true); }, [check]);
  const periodic = info?.configured && info.automatic && status.state !== "opened";
  useEffect(() => {
    if (!periodic) return;
    const timer = setInterval(() => void check(false, true), sixHours);
    return () => clearInterval(timer);
  }, [check, periodic]);

  function defer(later: boolean) {
    if (pending.current || (status.state !== "available" && status.state !== "later")) return;
    deferred.current = later ? status.release.version : "";
    setStatus({state: later ? "later" : "available", release: status.release});
  }

  async function install() {
    if (pending.current || status.state !== "available") return;
    pending.current = true;
    setStatus({state: "installing", release: status.release});
    try {
      const message = await invoke<string>("install_update", {version: status.release.version});
      setStatus({state: "opened", message});
    } catch (error) {
      setStatus({state: "error", message: "無法安裝更新。" + String(error)});
    } finally {
      pending.current = false;
    }
  }

  return {info, status, check: () => check(!info, false), defer, install};
}

type Updates = ReturnType<typeof useUpdates>;

export function UpdateBadge({updates}: {updates: Updates}) {
  const {status, info} = updates;
  const version = "release" in status ? status.release.version : "";
  const current = info?.releases[0]?.version;
  if (!current) return null;
  return <small className="updateBadge" data-update-badge={version}>
    {status.state === "installing" ? "安裝中" : version ? "有新版" : "v" + current}
  </small>;
}

function Notes({release, kind}: {release: Release; kind: "current" | "available" | "previous"}) {
  return <div data-release={kind} data-version={release.version}>
    <h3><span>v{release.version}</span>{release.title}</h3>
    <ul>{release.changes.map((change, i) => <li key={i}>{change}</li>)}</ul>
  </div>;
}

function description(status: Status) {
  switch (status.state) {
    case "loading": return "正在讀取版本說明…";
    case "unconfigured": return "尚未設定更新來源。請洽管理員設定，或先在下方查看版本說明。";
    case "idle": return "按「檢查更新」後，如有新版會在背景下載及驗證。";
    case "checking": return "正在檢查更新。如有新版，會在背景下載及驗證，完成後再由你選擇安裝時間。";
    case "latest": return "目前已是最新版本。";
    case "available": return "新版已下載並通過驗證，等待安裝。";
    case "later": return "v" + status.release.version + " 已準備好，可以稍後安裝。";
    case "installing": return "正在安裝更新，請保持程式開啟。";
    case "opened":
    case "error": return status.message;
  }
}

export function UpdateCenter({updates, board, nativeRunning}: {updates: Updates; board: Board; nativeRunning: boolean}) {
  const {info, status, check, defer, install} = updates;
  const {state} = status;
  const [current, ...history] = info?.releases ?? [];
  const loading = state === "checking" || state === "loading" || state === "installing";
  const offer = status.state === "available" || status.state === "installing" ? status.release : null;
  const busy = offer && (nativeRunning || !!board.model.question || !!board.model.queued.length || !!board.model.executing ||
    Object.values(board.cases).some(c => Object.values(c.sessions).some(s => s.state === "running")));

  return <section className="updateCenter" aria-labelledby="updates-title" data-update-state={state}>
    <div className="updateRow">
      <div>
        <h2 id="updates-title">應用程式更新</h2>
        {current && <small>目前執行版本 v{current.version} · {info?.platform}</small>}
      </div>
      <button type="button" data-action="check-update" onClick={check}
        disabled={loading || state === "unconfigured" || state === "opened"}>
        <RefreshCw size={14} aria-hidden="true"/>
        {state === "checking" ? "檢查中…" : state === "error" ? "重新檢查" : "檢查更新"}
      </button>
    </div>
    <div className="updateRow updateStatus">
      <span role="status" aria-live="polite">
        {(state === "latest" || state === "available") && <CheckCircle2 size={15} aria-hidden="true"/>}
        {description(status)}
      </span>
      {state === "later" && <button type="button" data-action="show-update" onClick={() => defer(false)}>查看新版</button>}
    </div>
    {offer && <div className="updateOffer">
      <Notes release={offer} kind="available"/>
      <p id="installer-hint">{state === "installing"
        ? "如有系統提示，請依畫面指示完成安裝。程式不會自動重啟。"
        : busy
        ? "仍有查證或提問待完成，請稍後再安裝。"
        : "安裝後需自行重開程式才會套用新版。未送出的草稿只留在本視窗，結束前請先複製保存。"}</p>
      <div className="updateRow">
        <button type="button" className="primary" data-action="install-update"
          disabled={loading || !!busy} onClick={install} aria-describedby="installer-hint">
          <PackageCheck size={15} aria-hidden="true"/>
          {state === "installing" ? "正在安裝…" : "安裝更新"}
        </button>
        <button type="button" data-action="defer-update" disabled={loading} onClick={() => defer(true)}>稍後</button>
      </div>
    </div>}
    {info?.configured && info.automatic && <small className="updateSchedule">
      啟動時及每 6 小時自動檢查，有新版時在背景下載。按「安裝更新」後才會安裝。
    </small>}
    {current && <div className="updateNotes">
      <h2>版本說明</h2>
      <Notes release={current} kind="current"/>
      {history.length > 0 && <details data-release-history="">
        <summary>查看先前版本</summary>
        {history.map(item => <Notes key={item.version} release={item} kind="previous"/>)}
      </details>}
    </div>}
  </section>;
}

import React, {useEffect, useRef, useState} from "react";
type Snapshot = {enabled: boolean; runs: unknown[]};
const readError = "無法讀取安全診斷，請重試。";
const invoke = window.__TAURI__.core.invoke;
export function SafeDiagnostics({advanced}: {advanced: boolean}) {
  const [data,setData] = useState<Snapshot>();
  const [status,setStatus] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const [changing, setChanging] = useState(false);
  // A failed read is not an acknowledgement that diagnostics are off.
  const disabled = data?.enabled === false;
  useEffect(() => {
    if (disabled || changing) return;
    let active = true, pending = false;
    async function read() {
      if (pending) return;
      pending = true;
      try {
        const snapshot = await invoke<Snapshot>("safe_diagnostics", {enabled:null});
        if (active) {
          setData(snapshot);
          setStatus(old => old === readError ? "" : old);
        }
      } catch {
        if (active) setStatus(readError);
      } finally { pending = false; }
    }
    void read();
    const timer = setInterval(read, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [disabled, changing]);
  async function toggle(enabled: boolean) {
    setChanging(true);
    setStatus("");
    try { setData(await invoke<Snapshot>("safe_diagnostics", {enabled})); }
    catch { setData(undefined); setStatus(readError); }
    finally { setChanging(false); }
  }
  const text = data ? JSON.stringify(data,null,2) : "";
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setStatus("已複製安全診斷"); }
    catch { area.current?.focus(); area.current?.select(); setStatus("請按 Command+C 或 Ctrl+C 複製已選取的診斷"); }
  };
  return <section className="displaySettings" data-safe-diagnostics>
    <h2>安全診斷</h2>
    <label>記錄本次啟動的查案診斷<input type="checkbox" data-diagnostics-toggle disabled={changing || !data} checked={!!data?.enabled} onChange={e=>void toggle(e.currentTarget.checked)}/></label>
    <p>排查問題時才需開啟。紀錄只留在本機，不含工單或來源內容。關閉診斷或退出程式就會清除紀錄。</p>
    <div hidden={!advanced && !data?.enabled}>
      <p>開啟後，回到案件按「重新查證」。最多保留最近 20 次的隨機 run ID、階段、狀態、原因碼、耗時、欄位路徑和規則編號。</p>
      <small>first_failure 是最早觀察到的失敗。skipped 表示未觀察或未採用，無法據此判斷來源是否正常。耗時從首次觀察階段起算。</small>
      <p>jira_read 清單讀取 · current_read 本案工具 · history 歷史回饋 · sop 手冊 · model_wait 模型等待 · validation 來源驗證 · evidence 引文與回覆檢查 · output 結果範圍 · delivery 本機保存</p>
      <button data-diagnostics-copy disabled={!data || changing} onClick={()=>void copy()}>複製安全診斷</button>
      <textarea ref={area} data-diagnostics-text readOnly aria-label="安全診斷內容" value={text} rows={12} style={{width:"100%"}}/>
    </div>
    <p role="status" data-diagnostics-status>{status}</p>
  </section>;
}

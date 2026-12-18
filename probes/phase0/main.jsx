import React from "react";
import {createRoot} from "react-dom/client";

function Probe() {
  const [status, setStatus] = React.useState("正在讀取 SQLite…");
  React.useEffect(() => {
    const {invoke} = window.__TAURI__.core;
    invoke("probe").then(count => {
      setStatus("已開啟 " + count + " 次");
      return invoke("confirm", {count});
    }).catch(error => setStatus(String(error)));
  }, []);
  return <main><h1>ADE · Phase 0</h1><p>React → Tauri → Rust → SQLite</p><output>{status}</output></main>;
}
createRoot(document.getElementById("root")).render(<Probe />);

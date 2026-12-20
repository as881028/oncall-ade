import React, {useState} from "react";
import {ExternalLink} from "lucide-react";
import type {Board, Item} from "./main";
import {companyAssignments} from "./companyAssignments";

// This button belongs to a live assignment, never to a link from a model,
// Markdown, clipboard text, another agent or an archived answer.
export function JiraTicket({b, c}: {b:Board; c:Item}) {
  if (!b.can_open_jira || !companyAssignments(b)?.ready || b.cases[c.id] !== c ||
      c.assignee !== "demo" || c.signal?.origin !== "Jira" || c.unlisted || c.closed ||
      c.alert || !c.source_version) return null;
  return <OpenTicket key={[c.id, c.opened, c.source_version].join("/")}
    id={c.id} opened={c.opened} version={c.source_version}/>;
}

function OpenTicket({id, opened, version}: {id:string; opened:number; version:string}) {
  const [status, setStatus] = useState<"idle" | "pending" | "requested" | "failed">("idle");
  async function open() {
    setStatus("pending");
    try {
      await window.__TAURI__.core.invoke("open_jira_ticket", {id, opened, version});
      setStatus("requested");
    } catch {
      setStatus("failed");
    }
  }
  return <span className="jiraEntry">
    <button type="button" data-jira={id} data-state={status} disabled={status === "pending"}
      aria-label={"在瀏覽器開啟 Jira Ticket " + id} title="在瀏覽器核對原案，不會送出回覆或登記跟進"
      onClick={open}><ExternalLink size={13} aria-hidden="true"/>開啟 Jira</button>
    {status === "failed" && <small role="alert">無法開啟，請核對清單或到 Jira 查詢 {id}。</small>}
    {status === "requested" && <small role="status">已請瀏覽器開啟 {id}，請核對原案。</small>}
  </span>;
}

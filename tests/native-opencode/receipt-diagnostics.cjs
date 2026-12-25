// Synthetic desktop fixtures only. A failed launch may contain many tickets.
// The latest upstream turn is an observation, not a verdict on the failed one.
const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");

function read(home, inspect) {
  try {
    const db = new DatabaseSync(join(home, ".local/share/opencode/opencode.db"), {readOnly:true});
    try { return inspect(db); } finally { db.close(); }
  } catch {
    return null; // No error text, paths or upstream payloads in test logs.
  }
}

function latestTurn(db, after) {
  const user = db.prepare(`
    SELECT rowid, id, session_id, count(*) OVER () AS users
    FROM message WHERE rowid > ? AND json_extract(data,'$.role') = 'user'
    ORDER BY rowid DESC LIMIT 1`).get(after);
  if (!user) return {users:0};
  // Examine only the latest row. Never search backwards for a successful turn.
  const assistant = db.prepare(`
    SELECT id, session_id, json_extract(data,'$.parentID') AS parent,
           json_extract(data,'$.role') AS role, json_extract(data,'$.finish') AS finish,
           json_extract(data,'$.time.completed') AS ended
    FROM message WHERE rowid > ? ORDER BY rowid DESC LIMIT 1`).get(user.rowid);
  if (!user.id || !user.session_id || assistant?.role !== "assistant" ||
      assistant.session_id !== user.session_id || assistant.parent !== user.id) {
    return {users:user.users, bound:false};
  }
  const text = db.prepare(`
    SELECT 1 FROM part WHERE session_id = ? AND message_id = ?
      AND json_extract(data,'$.type') = 'text' AND json_type(data,'$.text') = 'text'
      AND json_extract(data,'$.text') <> '' AND json_extract(data,'$.ignored') IS NOT 1
      AND json_extract(data,'$.synthetic') IS NOT 1 LIMIT 1`).get(user.session_id, assistant.id);
  return {users:user.users, bound:true, completed:Number.isFinite(assistant.ended),
    toolStep:["tool-calls","tool_calls"].includes(assistant.finish), hasText:!!text};
}

exports.watchLaunch = (home, started, completed) => {
  const starts = started.length, ends = completed.length;
  // Skip the CLI baseline and all prior launches, including a previous process
  // that used the same test workspace before a restart.
  const after = read(home, db => db.prepare("SELECT coalesce(max(rowid),0) AS n FROM message").get().n);
  return () => {
    const latestUpstream = after === null ? null : read(home, db => latestTurn(db, after));
    console.error("FIXTURE_RECEIPT=" + JSON.stringify({
      launchTicketStarts:started.length-starts, launchTicketEnds:completed.length-ends, latestUpstream,
    }));
  };
};

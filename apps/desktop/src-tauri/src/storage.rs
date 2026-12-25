use crate::domain::{Board, Case};
use rusqlite::{params, Connection, Transaction};
use serde_json::Value;
use std::path::Path;
type ResultDb<T> = Result<T, Box<dyn std::error::Error>>;

const SCHEMA:&str="
CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL);
INSERT OR IGNORE INTO workspace VALUES(1,'{}');
CREATE TABLE IF NOT EXISTS investigations(id INTEGER PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS opencode_replies(k TEXT PRIMARY KEY, body TEXT NOT NULL);
INSERT OR IGNORE INTO investigations VALUES(1,'{}');
CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY,entry TEXT);
CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY, closed INTEGER,updated INTEGER,body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS case_status ON cases(closed,updated DESC);
CREATE TABLE IF NOT EXISTS outbox(k TEXT PRIMARY KEY,id TEXT,body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pending_case ON outbox(id);
CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT,k TEXT,id TEXT,kind TEXT,body TEXT NOT NULL,UNIQUE(owner,k));
CREATE INDEX IF NOT EXISTS history_case ON history(id,seq DESC);
PRAGMA user_version=3;";

pub fn load(path: &Path) -> Result<Board, String> {
    read(path).map_err(|e| e.to_string())
}
fn read(path: &Path) -> ResultDb<Board> {
    let mut db = Connection::open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Keep the workspace (and any SQLite journal) private to this user.
        let mut permissions = std::fs::metadata(path)?.permissions();
        if permissions.mode() & 0o077 != 0 {
            permissions.set_mode(permissions.mode() & !0o077);
            std::fs::set_permissions(path, permissions)?;
        }
    }
    let tx = db.transaction()?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > 3 {
        return Err("資料庫版本過新，停止寫入".into());
    }
    tx.execute_batch(SCHEMA)?;
    let raw: String = tx.query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))?;
    let mut b: Board = serde_json::from_str(&raw)?;
    let investigations: String =
        tx.query_row("SELECT data FROM investigations WHERE id=1", [], |r| {
            r.get(0)
        })?;
    b.investigations = serde_json::from_str(&investigations)?;
    {
        let mut q = tx.prepare("SELECT k,body FROM opencode_replies")?;
        for item in q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (key, body) = item?;
            let mut saved: crate::model::final_text::Saved = serde_json::from_str(&body)?;
            saved.restored = true;
            b.saved_replies.insert(key, std::sync::Arc::new(saved));
        }
    }
    crate::model::control::restore_case_status(&mut b.agent);
    if version < 3 {
        // The old snapshot is replaced only if ALL migrations commit together.
        write(&tx, &mut b, None)?;
    } else {
        let mut q = tx.prepare("SELECT body FROM cases")?;
        for row in q.query_map([], |r| r.get::<_, String>(0))? {
            let c: Case = serde_json::from_str(&row?)?;
            b.cases.insert(c.id.clone(), c);
        }
        let mut q = tx.prepare("SELECT body FROM outbox ORDER BY rowid")?;
        for row in q.query_map([], |r| r.get::<_, String>(0))? {
            b.pending.push(serde_json::from_str(&row?)?)
        }
    }
    tx.commit()?;
    b.history = page(&db, None, None)?;
    b.interrupt();
    Ok(b)
}

fn page(db: &Connection, before: Option<i64>, id: Option<&str>) -> ResultDb<Vec<Value>> {
    let sql = if id.is_some() {
        "SELECT seq,body FROM history WHERE seq<?1 AND id=?2 ORDER BY seq DESC LIMIT 50"
    } else {
        "SELECT seq,body FROM history WHERE seq<?1 AND ?2 IS NULL ORDER BY seq DESC LIMIT 50"
    };
    let mut stmt = db.prepare(sql)?;
    let mut items = vec![];
    for row in stmt.query_map(params![before.unwrap_or(i64::MAX), id], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
    })? {
        let (seq, body) = row?;
        let mut v: Value = serde_json::from_str(&body)?;
        v["local_seq"] = seq.into();
        items.push(v)
    }
    Ok(items)
}
pub fn history(path: &Path, before: Option<i64>, id: Option<&str>) -> Result<Vec<Value>, String> {
    let db = Connection::open(path).map_err(|e| e.to_string())?;
    page(&db, before, id).map_err(|e| e.to_string())
}
fn write(tx: &Transaction, b: &mut Board, old: Option<&Board>) -> ResultDb<()> {
    // Same transaction as the owning message or Ticket. No raw text enters
    // the other tables, even when an automatic investigation is retried.
    if let Some(old) = old {
        for key in old
            .saved_replies
            .keys()
            .filter(|k| !b.saved_replies.contains_key(*k))
        {
            tx.execute("DELETE FROM opencode_replies WHERE k=?", [key])?;
        }
    } else {
        let mut q = tx.prepare("SELECT k FROM opencode_replies")?;
        let keys = q
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        for key in keys {
            if !b.saved_replies.contains_key(&key) {
                tx.execute("DELETE FROM opencode_replies WHERE k=?", [key])?;
            }
        }
    }
    for (key, reply) in &b.saved_replies {
        if old
            .and_then(|o| o.saved_replies.get(key))
            .is_some_and(|a| std::sync::Arc::ptr_eq(a, reply))
        {
            continue;
        }
        tx.execute(
            "INSERT INTO opencode_replies(k,body) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET body=excluded.body WHERE opencode_replies.body<>excluded.body",
            params![key, serde_json::to_string(reply.as_ref())?],
        )?;
    }
    if old.is_none_or(|o| o.investigations != b.investigations) {
        tx.execute(
            "UPDATE investigations SET data=? WHERE id=1",
            [serde_json::to_string(&b.investigations)?],
        )?;
    }
    for entry in &b.audit {
        tx.execute("INSERT INTO audit(entry) VALUES(?)", [entry])?;
    }
    b.journal.append(&mut b.audit);
    if b.journal.len() > 30 {
        b.journal.drain(..b.journal.len() - 30);
    }
    let mut cases=tx.prepare("INSERT INTO cases VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET closed=excluded.closed,updated=excluded.updated,body=excluded.body WHERE cases.body<>excluded.body")?;
    for c in b.cases.values() {
        if old.and_then(|o| o.cases.get(&c.id)) == Some(c) {
            continue;
        }
        cases.execute(params![
            c.id,
            c.closed,
            c.updated,
            serde_json::to_string(c)?
        ])?;
    }
    // A complete company inventory can withdraw an assignment. This is
    // neither a local closure nor a request to purge the audit history.
    if let Some(previous) = old.filter(|_| b.model.company && b.assignments.is_some()) {
        for c in previous
            .cases
            .values()
            .chain(previous.unconfirmed.cases.values())
            .filter(|c| {
                !c.alert && !b.cases.contains_key(&c.id) && !b.unconfirmed.cases.contains_key(&c.id)
            })
        {
            tx.execute("DELETE FROM cases WHERE id=?", [&c.id])?;
        }
    }
    for id in &b.cleared {
        if old.is_some_and(|o| o.cleared.contains(id)) {
            continue;
        }
        tx.execute("DELETE FROM cases WHERE id=?", [id])?;
        tx.execute("DELETE FROM history WHERE id=?", [id])?;
    }
    if old.is_none_or(|o| o.pending != b.pending) {
        let keys: std::collections::HashSet<_> =
            b.pending.iter().map(|v| v["key"].as_str()).collect();
        if let Some(o) = old {
            for v in &o.pending {
                if !keys.contains(&v["key"].as_str()) {
                    tx.execute("DELETE FROM outbox WHERE k=?", [v["key"].as_str()])?;
                }
            }
        }
        let mut stmt = tx.prepare("INSERT OR IGNORE INTO outbox VALUES(?,?,?)")?;
        for v in &b.pending {
            stmt.execute(params![
                v["key"].as_str().ok_or("缺少回傳識別碼")?,
                v["id"].as_str(),
                v.to_string()
            ])?;
        }
    }
    if old.is_none_or(|o| o.history != b.history) {
        let mut stmt =
            tx.prepare("INSERT OR IGNORE INTO history(owner,k,id,kind,body) VALUES(?,?,?,?,?)")?;
        for v in b.history.iter().filter(|v| v.get("local_seq").is_none()) {
            stmt.execute(params![
                v["owner"].as_str().unwrap_or("demo"),
                v["key"].as_str().ok_or("缺少歷史識別碼")?,
                v["id"].as_str(),
                v["kind"].as_str(),
                v.to_string()
            ])?;
        }
        b.history = page(tx, None, None)?;
    }
    // Keep only preferences, counters and bounded overview data in the singleton row.
    let cases = std::mem::take(&mut b.cases);
    let pending = std::mem::take(&mut b.pending);
    let history = std::mem::take(&mut b.history);
    // Worker state, previews and queued questions are live only. Keep the queue empty on
    // disk so older clients that expect an array of strings can still load it.
    let preview = b.model.progress.take();
    let executing = b.model.executing.take();
    let requested = b.model.requested.take();
    let links = b.model.question_links.take();
    let answer_comments = std::mem::take(&mut b.model.answer_comments);
    let queued = std::mem::take(&mut b.model.queued);
    let data = if b.unconfirmed.cases.is_empty() {
        serde_json::to_string(b)
    } else {
        // Preserve local conversation history while it is hidden at startup.
        // The original case rows stay in SQLite until the first authoritative poll.
        let mut snapshot = b.clone();
        crate::model::company::assigned::restore_overview(&mut snapshot);
        serde_json::to_string(&snapshot)
    };
    b.model.queued = queued;
    b.model.progress = preview;
    b.model.executing = executing;
    b.model.requested = requested;
    b.model.question_links = links;
    b.model.answer_comments = answer_comments;
    b.cases = cases;
    b.pending = pending;
    b.history = history;
    tx.execute("UPDATE workspace SET data=? WHERE id=1", [data?])?;
    Ok(())
}
pub fn save(path: &Path, b: &mut Board, old: Option<&Board>) -> Result<(), String> {
    let result = (|| -> ResultDb<()> {
        let mut db = Connection::open(path)?;
        let tx = db.transaction()?;
        write(&tx, b, old)?;
        tx.commit()?;
        Ok(())
    })();
    result.map_err(|e| e.to_string())
}

#[test]
fn queued_positions_stay_live_without_changing_the_legacy_snapshot_format() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch(SCHEMA).unwrap();
    let mut board = Board::default();
    board.config.onboarded = true;
    crate::model::prepare(&mut board, 10_000);
    crate::model::ask(&mut board, "第一個問題", 10_001).unwrap();
    crate::model::ask(&mut board, "稍後才處理的問題", 10_002).unwrap();
    let live = serde_json::to_value(&board.model).unwrap();
    let tx = db.transaction().unwrap();
    write(&tx, &mut board, None).unwrap();
    let raw: String = tx
        .query_row("SELECT data FROM workspace", [], |row| row.get(0))
        .unwrap();
    let snapshot: Value = serde_json::from_str(&raw).unwrap();
    let queued: Vec<String> = serde_json::from_value(snapshot["model"]["queued"].clone()).unwrap();
    assert!(queued.is_empty() && !raw.contains("稍後才處理的問題"));
    assert_eq!(snapshot["model"]["question"], "第一個問題");
    assert_eq!(live["queued"][0]["sent"]["time"], 10_002);
    assert_eq!(serde_json::to_value(&board.model).unwrap(), live);
}

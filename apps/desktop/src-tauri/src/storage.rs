use crate::domain::Board;
use rusqlite::Connection;
use std::path::Path;

pub fn load(path: &Path) -> Result<Board, String> {
    let db = Connection::open(path).map_err(|e| e.to_string())?;
    let version: i64 = db
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if version > 2 {
        return Err("資料庫版本過新，停止寫入".into());
    }
    db.execute_batch(
        "BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
 INSERT OR IGNORE INTO workspace VALUES(1,'{}');
 CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY,entry TEXT);
 PRAGMA user_version=2; COMMIT;",
    )
    .map_err(|e| e.to_string())?;
    let raw: String = db
        .query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let mut state: Board = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    state.interrupt();
    Ok(state)
}
pub fn save(path: &Path, b: &mut Board) -> Result<(), String> {
    let mut db = Connection::open(path).map_err(|e| e.to_string())?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    for entry in &b.audit {
        tx.execute("INSERT INTO audit(entry) VALUES(?)", [entry])
            .map_err(|e| e.to_string())?;
    }
    b.journal.extend(b.audit.drain(..));
    if b.journal.len() > 30 {
        b.journal.drain(..b.journal.len() - 30);
    }
    tx.execute(
        "UPDATE workspace SET data=? WHERE id=1",
        [serde_json::to_string(b).map_err(|e| e.to_string())?],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

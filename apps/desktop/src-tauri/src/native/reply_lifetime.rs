//! Revocable, memory-only lifetime for existing transient chat replies. This
//! grants no output permission and holds no config, account or credential values.
use sha2::{Digest, Sha256};
use std::os::unix::fs::MetadataExt;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};

#[derive(Default)]
pub(super) struct Context {
    revision: AtomicU64,
    request: AtomicU64,
    closed: AtomicBool,
    observed: Mutex<Option<[u8; 32]>>,
    process: Mutex<Option<std::sync::Weak<Mutex<Option<std::process::Child>>>>>,
}
impl Context {
    pub(super) fn watch(&self, child: &Arc<Mutex<Option<std::process::Child>>>) {
        *self.process.lock().unwrap_or_else(|e| e.into_inner()) = Some(Arc::downgrade(child));
    }
    fn running(&self) -> bool {
        let Ok(process) = self.process.lock() else {
            return false;
        };
        let Some(weak) = process.as_ref() else {
            return cfg!(test);
        };
        let Some(child) = weak.upgrade() else {
            return false;
        };
        let Ok(mut guard) = child.lock() else {
            return false;
        };
        guard
            .as_mut()
            .is_some_and(|c| matches!(c.try_wait(), Ok(None)))
    }

    // Already-read runtime configuration/provider metadata is reduced to an
    // opaque change detector. Never serialize it or expose it to diagnostics.
    pub(super) fn observe(&self, value: &serde_json::Value) {
        let digest: [u8; 32] = Sha256::digest(value.to_string()).into();
        let mut old = self.observed.lock().unwrap_or_else(|e| e.into_inner());
        if old.as_ref() != Some(&digest) {
            self.advance();
            *old = Some(digest);
        }
    }
    pub(super) fn advance(&self) {
        self.revision.fetch_add(1, Ordering::SeqCst);
    }
    pub(super) fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.advance();
    }
    // Starting another job expires the transient note, not a separately
    // bound final for another case. Both still expire on identity changes.
    pub(super) fn next_request(&self) {
        self.request.fetch_add(1, Ordering::SeqCst);
    }
    pub(super) fn lease(self: &Arc<Self>, paths: Vec<PathBuf>) -> Option<Lease> {
        let files = paths
            .into_iter()
            .map(|p| stamp(&p).map(|s| (p, s)))
            .collect::<Option<Vec<_>>>()?;
        Some(Lease {
            context: self.clone(),
            revision: self.revision.load(Ordering::SeqCst),
            request: Some(self.request.load(Ordering::SeqCst)),
            files,
            revoked: Arc::new(AtomicBool::new(false)),
        })
    }
}
// Metadata only: detect file creation, replacement, edit and removal without
// reading the operator's account/auth files or retaining their values.
type Stamp = Option<(u64, u64, u64, i64, i64, i64, i64)>;
fn stamp(path: &PathBuf) -> Option<Stamp> {
    match std::fs::metadata(path) {
        Ok(m) => Some(Some((
            m.dev(),
            m.ino(),
            m.len(),
            m.mtime(),
            m.mtime_nsec(),
            m.ctime(),
            m.ctime_nsec(),
        ))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(None),
        Err(_) => None,
    }
}
#[derive(Clone)]
pub(crate) struct Lease {
    context: Arc<Context>,
    revision: u64,
    request: Option<u64>,
    files: Vec<(PathBuf, Stamp)>,
    revoked: Arc<AtomicBool>,
}
impl PartialEq for Lease {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.context, &other.context)
            && self.revision == other.revision
            && self.request == other.request
            && self.files == other.files
            && Arc::ptr_eq(&self.revoked, &other.revoked)
    }
}
impl Lease {
    pub(super) fn for_final(mut self) -> Self {
        self.request = None;
        self.revoked = Arc::new(AtomicBool::new(false));
        self
    }
    pub(crate) fn revoke(&self) {
        self.revoked.store(true, Ordering::SeqCst);
    }
    pub(crate) fn current(&self) -> bool {
        let valid = self.context.running()
            && !self.revoked.load(Ordering::SeqCst)
            && !self.context.closed.load(Ordering::SeqCst)
            && self.context.revision.load(Ordering::SeqCst) == self.revision
            && self
                .request
                .is_none_or(|n| self.context.request.load(Ordering::SeqCst) == n)
            && self.files.iter().all(|(p, s)| stamp(p).as_ref() == Some(s));
        if !valid {
            self.revoked.store(true, Ordering::SeqCst);
        }
        valid
    }
    #[cfg(test)]
    pub(crate) fn fixture() -> Self {
        Arc::new(Context::default()).lease(Vec::new()).unwrap()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changed_identity_destination_model_and_session_cannot_restore_old_lease() {
        for field in ["identity", "destination", "model", "session"] {
            let c = Arc::new(Context::default());
            c.observe(&serde_json::json!({(field):"first"}));
            let lease = c.lease(vec![]).unwrap();
            assert!(lease.current());
            c.observe(&serde_json::json!({(field):"second"}));
            assert!(!lease.current());
            c.observe(&serde_json::json!({(field):"first"}));
            assert!(!lease.current());
            let next = c.lease(vec![]).unwrap();
            assert!(next.current());
            c.close();
            assert!(!next.current());
        }
    }
    #[test]
    fn independent_final_survives_other_jobs_but_expires_on_identity_change() {
        let c = Arc::new(Context::default());
        let note = c.lease(vec![]).unwrap();
        let text = note.clone().for_final();
        c.next_request();
        assert!(!note.current());
        assert!(text.current());
        c.advance();
        assert!(!text.current());
    }
    #[test]
    fn exited_runtime_cannot_keep_a_reply_current() {
        let c = Arc::new(Context::default());
        let child = Arc::new(Mutex::new(Some(
            std::process::Command::new("/usr/bin/true").spawn().unwrap(),
        )));
        c.watch(&child);
        let lease = c.lease(vec![]).unwrap();
        child.lock().unwrap().as_mut().unwrap().wait().unwrap();
        assert!(!lease.current());
    }
    #[test]
    fn account_file_changes_are_sticky_without_reading_contents() {
        let p = std::env::temp_dir().join(format!("ade-reply-lifetime-{}", std::process::id()));
        let c = Arc::new(Context::default());
        let lease = c.lease(vec![p.clone()]).unwrap();
        assert!(lease.current());
        std::fs::write(&p, b"synthetic account generation").unwrap();
        assert!(!lease.current());
        std::fs::remove_file(&p).unwrap();
        assert!(!lease.current());
    }
}

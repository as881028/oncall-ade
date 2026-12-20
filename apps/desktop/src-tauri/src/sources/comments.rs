//! Explicit, transient reads. No workspace action, history entry or model job.
use super::{fetch, issue_page, Failure, Workspace};
use crate::{
    domain::Board,
    unified::{Activity, ReplyComment, Ticket},
    App,
};
use serde_json::Value;
use std::{
    sync::{Arc, Mutex},
    time::Instant,
};

const STALE: &str = "工單或來源已變動，請回原單確認。";
const UNAVAILABLE: &str = "目前無法核對這則公開留言，請至來源確認。";
const LIMITED: &str = "來源暫時限制讀取，請稍後再試。";

// A provider supplies a verified ticket and one public body. Only the host
// selects the account, endpoint and case, never the webview or the model.
trait CommentSource: Send + Sync {
    fn read(&self, id: &str) -> Result<(Ticket, String), &'static str>;
}

pub struct Reader(Option<Arc<dyn CommentSource>>);
impl Reader {
    pub fn new(workspace: Option<&Workspace>) -> Self {
        Self(workspace.map(|w| {
            Arc::new(Lab {
                service: w.service,
                auth: w.jira_auth.clone(),
                resume: Mutex::new(Instant::now()),
            }) as Arc<dyn CommentSource>
        }))
    }
}

struct Lab {
    service: u16,
    auth: String,
    resume: Mutex<Instant>,
}
impl CommentSource for Lab {
    fn read(&self, id: &str) -> Result<(Ticket, String), &'static str> {
        if !id
            .strip_prefix("LAB-")
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|v| v.is_ascii_digit()))
        {
            return Err(UNAVAILABLE);
        }
        // A second click must not queue another read behind an old preview.
        let mut resume = self.resume.try_lock().map_err(|_| LIMITED)?;
        if Instant::now() < *resume {
            return Err(LIMITED);
        }
        let path = format!("oncall/jira/{id}/public-comment");
        match fetch(&crate::kuma::client(), self.service, &path, &self.auth) {
            Ok(raw) => parse(&raw).ok_or(UNAVAILABLE),
            Err(Failure::Limited(wait)) => {
                *resume = Instant::now() + wait;
                Err(LIMITED)
            }
            Err(_) => Err(UNAVAILABLE),
        }
    }
}

fn parse(raw: &str) -> Option<(Ticket, String)> {
    let mut page: Value = serde_json::from_str(raw).ok()?;
    let [issue] = page.get_mut("issues")?.as_array_mut()?.as_mut_slice() else {
        return None;
    };
    let events = issue
        .get_mut("oncallActivity")?
        .get_mut("events")?
        .as_array_mut()?;
    let mut body = None;
    for (i, event) in events.iter_mut().enumerate() {
        if let Some(value) = event.as_object_mut()?.remove("body") {
            if body.is_some() {
                return None;
            }
            let Value::String(text) = value else {
                return None;
            };
            body = Some((i, text));
        }
    }
    // Validate the complete activity with exactly the same rules as polling.
    let (i, text) = body?;
    let (ticket, latest) = issue_page(&page)?.pop()?;
    (latest == Some(i)).then_some((ticket, text))
}

fn available(b: &Board, t: u64) -> bool {
    b.unified
        && !b.model.company
        && b.model.enabled
        && !b.model.awaiting_poll
        && !crate::review::source_gap(b, t)
}

// A source can recover or the same ticket can return between two UI polls.
// Issue a new generation when access resumes, even for an identical snapshot.
pub(crate) fn reconcile(before: &Board, after: &mut Board, t: u64, restart: bool) {
    if !before.unified && !after.unified {
        return;
    }
    let ready = available(after, t);
    let continuous = !restart && available(before, t);
    for (id, c) in &mut after.cases {
        if !ready || c.reply_comment.is_none() {
            c.comment_epoch = None;
            continue;
        }
        if let Some(old) = before.cases.get(id).filter(|old| {
            continuous
                && old.comment_epoch.is_some()
                && old.reply_comment == c.reply_comment
                && old.title == c.title
                && old.service == c.service
                && old.env == c.env
                && old.signal == c.signal
        }) {
            c.comment_epoch = old.comment_epoch;
        } else {
            after.comment_epoch = after.comment_epoch.wrapping_add(1);
            c.comment_epoch = Some(after.comment_epoch);
        }
    }
}

#[derive(PartialEq)]
struct Scope {
    title: String,
    service: String,
    env: String,
    symptom: String,
    epoch: u64,
}

pub(crate) fn readable<'a>(b: &'a Board, id: &str, t: u64) -> Option<&'a crate::domain::Case> {
    let c = b.cases.get(id)?;
    let proof = c.reply_comment.as_ref()?;
    (c.id == id
        && c.comment_epoch.is_some_and(|n| n > 0)
        && available(b, t)
        && proof.current(c, t)
        && proof.at <= c.updated)
        .then_some(c)
}

fn scope(board: &Mutex<Board>, id: &str, expected: &ReplyComment) -> Result<Scope, &'static str> {
    let b = board.lock().map_err(|_| STALE)?;
    let c = readable(&b, id, crate::now()).ok_or(STALE)?;
    if c.reply_comment.as_ref() != Some(expected) {
        return Err(STALE);
    }
    Ok(Scope {
        title: c.title.clone(),
        service: c.service.clone(),
        env: c.env.clone(),
        symptom: c.signal.as_ref().ok_or(STALE)?.symptom.clone(),
        epoch: c.comment_epoch.ok_or(STALE)?,
    })
}

fn preview(
    board: &Mutex<Board>,
    source: &dyn CommentSource,
    id: &str,
    expected: &ReplyComment,
    epoch: u64,
) -> Result<String, &'static str> {
    let before = scope(board, id, expected)?;
    if before.epoch != epoch {
        return Err(STALE);
    }
    // Polling, reassignment and cancellation must continue while the GET runs.
    let (ticket, text) = source.read(id)?;
    if ticket.id != id
        || ticket.title != before.title
        || ticket.service != before.service
        || ticket.env != before.env
        || ticket.symptom != before.symptom
        || ticket.updated != expected.through
        || !matches!(ticket.activity,Activity::OtherPublic{from,at,end}
            if from==expected.from && at==expected.at && end<=crate::now())
    {
        return Err(STALE);
    }
    if text.trim().is_empty() || crate::privacy::check_text(&text).is_err() {
        return Err(UNAVAILABLE);
    }
    if scope(board, id, expected)? != before {
        return Err(STALE);
    }
    Ok(text)
}

#[tauri::command]
pub async fn preview_reply(
    state: tauri::State<'_, Arc<App>>,
    reader: tauri::State<'_, Reader>,
    id: String,
    expected: ReplyComment,
    epoch: u64,
) -> Result<String, &'static str> {
    let app = state.inner().clone();
    let source = reader.inner().0.clone().ok_or(UNAVAILABLE)?;
    tauri::async_runtime::spawn_blocking(move || {
        preview(&app.board, source.as_ref(), &id, &expected, epoch)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[cfg(test)]
mod tests;

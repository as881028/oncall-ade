//! Open the assigned Ticket in the operator's browser. The WebView supplies
//! only its displayed identity and revision, never a URL, credential or draft.
use crate::{domain::Board, model::company::assigned, App};
use std::{
    process::{Command, Stdio},
    sync::Arc,
};

const UNAVAILABLE: &str = "無法核對這張 Ticket，請更新 Jira 清單。";
const FAILED: &str = "無法開啟瀏覽器，請到 Jira 查詢這張 Ticket。";

pub(crate) fn valid_base(raw: &str) -> bool {
    let Some(rest) = raw.strip_prefix("https://") else {
        return false;
    };
    let Some((host, path)) = rest.split_once('/') else {
        return false;
    };
    if host.is_empty()
        || host.ends_with(':')
        || raw.len() > 512
        || !host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b))
    {
        return false;
    }
    let path = path.strip_suffix('/').unwrap_or(path);
    if path.rsplit('/').next() != Some("browse")
        || !path.split('/').all(|part| {
            !matches!(part, "" | "." | "..")
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-~".contains(&b))
        })
    {
        return false;
    }
    tauri::Url::parse(raw).is_ok_and(|u| u.host().is_some() && u.port() != Some(0))
}

fn configured() -> Option<&'static str> {
    crate::profile::company()?
        .assigned
        .as_ref()?
        .jira_browse_url
        .as_deref()
}

fn ready(b: &Board, t: u64) -> bool {
    b.model.enabled && b.jira_error.is_empty() && assigned::fresh(b, t)
}

pub(crate) fn available(b: &Board, t: u64) -> bool {
    configured().is_some() && ready(b, t)
}

fn destination(
    b: &Board,
    t: u64,
    base: &str,
    id: &str,
    opened: u64,
    version: &str,
) -> Result<String, &'static str> {
    let c = b.cases.get(id).ok_or(UNAVAILABLE)?;
    if !ready(b, t)
        || !valid_base(base)
        || !assigned::valid_id(id)
        || c.id != id
        || c.alert
        || c.closed
        || c.unlisted
        || c.assignee != "demo"
        || c.signal.as_ref().is_none_or(|s| s.origin != "Jira")
        || c.opened != opened
        || c.source_version != version
        || version != c.updated.to_string()
    {
        return Err(UNAVAILABLE);
    }
    Ok(format!("{}/{id}", base.trim_end_matches('/')))
}

fn browser(url: &str) -> Command {
    let opener = if cfg!(target_os = "macos") {
        "/usr/bin/open"
    } else {
        "/usr/bin/xdg-open"
    };
    let mut cmd = Command::new(opener);
    // Do not pass ADE, MCP or model credentials to a newly launched browser.
    cmd.arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .env_clear()
        .env("PATH", "/usr/bin:/bin:/usr/local/bin:/snap/bin");
    for key in [
        "HOME",
        "USER",
        "LANG",
        "LC_ALL",
        "TMPDIR",
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XAUTHORITY",
        "DBUS_SESSION_BUS_ADDRESS",
        "XDG_RUNTIME_DIR",
        "XDG_CURRENT_DESKTOP",
        "XDG_SESSION_TYPE",
        "XDG_CONFIG_HOME",
        "XDG_CONFIG_DIRS",
        "XDG_DATA_HOME",
        "XDG_DATA_DIRS",
    ] {
        if let Some(value) = std::env::var_os(key) {
            cmd.env(key, value);
        }
    }
    cmd
}

#[tauri::command]
pub(super) async fn open_jira_ticket(
    state: tauri::State<'_, Arc<App>>,
    id: String,
    opened: u64,
    version: String,
) -> Result<(), &'static str> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let url = {
            let b = app.board.lock().map_err(|_| UNAVAILABLE)?;
            destination(
                &b,
                crate::now(),
                configured().ok_or(UNAVAILABLE)?,
                &id,
                opened,
                &version,
            )?
        };
        // Desktop tests exercise the real permission and target checks without
        // handing any URL to the OS.
        if crate::testing() {
            return Ok(());
        }
        if browser(&url).status().is_ok_and(|s| s.success()) {
            Ok(())
        } else {
            Err(FAILED)
        }
    })
    .await
    .map_err(|_| FAILED)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const BASE: &str = "https://jira.example.invalid:8443/internal/browse";
    const ID: &str = "OPS-123";

    #[test]
    fn only_an_administrator_configured_https_browse_path_is_supported() {
        for path in [
            BASE,
            "https://jira.example.invalid/browse/",
            "https://jira/browse",
        ] {
            assert!(valid_base(path), "{path}");
        }
        for path in [
            "http://jira.example.invalid/browse",
            "file:///browse",
            "https:///jira.example.invalid/browse",
            "https://user@jira.example.invalid/browse",
            "https://jira.example.invalid:0/browse",
            "https://jira.example.invalid:99999/browse",
            "https://jira.example.invalid/browse?x=/browse",
            "https://jira.example.invalid/browse#fragment",
            "https://jira.example.invalid/x/../browse",
            "https://jira.example.invalid/%2e/browse",
            "https://jira.example.invalid/home",
            "https://jira.example.invalid/\\other/browse",
            "https://jira.example.invalid/browse\n",
        ] {
            assert!(!valid_base(path), "{path}");
        }
    }

    #[test]
    fn only_the_displayed_assignment_can_be_opened_without_mutating_it() {
        let mut b = Board::default();
        b.model.enabled = true;
        b.model.company = true;
        let page = json!({"structuredContent":{"workspace":"lab","complete":true,"total":1,
            "issues":[{"id":ID,"title":"原案","service":"checkout","opened":5,"updated":20,
                "severity":2,"open":true,"assigned_to_me":true}]}});
        assigned::fixture_poll(&mut b, page.clone(), "lab", 25);
        let before = b.clone();
        let valid = |board: &Board| destination(board, 25, BASE, ID, 5, "20");
        let url = valid(&b).unwrap();
        assert_eq!(url, format!("{BASE}/{ID}"));
        let cmd = browser(&url);
        assert_eq!(cmd.get_args().collect::<Vec<_>>(), [url.as_str()]);
        assert!(!cmd
            .get_envs()
            .any(|(key, _)| key.to_string_lossy().starts_with("ADE_")));
        assert!(b == before);
        assert!(!available(&b, 25));
        for (time, id, opened, revision) in [
            (116, ID, 5, "20"),
            (25, ID, 6, "20"),
            (25, ID, 5, "19"),
            (25, "OPS-12", 5, "20"),
            (25, "OPS-123?x", 5, "20"),
        ] {
            assert!(destination(&b, time, BASE, id, opened, revision).is_err());
        }
        let mut changed = page.clone();
        changed["structuredContent"]["issues"][0]["updated"] = json!(26);
        assigned::fixture_poll(&mut b, changed, "lab", 26);
        assert!(destination(&b, 26, BASE, ID, 5, "20").is_err());
        assert_eq!(
            destination(&b, 26, &format!("{BASE}/"), ID, 5, "26").unwrap(),
            url
        );
        let mut denied = page;
        denied["structuredContent"]["issues"][0]["assigned_to_me"] = json!(false);
        assigned::fixture_poll(&mut b, denied, "lab", 27);
        assert!(destination(&b, 27, BASE, ID, 5, "26").is_err());
    }
}

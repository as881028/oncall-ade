// Resolve GitLab paths here. The client never follows asset links nor
// redirects, so a private project token cannot travel to another origin.
use super::*;
use std::io::Read;
use std::os::unix::fs::PermissionsExt;

impl Config {
    fn local_http(&self) -> bool {
        let Some(rest) = self.source.strip_prefix("http://127.0.0.1:") else {
            return false;
        };
        let port = rest.split('/').next().unwrap_or("");
        port.parse::<u16>()
            .is_ok_and(|p| p != 0 && p.to_string() == port)
    }

    pub(super) fn validate_source(&self) -> Result<()> {
        if !valid_text(&self.source, 2048)
            || self.gitlab_project == Some(0)
            || self
                .token_file
                .as_ref()
                .is_some_and(|file| self.gitlab_project.is_none() || !file.is_absolute())
        {
            return Err(CONFIG.into());
        }
        if Path::new(&self.source).is_absolute() && self.gitlab_project.is_none() {
            return Ok(());
        }
        let url: ureq::http::Uri = self.source.parse().map_err(|_| CONFIG)?;
        if url.host().is_none_or(|host| host.is_empty())
            || self.source.contains(['@', '?', '#', '\\'])
            || self.source.chars().any(char::is_whitespace)
            || (!self.source.starts_with("https://") && !self.local_http())
        {
            return Err(CONFIG.into());
        }
        Ok(())
    }

    fn token(&self) -> Result<Option<String>> {
        if self.gitlab_project.is_none() {
            return Ok(None);
        }
        let token = if let Some(path) = &self.token_file {
            let meta = fs::symlink_metadata(path).map_err(|_| DENIED)?;
            if !meta.is_file() || meta.len() > 4096 || meta.permissions().mode() & 0o077 != 0 {
                return Err(DENIED.into());
            }
            fs::read_to_string(path)
                .map_err(|_| DENIED)?
                .trim()
                .to_owned()
        } else {
            std::env::var("ADE_UPDATE_GITLAB_TOKEN").map_err(|_| DENIED)?
        };
        if token.is_empty() || token.len() > 4096 || !token.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(DENIED.into());
        }
        Ok(Some(token))
    }

    pub(super) fn latest_version(&self) -> Result<Option<String>> {
        let Some(id) = self.gitlab_project else {
            return Ok(None);
        };
        let mut bytes = Vec::new();
        // The permalink returns HTTP 302 on self-managed GitLab. Query the
        // first release directly so the private token never follows a redirect.
        self.http(
            &format!("api/v4/projects/{id}/releases?order_by=released_at&sort=desc&per_page=1"),
            512 * 1024,
            &mut bytes,
        )?;
        #[derive(Deserialize)]
        struct Latest {
            tag_name: String,
            #[serde(default)]
            upcoming_release: bool,
        }
        let releases: Vec<Latest> = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        let latest = releases
            .first()
            .ok_or("這個 GitLab 專案還沒有正式發布的版本。")?;
        if latest.upcoming_release {
            return Err(CHANGED.into());
        }
        let v = latest.tag_name.strip_prefix('v').ok_or(INVALID)?;
        version(v)?;
        Ok(Some(v.into()))
    }

    pub(super) fn fetch(
        &self,
        tag: Option<&str>,
        name: &str,
        limit: u64,
        out: &mut impl Write,
    ) -> Result<u64> {
        if let Some(id) = self.gitlab_project {
            let v = tag.ok_or(INVALID)?;
            version(v)?;
            return self.http(
                &format!("api/v4/projects/{id}/packages/generic/oncall-ade/{v}/{name}"),
                limit,
                out,
            );
        }
        if !Path::new(&self.source).is_absolute() {
            return self.http(name, limit, out);
        }
        let path = Path::new(&self.source).join(name);
        if !path.is_file() {
            return Err(OFFLINE.into());
        }
        let mut file = File::open(path).map_err(|_| OFFLINE)?;
        copy(&mut file, out, limit)
    }

    fn http(&self, path: &str, limit: u64, out: &mut impl Write) -> Result<u64> {
        self.validate_source()?;
        if crate::testing() && !self.local_http() {
            return Err(CONFIG.into());
        }
        let token = self.token()?;
        let mut cmd = Command::new("/usr/bin/curl");
        cmd.args([
            "--disable",
            "--silent",
            "--globoff",
            "--connect-timeout",
            "8",
            "--max-time",
            if limit <= 512 * 1024 { "20" } else { "240" },
            "--write-out",
            "%{stderr}%{http_code}",
        ]);
        if self.local_http() {
            cmd.args(["--proto", "=http", "--noproxy", "*"]);
        } else {
            cmd.args(["--proto", "=https"]);
        }
        if token.is_some() {
            cmd.args(["--header", "@-"]);
        }
        let mut child = cmd
            .arg("--url")
            .arg(format!("{}/{path}", self.source.trim_end_matches('/')))
            .env_remove("ADE_UPDATE_GITLAB_TOKEN")
            .stdin(Stdio::piped())
            .stderr(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|_| "無法啟動系統 curl，請確認安裝。")?;
        let mut stdin = child.stdin.take().unwrap();
        if let Some(token) = token {
            if writeln!(stdin, "PRIVATE-TOKEN: {token}").is_err() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(OFFLINE.into());
            }
        }
        drop(stdin);
        let result = copy(&mut child.stdout.take().unwrap(), out, limit);
        if result.is_err() {
            let _ = child.kill();
        }
        let status = child.wait_with_output().map_err(|_| OFFLINE)?;
        let n = result?;
        if !status.status.success() {
            return Err(OFFLINE.into());
        }
        match status.stderr.as_slice() {
            b"200" => Ok(n),
            b"401" | b"403" => Err(DENIED.into()),
            b"404" => Err("找不到更新版本，請確認專案權限及正式發布記錄。".into()),
            _ => Err(OFFLINE.into()),
        }
    }
}
fn copy(input: &mut impl Read, out: &mut impl Write, limit: u64) -> Result<u64> {
    let size = io::copy(&mut input.take(limit + 1), out).map_err(|_| OFFLINE)?;
    if size > limit {
        return Err(CORRUPT.into());
    }
    Ok(size)
}

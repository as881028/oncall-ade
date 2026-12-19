#[cfg(target_os = "macos")]
extern "C" {
    fn ade_authorize(prompt: bool);
    fn ade_notify(text: *const std::ffi::c_char);
    fn ade_notification_status() -> i32;
}
pub fn authorize(prompt: bool) {
    #[cfg(not(target_os = "macos"))]
    let _ = prompt;
    #[cfg(target_os = "macos")]
    unsafe {
        ade_authorize(prompt)
    }
}
#[tauri::command]
pub fn notification_status() -> i32 {
    #[cfg(target_os = "macos")]
    unsafe {
        ade_notification_status()
    }
    #[cfg(target_os = "linux")]
    {
        if !std::path::Path::new("/usr/bin/notify-send").is_file() {
            return 7;
        }
        if LINUX_FAILED.load(std::sync::atomic::Ordering::Relaxed) {
            return 4;
        }
        6
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        5
    }
}
// Never forward case identifiers, log text or user-provided content to the lock screen.
fn summary(items: &[String]) -> String {
    let mut counts = [0usize; 7];
    for item in items {
        if item.starts_with("提醒到期 · ") {
            counts[6] += 1
        } else if item == "待回覆" {
            counts[5] += 1
        } else if item.starts_with("本輪 ") {
            counts[0] += item
                .split_whitespace()
                .nth(1)
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
        } else if item.starts_with("查證完成 ") {
            counts[4] += item
                .split_whitespace()
                .nth(1)
                .and_then(|n| n.parse::<usize>().ok())
                .unwrap_or(1);
        } else if item.contains("升級") {
            counts[1] += 1
        } else if item.contains("受阻") {
            counts[2] += 1
        } else if item.contains("已恢復") {
            counts[3] += 1
        }
    }
    [
        "新事件",
        "升級",
        "受阻",
        "恢復",
        "查證完成",
        "待回覆",
        "待辦提醒",
    ]
    .iter()
    .zip(counts)
    .filter(|(_, n)| *n > 0)
    .map(|(k, n)| format!("{k} {n} 件"))
    .collect::<Vec<_>>()
    .join(" · ")
}
#[cfg(target_os = "linux")]
static LINUX_FAILED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
// The app feed keeps all notices. Only anonymous category counts cross the desktop boundary.
#[derive(Default)]
pub(crate) struct Brief(std::collections::BTreeMap<&'static str, usize>);
impl Brief {
    pub fn add(&mut self, category: &'static str) {
        *self.0.entry(category).or_default() += 1;
    }
    pub fn text(&self) -> String {
        self.0
            .iter()
            .map(|(name, n)| format!("{name} {n} 件"))
            .collect::<Vec<_>>()
            .join(" · ")
    }
}
pub fn take(b: &mut crate::domain::Board, mut brief: Brief) -> String {
    let items = std::mem::take(&mut b.notifications);
    if !b.model.enabled {
        return summary(&items);
    }
    for item in items {
        if item.starts_with("提醒到期 · ") {
            brief.add("待辦提醒")
        }
    }
    brief.text()
}
pub fn deliver(items: &[String]) {
    send(summary(items))
}
pub fn send(text: String) {
    if text.is_empty() || crate::testing() {
        return;
    }
    #[cfg(target_os = "linux")]
    std::thread::spawn(move || {
        let ok = std::process::Command::new("/usr/bin/notify-send")
            .args(["--app-name=Oncall ADE", "Oncall ADE", &text])
            .status()
            .is_ok_and(|s| s.success());
        LINUX_FAILED.store(!ok, std::sync::atomic::Ordering::Relaxed);
    });
    #[cfg(target_os = "macos")]
    if let Ok(c) = std::ffi::CString::new(text) {
        unsafe { ade_notify(c.as_ptr()) }
    }
}
#[test]
fn notification_summary() {
    assert_eq!(
        summary(&[
            "本輪 20 件新事件，請查看調查進度".into(),
            "DEMO-101 已恢復".into(),
            "私人內容 調查受阻".into(),
            "Skill".into()
        ]),
        "新事件 20 件 · 受阻 1 件 · 恢復 1 件"
    );
    assert_eq!(summary(&["一般調查完成".into()]), "");
    assert_eq!(summary(&["提醒到期 · PRIVATE-012".into()]), "待辦提醒 1 件");
}

#[cfg(target_os = "macos")]
extern "C" {
    fn ade_authorize(prompt: bool);
    fn ade_notify(text: *const std::ffi::c_char);
    fn ade_notification_status() -> i32;
}
pub fn authorize(prompt: bool) {
    #[cfg(target_os = "macos")]
    unsafe {
        ade_authorize(prompt)
    }
}
#[tauri::command]
pub fn notification_status() -> i32 {
    #[cfg(target_os = "macos")]
    unsafe {
        return ade_notification_status();
    }
    #[cfg(not(target_os = "macos"))]
    {
        5
    }
}
// Never forward case identifiers, log text or user-provided content to the lock screen.
fn summary(items: &[String]) -> String {
    let mut counts = [0usize; 4];
    for item in items {
        if item.starts_with("本輪 ") {
            counts[0] += item
                .split_whitespace()
                .nth(1)
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
        } else if item.contains("升級") {
            counts[1] += 1
        } else if item.contains("受阻") {
            counts[2] += 1
        } else if item.contains("已恢復") {
            counts[3] += 1
        }
    }
    ["新事件", "升級", "受阻", "恢復"]
        .iter()
        .zip(counts)
        .filter(|(_, n)| *n > 0)
        .map(|(k, n)| format!("{k} {n} 件"))
        .collect::<Vec<_>>()
        .join(" · ")
}
pub fn deliver(items: &[String]) {
    let text = summary(items);
    if text.is_empty() || crate::testing() {
        return;
    }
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
}

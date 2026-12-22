//! Output-only operation grammar. These lexical categories compose descriptions;
//! no product names or complete incident phrases are allowlisted. This module
//! decides prose eligibility, never source identity, authority or evidence.
use regex::Regex;
use std::sync::LazyLock;

static TERM: LazyLock<Regex> = LazyLock::new(|| Regex::new(
    r"(?i)password|(?:bearer[ ]+|access[ _-])?token|secret|authorization(?: header)?|api[ _-]?key"
).unwrap());

static HAN: LazyLock<Regex> = LazyLock::new(|| {
    let modifier = "自動|手動|背景|例行|定期|批次|重新|首次|再次|持續|逐步|人工";
    let operation = "更新|輪替|換發|重設|掛載|同步|設定|配置|載入|讀取|部署|重啟|建立|刪除|檢查|核對|確認|驗證|撤銷|啟用|停用|到期|續期";
    let object = "作業|流程|工作|排程|通知|機制|策略|設定|狀態|期限";
    let aspect = "已|未|尚未|仍未|無法|持續";
    let outcome = "成功|失敗|完成|異常|逾時|中斷|延遲|生效|觸發|恢復|通過|結束";
    let modal = "需要|仍需|必須|待";
    let unit = format!("(?:{modifier}){{0,2}}(?:{operation})");
    Regex::new(&format!(
        "^(?:(?:{unit}){{1,3}}(?:{object}){{0,2}}(?:(?:{aspect})?(?:{outcome})|(?:{modal})(?:{modifier}){{0,2}}(?:{operation}))|(?:正在|預計|準備)(?:{unit}){{1,3}}(?:{object}){{0,2}})$"
    )).unwrap()
});
static ENGLISH: LazyLock<Regex> = LazyLock::new(|| {
    let modifier = "automatic|manual|background|periodic|scheduled|batch";
    let operation = "reset|rotation|renewal|refresh|update|configuration|settings|mount|synchronization|validation";
    let object = "job|task|workflow|notification|process|schedule";
    let outcome = "completed|scheduled|pending|failed|delayed|expired|invalid|missing|revoked|required|not effective|not triggered";
    Regex::new(&format!(
        "(?i)^(?:(?:(?:{modifier}) )?(?:{operation})(?: (?:{object}))?(?:(?: is| was| has been))? (?:{outcome}|needs (?:review|verification)|requires (?:review|verification))|(?:(?:is|has) )?(?:expired|invalid|missing|revoked|required))$"
    )).unwrap()
});
// Do not confuse a second, unlabeled value assignment with another sentence.
static VALUE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
    r"(?i)(?:^|[，。；;,\n])\s*(?:value|值|內容)(?:\s*[:=：＝]|[ \t]+\S)"
).unwrap());

pub(super) fn recognized(text: &str) -> bool {
    if VALUE.is_match(text) { return false; }
    let mut scan = String::with_capacity(text.len());
    let mut cursor = 0;
    let mut found = false;
    for term in TERM.find_iter(text) {
        let before = text[..term.start()].chars().next_back();
        let rest = &text[term.end()..];
        if before.is_some_and(|c| c.is_ascii_alphanumeric() || "_-./+=".contains(c))
            || !rest.starts_with([' ', '\t']) { return false; }
        let after = rest.trim_start_matches([' ', '\t']);
        let end = after.find(|c: char| "，。！？、；,;!?.()（）「」『』“”\"'—–\n".contains(c)).unwrap_or(after.len());
        let clause = after[..end].trim_end_matches([' ', '\t']);
        if clause.len() > 256 || !(HAN.is_match(clause) || ENGLISH.is_match(clause)) { return false; }
        found = true;
        scan.push_str(&text[cursor..term.start()]);
        scan.push(' ');
        cursor = term.end();
    }
    scan.push_str(&text[cursor..]);
    // Only the recognized lexeme is omitted from the detector copy. All values,
    // tails, credential families and personal-data patterns remain checked.
    found && crate::privacy::check_text(&scan).is_ok()
        && crate::privacy::answer_text(&scan).is_ok_and(|display| display == scan)
}

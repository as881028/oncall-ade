//! Representation tolerance only for explicitly registered reference sources.
//! Never used for model output, current evidence, tool inputs or authorization.
use crate::diagnostics::{reject, Field, Rule};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

pub(super) fn decoded(raw: &str) -> Result<String, ()> {
    decoded_limit(raw, 4096)
}
pub(super) fn decoded_sop_body(raw: &str) -> Result<String, ()> {
    let text = decoded_limit(raw, 32 * 1024)?;
    if text.len() > 32 * 1024 {
        reject(Rule::P001);
        return Err(());
    }
    Ok(text)
}
fn decoded_limit(raw: &str, limit: usize) -> Result<String, ()> {
    let _decoded = Field::child("$decoded");
    if raw.len() > limit {
        reject(Rule::P001);
        return Err(());
    }
    let mut text: String = raw.nfkc().collect();
    for _ in 0..3 {
        let mut changed = false;
        if text.contains("\\u") {
            text = serde_json::from_str::<String>(&format!("\"{text}\"")).map_err(|_| {
                reject(Rule::P006);
                ()
            })?;
            changed = true;
        }
        let bytes = text.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'%'
                && i + 2 < bytes.len()
                && bytes[i + 1].is_ascii_hexdigit()
                && bytes[i + 2].is_ascii_hexdigit()
            {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|_| {
                    reject(Rule::P006);
                    ()
                })?;
                out.push(u8::from_str_radix(hex, 16).map_err(|_| {
                    reject(Rule::P006);
                    ()
                })?);
                i += 3;
                changed = true;
            } else {
                out.push(bytes[i]);
                i += 1;
            }
        }
        text = String::from_utf8(out)
            .map_err(|_| {
                reject(Rule::P006);
                ()
            })?
            .nfkc()
            .collect();
        if !changed {
            return Ok(text);
        }
    }
    // No unbounded decoding and no acceptance of unresolved encodings.
    if text.contains("\\u")
        || text
            .as_bytes()
            .windows(3)
            .any(|b| b[0] == b'%' && b[1].is_ascii_hexdigit() && b[2].is_ascii_hexdigit())
    {
        reject(Rule::P006);
        return Err(());
    }
    Ok(text)
}

pub(super) fn check_text(raw: &str) -> Result<(), ()> {
    // Removing only the scheme delimiter leaves userinfo, credential names,
    // personal data and decoded sensitive content subject to the global gate.
    crate::privacy::check_reference_text(&decoded(raw)?.replace("://", "/")).map_err(|_| ())
}

pub(super) fn validate(value: &Value) -> Result<(), ()> {
    fn walk(value: &Value, depth: usize) -> Result<(), ()> {
        if depth > 12 {
            reject(Rule::P004);
            return Err(());
        }
        match value {
            Value::String(s) => check_text(s),
            Value::Object(o) => {
                for (key, value) in o {
                    let _field = Field::child(key);
                    {
                        let _key = Field::child("$key");
                        // Keys remain strict: never translate a credential field name.
                        crate::privacy::check_text(&decoded(key)?.replace("://", "/"))
                            .map_err(|_| ())?;
                    }
                    walk(value, depth + 1)?;
                }
                Ok(())
            }
            Value::Array(a) => a.iter().try_for_each(|v| {
                let _field = Field::child("[*]");
                walk(v, depth + 1)
            }),
            _ => crate::privacy::validate(value).map_err(|_| ()),
        }
    }
    walk(value, 0)
}

pub(super) fn in_scope(value: &Value, within: &dyn Fn(&str) -> bool) -> bool {
    match value {
        Value::String(s) => decoded(s).is_ok_and(|s| {
            let ok = super::observations::in_scope(&s, within);
            if !ok {
                reject(Rule::S001);
            }
            ok
        }),
        Value::Object(o) => o.iter().all(|(k, v)| {
            let _field = Field::child(k);
            let key_ok = {
                let _key = Field::child("$key");
                in_scope(&Value::String(k.clone()), within)
            };
            key_ok && in_scope(v, within)
        }),
        Value::Array(a) => a.iter().all(|v| {
            let _field = Field::child("[*]");
            in_scope(v, within)
        }),
        _ => true,
    }
}

// Registered reference and typed monitor prose only; no rewritten source:
// grammar recognition changes a temporary detector copy, never source lineage.
pub(crate) fn check_prose(raw: &str) -> Result<(), String> {
    use regex::Regex;
    use std::sync::LazyLock;
    static TERMS: LazyLock<Regex> = LazyLock::new(|| Regex::new(concat!(
        r"(?i)(?:(?:bearer[ ]+|access[ _-])?tokens?|secrets?|",
        r"authorization(?: headers?)?|api[ _-]?keys?|",
        r"pass(?:word|phrase)s?|credentials?)"
    )).unwrap());
    static RIGHT: LazyLock<Regex> = LazyLock::new(|| Regex::new(concat!(
        r"(?i)^(?:",
        r"(?:(?:is|are|was|were|has|have|had|been|being|needs?|requires?)[ ]+)*",
        r"(?:reset(?:s|ting)?|rotat(?:e[sd]?|ing|ions?)|expir(?:e[sd]?|ing|ation|y)|",
        r"renew(?:ed|ing|als?)?|updat(?:e[sd]?|ing)|configur(?:e[sd]?|ing|ation)|",
        r"revok(?:e[sd]?|ing)|revocation|invalid|missing|required|failed|unavailable)",
        r"(?:[ ]+(?:is|are|was|were))?",
        r"(?:[ ]*:[ ]*(?:required|pending|scheduled|failed|completed))?",
        r"(?:[ ]+(?:required|pending|scheduled|failed|completed|successful|successfully|unavailable))?",
        r"(?:[ ]+(?:today|yesterday|tomorrow|(?:after|before|during)[ ]+(?:deployment|maintenance|release)|every[ ]+[0-9]{1,3}[ ]+days))?",
        r"|不存在|未設定|缺少必要資訊|(?:已|未|正在|無法|需要|重新)?",
        r"(?:更新|輪替|設定|配置|換發|驗證|撤銷|啟用|停用|同步|載入|讀取|寫入|部署|重啟|建立|刪除|檢查|到期|過期|失效|遺失|缺少)",
        r"(?:失敗|成功|錯誤|異常|完成|逾時|中)?",
        r#")(?:$|[，。！？、；.,;!?)）\]」』”\"'])"#
    )).unwrap());
    static LEFT: LazyLock<Regex> = LazyLock::new(|| Regex::new(concat!(
        r"(?i)(?:\b(?:reset(?:ting)?|rotat(?:e|ed|ing)|renew(?:ed|ing)?|updat(?:e|ed|ing)|",
        r"configur(?:e|ed|ing)|revok(?:e|ed|ing)|check(?:ed|ing)?|review(?:ed|ing)?)",
        r"[ ]+(?:the[ ]+|all[ ]+)?|(?:更新|輪替|設定|配置|換發|驗證|撤銷|檢查)[ ]*)$"
    )).unwrap());
    static END: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r#"(?i)^(?:(?:today|yesterday|tomorrow)[ ]*)?(?:$|[，。！？、；.,;!?)）\]」』”\"'])"#
    ).unwrap());
    static VALUE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)(?:^|[，。；;,.!?\n])\s*(?:(?:actual|current|raw|new|old|實際|目前|原始|其)\s*)?(?:values?|值|內容)\s*(?:[:=：＝]|是|為|等於)"
    ).unwrap());
    if raw.len() > 32 * 1024 {
        reject(Rule::P001);
        return Err("參考內容超過長度限制".into());
    }
    let denied = || {
        reject(Rule::P002);
        "參考內容可能含憑證值或無法安全判讀".to_owned()
    };
    if raw.chars().any(|c| (c.is_control() && !c.is_whitespace())
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) {
        return Err(denied());
    }
    let text: String = raw.nfkc().collect();
    if !TERMS.is_match(&text) { return crate::privacy::check_sop_body(raw); }
    if VALUE.is_match(&text) { return Err(denied()); }
    // Retain the established source policy for previously accepted prose.
    // The generic word "credential" was not covered by that policy, so it
    // must always pass the explicit value/grammar checks below.
    if !TERMS.find_iter(&text).any(|term| term.as_str().to_ascii_lowercase().starts_with("credential")) {
        let established = {
            let _mute = crate::diagnostics::Mute::new();
            crate::privacy::check_sop_body(raw).is_ok()
        };
        if established { return Ok(()); }
    }
    let mut scan = String::with_capacity(text.len());
    let mut cursor = 0;
    for term in TERMS.find_iter(&text) {
        let mut before = &text[..term.start()];
        let mut after = &text[term.end()..];
        // Paired term quotes are punctuation, but a following colon/equal sign
        // still fails the predicate grammar (including JSON field syntax).
        for (open, close) in [('"', '"'), ('\'', '\''), ('`', '`'), ('「', '」'), ('『', '』')] {
            if before.ends_with(open) && after.starts_with(close) {
                before = &before[..before.len() - open.len_utf8()];
                after = &after[close.len_utf8()..];
                break;
            }
        }
        let after = after.trim_start_matches([' ', '\t']);
        if before.chars().next_back().is_some_and(|c| c.is_ascii_alphanumeric() || "_-./+=".contains(c))
            || !(RIGHT.is_match(after) || operational_clause(after) || (LEFT.is_match(before) && END.is_match(after))) {
            return Err(denied());
        }
        scan.push_str(&text[cursor..term.start()]);
        scan.push(' ');
        cursor = term.end();
    }
    scan.push_str(&text[cursor..]);
    // Scan all unmodified surrounding text, including credential families,
    // personal data and any later secret. The temporary copy is discarded.
    crate::privacy::check_sop_body(&scan)
}

// A bounded composition of operation, workflow, modality and result lexemes.
// Never accept arbitrary Han text as a value-free clause. Entire words between
// the term and the sentence boundary must parse; assignment syntax is no token.
fn operational_clause(mut text: &str) -> bool {
    const OPERATIONS: &[&str] = &["更新", "輪替", "設定", "配置", "換發", "驗證", "撤銷", "啟用", "停用",
        "同步", "載入", "讀取", "寫入", "部署", "重啟", "建立", "刪除", "檢查", "到期", "過期", "失效",
        "掛載", "注入", "重設", "重置", "刷新", "續期", "簽發", "簽署", "通知", "告警", "觸發",
        "核對", "確認", "排程", "執行", "套用", "生效", "傳播", "回收", "存取", "登入", "連線", "交換"];
    const WORKFLOW: &[&str] = &["作業", "流程", "任務", "程序", "策略", "規則", "狀態", "時序", "機制", "事件"];
    const MODIFIERS: &[&str] = &["自動", "手動", "定期", "批次", "背景", "已", "未", "尚未", "仍未", "仍在",
        "無法", "需要", "必須", "應該", "正在", "持續", "尚待", "等待", "重新", "沒有", "未能", "後", "前"];
    const RESULTS: &[&str] = &["失敗", "成功", "錯誤", "異常", "完成", "逾時", "遺失", "缺少", "中"];
    let mut operation = false;
    let mut complete = false;
    for _ in 0..32 {
        text = text.trim_start_matches([' ', '\t']);
        if text.is_empty() || text.starts_with(['，', '。', '！', '？', '、', '；', ',', ';', '.', '!', '?', ')', '）', ']', '」', '』']) {
            return operation && complete;
        }
        let token = [(OPERATIONS, 0), (WORKFLOW, 1), (MODIFIERS, 2), (RESULTS, 3)]
            .into_iter().flat_map(|(words, kind)| words.iter().map(move |word| (*word, kind)))
            .filter(|(word, _)| text.starts_with(word))
            .max_by_key(|(word, _)| word.len());
        let Some((word, kind)) = token else { return false; };
        if kind == 0 { operation = true; }
        // A workflow/result cannot stand in for an opaque value on its own.
        if (kind == 1 || kind == 3) && !operation { return false; }
        complete = kind != 2;
        text = &text[word.len()..];
    }
    false
}

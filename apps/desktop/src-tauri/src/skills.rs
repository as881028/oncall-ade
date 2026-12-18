use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha256};

pub fn verify(bytes: &[u8], sig: &[u8], key: &[u8], hash: &str) -> Result<String, String> {
    let key = VerifyingKey::from_bytes(key.try_into().map_err(|_| "公鑰錯誤")?)
        .map_err(|_| "公鑰錯誤")?;
    key.verify_strict(
        bytes,
        &Signature::from_slice(sig).map_err(|_| "簽章格式錯誤")?,
    )
    .map_err(|_| "簽章失效，保留原版")?;
    if format!("{:x}", Sha256::digest(bytes)) != hash.trim() {
        return Err("雜湊錯誤".into());
    }
    let m: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| "格式錯誤")?;
    if m["runtime"] != "mock@1"
        || m["id"] != "training-2"
        || m["tools"]
            != serde_json::json!([
                "sop.read",
                "jira.search",
                "monitor.read",
                "logs.read",
                "config.read"
            ])
    {
        return Err("不相容或工具未核准".into());
    }
    Ok("training-2".into())
}
pub fn update() -> Result<String, String> {
    verify(
        include_bytes!("../skill/manifest.json"),
        include_bytes!("../skill/manifest.sig"),
        include_bytes!("../skill/demo.pub"),
        include_str!("../skill/sha256"),
    )
}

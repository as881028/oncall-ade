//! Apply a previously authenticated native package without running any
//! Installer scripts. Never remove the live application to make room for it.
use std::{
    ffi::{c_char, CString},
    fs,
    io::{self, Read},
    os::unix::{
        ffi::OsStrExt,
        fs::{DirBuilderExt, MetadataExt},
    },
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

pub(super) const INSTALLER_NEEDED: &str = "此位置無法直接更新，請使用系統安裝程式。";
const INVALID: &str = "應用程式的識別碼、版本、架構或簽章不符，已停止更新。";
const CHANGED: &str = "目前程式已變更，請結束並重新開啟後再檢查更新。";
const EXECUTABLE: &str = "Contents/MacOS/oncall-ade";

unsafe extern "C" {
    fn geteuid() -> u32;
    fn renamex_np(old: *const c_char, new: *const c_char, flags: u32) -> i32;
}

// The packaging script produces a single thin, little-endian 64-bit Mach-O.
// Reading the header directly keeps Xcode tools off operators' machines.
fn native_executable(exe: &Path) -> bool {
    let mut header = [0; 16];
    if fs::File::open(exe)
        .and_then(|mut f| f.read_exact(&mut header))
        .is_err()
    {
        return false;
    }
    let cpu: u32 = match std::env::consts::ARCH {
        "aarch64" => 0x0100000c, // CPU_TYPE_ARM64
        "x86_64" => 0x01000007,
        _ => return false,
    };
    header[..4] == 0xfeedfacfu32.to_le_bytes()
        && header[4..8] == cpu.to_le_bytes()
        && header[12..16] == 2u32.to_le_bytes() // MH_EXECUTE
}

fn validate(app: &Path, version: &str) -> Result<(), String> {
    let info = app.join("Contents/Info.plist");
    let exe = app.join(EXECUTABLE);
    if ![&info, &exe]
        .into_iter()
        .all(|p| p.is_file() && p.canonicalize().as_ref().ok() == Some(p))
        || !native_executable(&exe)
        || !fs::metadata(&exe).is_ok_and(|m| m.mode() & 0o111 != 0)
    {
        return Err(INVALID.into());
    }
    for (key, expected) in [
        ("CFBundleIdentifier", "local.oncall.ade.desktop"),
        ("CFBundleExecutable", "oncall-ade"),
        ("CFBundleShortVersionString", version),
        ("CFBundlePackageType", "APPL"),
    ] {
        if !Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw", "-expect", "string", "-n", "--"])
            .arg(&info)
            .output()
            .is_ok_and(|o| o.status.success() && o.stdout == expected.as_bytes())
        {
            return Err(INVALID.into());
        }
    }
    if !Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(app)
        .output()
        .is_ok_and(|o| o.status.success())
    {
        return Err(INVALID.into());
    }
    Ok(())
}

fn location_error(e: io::Error) -> String {
    match e.kind() {
        io::ErrorKind::PermissionDenied
        | io::ErrorKind::ReadOnlyFilesystem
        | io::ErrorKind::Unsupported
        | io::ErrorKind::CrossesDevices => INSTALLER_NEEDED,
        _ => "無法寫入更新，請確認可用空間後重試。",
    }
    .into()
}

fn private_dir(parent: &Path) -> Result<PathBuf, String> {
    let id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let dir = parent.join(format!(".oncall-ade-{}-{id}", std::process::id()));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&dir)
        .map_err(location_error)?;
    Ok(dir)
}

fn exchange(old: &Path, new: &Path) -> Result<(), String> {
    let old = CString::new(old.as_os_str().as_bytes()).map_err(|_| INVALID)?;
    let new = CString::new(new.as_os_str().as_bytes()).map_err(|_| INVALID)?;
    // Darwin sys/stdio.h
    const RENAME_SWAP: u32 = 2;
    // SAFETY: both absolute C strings live through this syscall. SWAP leaves
    // both names intact on failure and preserves the old bundle on success.
    if unsafe { renamex_np(old.as_ptr(), new.as_ptr(), RENAME_SWAP) } != 0 {
        return Err(location_error(io::Error::last_os_error()));
    }
    Ok(())
}

pub(super) fn apply(pkg: &Path, version: &str, running_exe: &Path) -> Result<String, String> {
    let exe = running_exe.canonicalize().map_err(|_| CHANGED)?;
    let app = exe.ancestors().nth(3).ok_or(INVALID)?;
    if app.join(EXECUTABLE) != exe
        || !app
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with("Oncall ADE") && n.ends_with(".app"))
        || super::version(version)? <= super::version(super::CURRENT)?
    {
        return Err(INVALID.into());
    }
    validate(app, super::CURRENT)?;
    let original = fs::symlink_metadata(app).map_err(|_| CHANGED)?;
    // SAFETY: geteuid takes no arguments and returns the effective user ID.
    let uid = unsafe { geteuid() };
    if original.uid() != uid || original.mode() & 0o200 == 0 {
        return Err(INSTALLER_NEEDED.into());
    }
    let dir = private_dir(app.parent().ok_or(INVALID)?)?;
    let backup = dir.join(format!("Oncall ADE {}.app", super::CURRENT));
    let result = (|| {
        let expanded = dir.join("expanded");
        if !Command::new("/usr/sbin/pkgutil")
            .arg("--expand-full")
            .arg(pkg)
            .arg(&expanded)
            .output()
            .is_ok_and(|o| o.status.success())
        {
            return Err("無法解開更新套件，請確認檔案完整及磁碟空間。".into());
        }
        let candidate = expanded.join("Payload/Oncall ADE.app");
        validate(&candidate, version)?;
        fs::rename(candidate, &backup).map_err(location_error)?;
        fs::remove_dir_all(&expanded).map_err(location_error)?;
        // Recheck the target immediately before our only write to the live app.
        let live = fs::symlink_metadata(app).map_err(|_| CHANGED)?;
        if (original.dev(), original.ino()) != (live.dev(), live.ino()) || !live.is_dir() {
            return Err(CHANGED.into());
        }
        exchange(app, &backup)
    })();
    if let Err(error) = result {
        let _ = fs::remove_dir_all(&dir);
        return Err(error);
    }
    Ok(format!(
        "已安裝 V{version}。請先保存草稿，再結束並重新開啟程式。舊版備份位於 {}",
        backup.display()
    ))
}

#[cfg(test)]
mod tests;

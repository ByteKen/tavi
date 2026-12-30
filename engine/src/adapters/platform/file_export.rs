use std::path::PathBuf;
use crate::domain::market::ApiError;

const MAX_EXPORT_BASE64_BYTES: usize = 32 * 1024 * 1024; // ~24 MiB decoded cap
const ALLOWED_EXPORT_EXTS: &[&str] = &["png", "csv", "json", "pine", "txt", "md"];

pub fn sanitize_export_filename(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("export.txt").trim();
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') { c } else { '_' })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches(['-', '.', ' ']).trim_end_matches(['.', ' ']);
    let name = if trimmed.is_empty() { "tavi-export.txt".to_string() } else { trimmed.to_string() };
    let ext_ok = name.rsplit_once('.')
        .map(|(_, ext)| ALLOWED_EXPORT_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false);
    if ext_ok { name } else { format!("{name}.txt") }
}

pub fn decode_base64_bytes(raw: &str) -> Result<Vec<u8>, ApiError> {
    if raw.len() > MAX_EXPORT_BASE64_BYTES {
        return Err(ApiError::new("EXPORT_TOO_LARGE", "Export payload exceeds 24 MiB limit."));
    }
    crate::adapters::ws::codec::base64_decode(raw)
        .ok_or_else(|| ApiError::new("EXPORT_DECODE_ERR", "Invalid base64 payload."))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn default_downloads_path(filename: &str) -> Option<PathBuf> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)?;
    let dl = home.join("Downloads");
    Some(if dl.is_dir() { dl.join(filename) } else { home.join(filename) })
}

#[allow(dead_code)]
enum SaveTarget { UserPicked(PathBuf), Fallback(PathBuf) }

#[cfg(target_os = "macos")]
fn pick_save_destination(filename: &str) -> Option<SaveTarget> {
    let out = std::process::Command::new("/usr/bin/osascript")
        .args([
            "-e", "on run argv",
            "-e", "return POSIX path of (choose file name with prompt \"Save Export\" default name (item 1 of argv))",
            "-e", "end run", "--", filename,
        ])
        .output().ok()?;
    if !out.status.success() { return None; }
    let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!p.is_empty()).then(|| SaveTarget::UserPicked(PathBuf::from(p)))
}

#[cfg(target_os = "linux")]
fn pick_save_destination(filename: &str) -> Option<SaveTarget> {
    use super::linux_cmd::host_command;
    let initial = default_downloads_path(filename)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| filename.to_string());
    if let Ok(out) = host_command("zenity")
        .args(["--file-selection", "--save", "--confirm-overwrite", "--title", "Save Export", "--filename", &initial])
        .output()
    {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return (!p.is_empty()).then(|| SaveTarget::UserPicked(PathBuf::from(p)));
        }
        if out.status.code() == Some(1) && String::from_utf8_lossy(&out.stderr).trim().is_empty() { return None; }
    }
    if let Ok(out) = host_command("kdialog")
        .args(["--title", "Save Export", "--getsavefilename", &initial])
        .output()
    {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return (!p.is_empty()).then(|| SaveTarget::UserPicked(PathBuf::from(p)));
        }
        return None;
    }
    default_downloads_path(filename).map(SaveTarget::Fallback)
}

#[cfg(windows)]
fn pick_save_destination(filename: &str) -> Option<SaveTarget> {
    crate::adapters::platform::win_com_dialog::pick_save_file_dialog(filename).map(SaveTarget::UserPicked)
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn pick_save_destination(filename: &str) -> Option<SaveTarget> {
    default_downloads_path(filename).map(SaveTarget::Fallback)
}

fn write_unique_fallback(base: &PathBuf, bytes: &[u8]) -> Result<PathBuf, ApiError> {
    use std::io::Write;
    let parent = base.parent().unwrap_or_else(|| std::path::Path::new("."));
    let _ = std::fs::create_dir_all(parent);
    let stem = base.file_stem().and_then(|s| s.to_str()).unwrap_or("tavi-export");
    let ext = base.extension().and_then(|s| s.to_str()).unwrap_or("txt");
    for idx in 0..1000u32 {
        let candidate = if idx == 0 { base.clone() } else { parent.join(format!("{stem}-{idx}.{ext}")) };
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)] {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        match opts.open(&candidate) {
            Ok(mut f) => {
                f.write_all(bytes).map_err(|e| ApiError::new("EXPORT_WRITE_ERR", format!("Failed saving export: {e}")))?;
                return Ok(candidate);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(ApiError::new("EXPORT_WRITE_ERR", format!("Failed saving export: {e}"))),
        }
    }
    Err(ApiError::new("EXPORT_WRITE_ERR", "Too many existing export files with the same name."))
}

/// Saves a base64-encoded export (PNG, CSV, Pine Script) through a native Save dialog
/// (or non-overwriting `~/Downloads` fallback on dialog-less environments).
pub fn save_exported_bytes(default_name: &str, bytes: &[u8]) -> Result<Option<String>, ApiError> {
    let safe_name = sanitize_export_filename(default_name);
    let Some(target) = pick_save_destination(&safe_name) else { return Ok(None); };
    let dst = match target {
        SaveTarget::UserPicked(dst) => {
            if let Some(parent) = dst.parent() { let _ = std::fs::create_dir_all(parent); }
            std::fs::write(&dst, bytes)
                .map_err(|e| ApiError::new("EXPORT_WRITE_ERR", format!("Failed saving export to {}: {e}", dst.display())))?;
            dst
        }
        SaveTarget::Fallback(dst) => write_unique_fallback(&dst, bytes)?,
    };
    Ok(Some(dst.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_export_filenames_enforces_extensions_and_caps_base64() {
        assert_eq!(sanitize_export_filename("../../evil/test.pine"), "test.pine");
        assert_eq!(sanitize_export_filename("-evil-flag.png"), "evil-flag.png");
        assert_eq!(sanitize_export_filename("payload.sh"), "payload.sh.txt");
        assert_eq!(sanitize_export_filename("..."), "tavi-export.txt");
        assert_eq!(decode_base64_bytes("SGVsbG8h").unwrap(), b"Hello!");
        assert_eq!(decode_base64_bytes("YQ==").unwrap(), b"a");
        assert!(decode_base64_bytes("bad").is_err());
    }
}

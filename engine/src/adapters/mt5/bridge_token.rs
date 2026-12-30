use std::path::{Path, PathBuf};
use crate::adapters::mt5::discovery::resolve_data_dir;
use crate::adapters::platform::win_job::is_process_alive;

pub const BRIDGE_TOKEN_FILENAME: &str = "tavi_bridge.token";

#[cfg(unix)]
fn write_private_token(path: &Path, token: &str) {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
    let _ = std::fs::remove_file(path);
    if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path) {
        let _ = f.write_all(token.as_bytes());
    }
}

#[cfg(not(unix))]
fn write_private_token(path: &Path, token: &str) {
    if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
    let _ = std::fs::write(path, token.as_bytes());
}

#[cfg(not(windows))]
fn write_wine_common_tokens(prefix: &Path, token: &str) {
    let users = prefix.join("drive_c").join("users");
    let Ok(rd) = std::fs::read_dir(&users) else { return; };
    for entry in rd.flatten() {
        let roaming = entry.path().join("AppData").join("Roaming");
        if roaming.is_dir() {
            let p = roaming.join("MetaQuotes").join("Terminal").join("Common").join("Files").join(BRIDGE_TOKEN_FILENAME);
            write_private_token(&p, token);
        }
    }
}

/// Persists the current launch's bridge auth token into MT5's shared `Common/Files` directory
/// so `TaviBridge.mq5` (`FILE_COMMON`) can authenticate both Named Pipe and Local TCP sessions.
pub fn publish_bridge_token_common(token: &str) {
    if token.is_empty() { return; }
    #[cfg(windows)]
    if let Some(appdata) = std::env::var_os("APPDATA").filter(|v| !v.is_empty()) {
        let p = PathBuf::from(appdata)
            .join("MetaQuotes").join("Terminal").join("Common").join("Files").join(BRIDGE_TOKEN_FILENAME);
        write_private_token(&p, token);
    }
    #[cfg(not(windows))]
    {
        for exe in crate::adapters::mt5::wine::discover_wine_mt5_exes() {
            if let Some(prefix) = crate::adapters::mt5::wine::detect_wine_prefix(&exe) {
                write_wine_common_tokens(&prefix, token);
            }
        }
    }
}

/// Also writes `tavi_bridge.token` into a specific terminal's `MQL5/Files` (portable/sandbox fallback)
/// and enclosing Wine prefix `Common/Files` before launching or installing the EA.
pub fn publish_bridge_token_for_terminal(terminal_exe: &Path, token: &str) {
    if token.is_empty() { return; }
    publish_bridge_token_common(token);
    if let Some(data_dir) = resolve_data_dir(terminal_exe) {
        let local = data_dir.join("MQL5").join("Files").join(BRIDGE_TOKEN_FILENAME);
        write_private_token(&local, token);
    }
    #[cfg(not(windows))]
    if let Some(prefix) = crate::adapters::mt5::wine::detect_wine_prefix(terminal_exe) {
        write_wine_common_tokens(&prefix, token);
    }
}

pub fn zero_overwrite_file(path: &Path) {
    if let Ok(m) = std::fs::metadata(path) {
        if m.len() > 0 { let _ = std::fs::write(path, vec![0u8; m.len() as usize]); }
    }
}

pub fn strip_password_from_ini(path: &Path, safe: &str) {
    zero_overwrite_file(path);
    let _ = std::fs::write(path, safe.as_bytes());
}

pub fn delete_ini(path: &Path) {
    zero_overwrite_file(path);
    let _ = std::fs::remove_file(path);
}

#[cfg(unix)]
pub fn write_private_ini(path: &Path, bytes: &[u8]) -> Result<(), crate::domain::market::ApiError> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let _ = std::fs::remove_file(path);
    std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path)
        .and_then(|mut f| f.write_all(bytes))
        .map_err(|e| crate::domain::market::ApiError::new("TEMP_INI_WRITE_ERROR", format!("Write startup INI failed: {e}")))
}

#[cfg(not(unix))]
pub fn write_private_ini(path: &Path, bytes: &[u8]) -> Result<(), crate::domain::market::ApiError> {
    std::fs::write(path, bytes)
        .map_err(|e| crate::domain::market::ApiError::new("TEMP_INI_WRITE_ERROR", format!("Write startup INI failed: {e}")))
}

/// Sweeps any leftover `tavi_mt5_<dead_pid>_*.ini` startup configs left behind by a previous
/// hard crash or power loss before `strip_secret_now()` could shred them.
pub fn sweep_stale_startup_inis(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return; };
    let my_pid = std::process::id();
    for entry in rd.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue; };
        let Some(rest) = name.strip_prefix("tavi_mt5_").and_then(|s| s.strip_suffix(".ini")) else { continue; };
        let Some(pid_str) = rest.split('_').next() else { continue; };
        let Ok(pid) = pid_str.parse::<u32>() else { continue; };
        if pid != my_pid && !is_process_alive(pid) {
            delete_ini(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sweeps_only_dead_pid_startup_inis() {
        let dir = std::env::temp_dir().join(format!("tavi_ini_sweep_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dead = dir.join("tavi_mt5_99999999_1.ini");
        let live = dir.join(format!("tavi_mt5_{}_1.ini", std::process::id()));
        let other = dir.join("unrelated.ini");
        std::fs::write(&dead, b"Password=secret\r\n").unwrap();
        std::fs::write(&live, b"Password=active\r\n").unwrap();
        std::fs::write(&other, b"keep").unwrap();

        sweep_stale_startup_inis(&dir);

        assert!(!dead.exists(), "dead-PID startup INI must be shredded on boot");
        assert!(live.exists(), "current-PID startup INI must be preserved");
        assert!(other.exists(), "unrelated files must be preserved");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

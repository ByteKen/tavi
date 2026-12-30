use std::ffi::OsStr;
use std::process::Command;

#[cfg(any(target_os = "linux", test))]
const APPIMAGE_STRIP_VARS: &[&str] = &[
    "LD_LIBRARY_PATH",
    "LD_PRELOAD",
    "GIO_MODULE_DIR",
    "GSETTINGS_SCHEMA_DIR",
    "GTK_PATH",
    "QT_PLUGIN_PATH",
];

/// Removes AppImage-injected library/module env vars from a child `Command` on Linux so host
/// tools (`xdg-open`, `secret-tool`, `zenity`, `kdialog`, `notify-send`, `wine`) do not load
/// incompatible bundled shared libraries from the AppImage mount.
pub fn strip_appimage_env(cmd: &mut Command) {
    #[cfg(any(target_os = "linux", test))]
    if std::env::var_os("APPIMAGE").is_some_and(|v| !v.is_empty()) {
        for var in APPIMAGE_STRIP_VARS {
            cmd.env_remove(var);
        }
    }
    #[cfg(not(any(target_os = "linux", test)))]
    let _ = cmd;
}

/// Constructs a `Command` targeting a host OS binary with AppImage loader variables stripped.
pub fn host_command<S: AsRef<OsStr>>(program: S) -> Command {
    let mut cmd = Command::new(program);
    strip_appimage_env(&mut cmd);
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_command_constructs_and_lists_appimage_vars() {
        let mut cmd = host_command("true");
        strip_appimage_env(&mut cmd);
        assert!(APPIMAGE_STRIP_VARS.contains(&"LD_LIBRARY_PATH"));
        assert!(APPIMAGE_STRIP_VARS.contains(&"LD_PRELOAD"));
    }
}

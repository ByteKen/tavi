/// Opens a native OS folder picker dialog without blocking the main WebView UI thread.
#[cfg(windows)]
pub fn pick_folder_dialog(title: &str) -> Option<String> {
    super::win_com_dialog::pick_folder_dialog_win(title)
}

#[cfg(target_os = "macos")]
pub fn pick_folder_dialog(title: &str) -> Option<String> {
    let out = std::process::Command::new("/usr/bin/osascript")
        .args([
            "-e", "on run argv",
            "-e", "return POSIX path of (choose folder with prompt (item 1 of argv) with invisibles)",
            "-e", "end run",
            "--", title,
        ])
        .output()
        .ok()?;
    if !out.status.success() { return None; }
    let path = String::from_utf8_lossy(&out.stdout).trim().trim_end_matches('/').to_string();
    (!path.is_empty()).then_some(path)
}

#[cfg(target_os = "linux")]
pub fn pick_folder_dialog(title: &str) -> Option<String> {
    use super::linux_cmd::host_command;
    if let Ok(out) = host_command("zenity")
        .args(["--file-selection", "--directory", "--title", title])
        .output()
    {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return (!p.is_empty()).then_some(p);
        }
        // Exit code 1 with empty stderr is a normal user Cancel; non-cancel errors fall back to kdialog.
        if out.status.code() == Some(1) && String::from_utf8_lossy(&out.stderr).trim().is_empty() {
            return None;
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let out = host_command("kdialog")
        .args(["--title", title, "--getexistingdirectory", &home])
        .output()
        .ok()?;
    if !out.status.success() { return None; }
    let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!p.is_empty()).then_some(p)
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
pub fn pick_folder_dialog(_title: &str) -> Option<String> {
    None
}

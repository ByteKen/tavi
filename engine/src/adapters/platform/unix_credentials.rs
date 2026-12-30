#[cfg(any(target_os = "macos", target_os = "linux"))]
use crate::domain::market::ApiError;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use crate::ports::secrets::{validate_credential_key, CredentialNamespace};

#[cfg(target_os = "macos")]
const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;

#[cfg(any(target_os = "linux", test))]
pub(crate) fn format_secret_tool_error(stderr: &[u8], fallback: &str) -> String {
    let detail = String::from_utf8_lossy(stderr).trim().to_string();
    if detail.is_empty() { fallback.to_string() } else { format!("{fallback}: {detail}") }
}

#[cfg(target_os = "macos")]
pub fn save_secret(ns: CredentialNamespace, scope: &str, account: &str, password: &str) -> Result<(), ApiError> {
    let (sc, acc) = validate_credential_key(ns, scope, account)?;
    let service = super::win_credentials::target_key(ns, sc, acc);
    security_framework::passwords::set_generic_password(&service, acc, password.as_bytes()).map_err(|e| {
        ApiError::new("CRED_WRITE_FAILED", format!("Failed to save credential in macOS Keychain (status {}): {e}", e.code()))
    })
}

#[cfg(target_os = "macos")]
pub fn load_secret(ns: CredentialNamespace, scope: &str, account: &str) -> Result<Option<String>, ApiError> {
    let Ok((sc, acc)) = validate_credential_key(ns, scope, account) else { return Ok(None); };
    let service = super::win_credentials::target_key(ns, sc, acc);
    match security_framework::passwords::get_generic_password(&service, acc) {
        Ok(bytes) => String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| ApiError::new("CRED_DECODE_ERROR", "Stored Keychain secret is not valid UTF-8.")),
        Err(e) if e.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(None),
        Err(e) => Err(ApiError::new(
            "CRED_READ_FAILED",
            format!("macOS Keychain read failed (status {}): {e}", e.code()),
        )),
    }
}

#[cfg(target_os = "macos")]
pub fn delete_secret(ns: CredentialNamespace, scope: &str, account: &str) -> Result<(), ApiError> {
    let Ok((sc, acc)) = validate_credential_key(ns, scope, account) else { return Ok(()); };
    let service = super::win_credentials::target_key(ns, sc, acc);
    match security_framework::passwords::delete_generic_password(&service, acc) {
        Ok(()) => Ok(()),
        Err(e) if e.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(()),
        Err(e) => Err(ApiError::new(
            "CRED_DELETE_FAILED",
            format!("macOS Keychain delete failed (status {}): {e}", e.code()),
        )),
    }
}

#[cfg(target_os = "linux")]
pub fn save_secret(ns: CredentialNamespace, scope: &str, account: &str, password: &str) -> Result<(), ApiError> {
    use std::io::{ErrorKind, Write};
    use std::process::Stdio;
    use super::linux_cmd::host_command;

    let (sc, acc) = validate_credential_key(ns, scope, account)?;
    let label = format!("Tavi ({acc} @ {sc})");
    let mut child = host_command("secret-tool")
        .args(["store", "--label", &label, "--", "service", ns.linux_service(), "server", sc, "login", acc])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                ApiError::new(
                    "CRED_TOOL_MISSING",
                    "Install libsecret-tools (`secret-tool`) to store passwords in the Linux keyring.",
                )
            } else {
                ApiError::new("CRED_WRITE_FAILED", format!("secret-tool spawn failed: {e}"))
            }
        })?;
    let write_res = if let Some(mut stdin) = child.stdin.take() {
        if password.is_empty() { Ok(()) } else { stdin.write_all(password.as_bytes()) }
    } else {
        Ok(())
    };
    let out = child
        .wait_with_output()
        .map_err(|e| ApiError::new("CRED_WRITE_FAILED", format!("secret-tool failed: {e}")))?;
    if !out.status.success() {
        return Err(ApiError::new(
            "CRED_WRITE_FAILED",
            format_secret_tool_error(&out.stderr, "Could not write credential to Linux Secret Service"),
        ));
    }
    if let Err(e) = write_res {
        return Err(ApiError::new("CRED_WRITE_FAILED", format!("Failed piping credential to secret-tool: {e}")));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
pub fn load_secret(ns: CredentialNamespace, scope: &str, account: &str) -> Result<Option<String>, ApiError> {
    use std::io::ErrorKind;
    use super::linux_cmd::host_command;

    let Ok((sc, acc)) = validate_credential_key(ns, scope, account) else { return Ok(None); };
    let out = match host_command("secret-tool")
        .args(["lookup", "--", "service", ns.linux_service(), "server", sc, "login", acc])
        .output()
    {
        Ok(o) => o,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(ApiError::new("CRED_READ_FAILED", format!("secret-tool lookup failed: {e}"))),
    };
    if !out.status.success() {
        if String::from_utf8_lossy(&out.stderr).trim().is_empty() { return Ok(None); }
        return Err(ApiError::new(
            "CRED_READ_FAILED",
            format_secret_tool_error(&out.stderr, "Linux Secret Service read failed"),
        ));
    }
    String::from_utf8(out.stdout)
        .map(Some)
        .map_err(|_| ApiError::new("CRED_DECODE_ERROR", "Stored keyring secret is not valid UTF-8."))
}

#[cfg(target_os = "linux")]
pub fn delete_secret(ns: CredentialNamespace, scope: &str, account: &str) -> Result<(), ApiError> {
    use std::io::ErrorKind;
    use super::linux_cmd::host_command;

    let Ok((sc, acc)) = validate_credential_key(ns, scope, account) else { return Ok(()); };
    let out = match host_command("secret-tool")
        .args(["clear", "--", "service", ns.linux_service(), "server", sc, "login", acc])
        .output()
    {
        Ok(o) => o,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(ApiError::new("CRED_DELETE_FAILED", format!("secret-tool clear failed: {e}"))),
    };
    if !out.status.success() && !String::from_utf8_lossy(&out.stderr).trim().is_empty() {
        return Err(ApiError::new(
            "CRED_DELETE_FAILED",
            format_secret_tool_error(&out.stderr, "Linux Secret Service delete failed"),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_secret_tool_errors_cleanly() {
        assert_eq!(format_secret_tool_error(b"  \n", "Write failed"), "Write failed");
        assert_eq!(format_secret_tool_error(b"keyring locked\n", "Write failed"), "Write failed: keyring locked");
    }
}

use crate::domain::market::ApiError;
use crate::ports::secrets::{validate_credential_key, CredentialNamespace, CredentialStorePort};

pub struct WindowsCredentialStore;

#[cfg(windows)]
const MAX_WIN_CRED_BLOB_BYTES: usize = 2560;

#[cfg(any(windows, target_os = "macos", test))]
pub(crate) fn target_key(ns: CredentialNamespace, scope: &str, account: &str) -> String {
    format!("{}:{}:{}", ns.target_prefix(), scope.trim(), account.trim())
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
impl CredentialStorePort for WindowsCredentialStore {
    fn save_secret(&self, ns: CredentialNamespace, scope: &str, account: &str, password: &str) -> Result<(), ApiError> {
        use std::ptr;
        use windows_sys::Win32::Security::Credentials::{
            CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        };
        use crate::adapters::platform::crypto_util::wipe_bytes;

        let (sc, acc) = validate_credential_key(ns, scope, account)?;
        if password.len() > MAX_WIN_CRED_BLOB_BYTES {
            return Err(ApiError::new(
                "CRED_TOO_LARGE",
                "Secret exceeds Windows Credential Manager maximum size (2560 bytes).",
            ));
        }

        let mut target = to_wide_null(&target_key(ns, sc, acc));
        let mut user = to_wide_null(acc);
        let mut secret = password.as_bytes().to_vec();

        let cred = CREDENTIALW {
            Flags: 0,
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            Comment: ptr::null_mut(),
            LastWritten: unsafe { std::mem::zeroed() },
            CredentialBlobSize: secret.len() as u32,
            CredentialBlob: secret.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            AttributeCount: 0,
            Attributes: ptr::null_mut(),
            TargetAlias: ptr::null_mut(),
            UserName: user.as_mut_ptr(),
        };

        let ok = unsafe { CredWriteW(&cred, 0) };
        wipe_bytes(&mut secret);

        if ok == 0 {
            return Err(ApiError::new(
                "CRED_WRITE_FAILED",
                "Failed to write credential into Windows Credential Manager.",
            ));
        }
        Ok(())
    }

    fn load_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<Option<String>, ApiError> {
        use std::ptr;
        use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND};
        use windows_sys::Win32::Security::Credentials::{
            CredFree, CredReadW, CREDENTIALW, CRED_TYPE_GENERIC,
        };

        let Ok((sc, acc)) = validate_credential_key(ns, scope, account) else { return Ok(None); };

        let target = to_wide_null(&target_key(ns, sc, acc));
        let mut raw_ptr: *mut CREDENTIALW = ptr::null_mut();
        let ok = unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw_ptr) };

        if ok == 0 {
            let err = unsafe { GetLastError() };
            if err == ERROR_NOT_FOUND { return Ok(None); }
            return Err(ApiError::new(
                "CRED_READ_FAILED",
                format!("Windows Credential Manager read failed (code {err})."),
            ));
        }

        let password = unsafe {
            let cred = &*raw_ptr;
            let bytes = if cred.CredentialBlob.is_null() || cred.CredentialBlobSize == 0 {
                &[]
            } else {
                std::slice::from_raw_parts(cred.CredentialBlob, cred.CredentialBlobSize as usize)
            };
            let text = String::from_utf8(bytes.to_vec())
                .map_err(|_| ApiError::new("CRED_DECODE_ERROR", "Stored credential is not valid UTF-8."));
            CredFree(raw_ptr.cast());
            text?
        };
        Ok(Some(password))
    }

    fn delete_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<(), ApiError> {
        use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND};
        use windows_sys::Win32::Security::Credentials::{CredDeleteW, CRED_TYPE_GENERIC};

        let Ok((sc, acc)) = validate_credential_key(ns, scope, account) else { return Ok(()); };
        let target = to_wide_null(&target_key(ns, sc, acc));
        let ok = unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            if err != ERROR_NOT_FOUND {
                return Err(ApiError::new(
                    "CRED_DELETE_FAILED",
                    format!("Windows Credential Manager delete failed (code {err})."),
                ));
            }
        }
        Ok(())
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
impl CredentialStorePort for WindowsCredentialStore {
    fn save_secret(&self, ns: CredentialNamespace, scope: &str, account: &str, password: &str) -> Result<(), ApiError> {
        super::unix_credentials::save_secret(ns, scope, account, password)
    }
    fn load_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<Option<String>, ApiError> {
        super::unix_credentials::load_secret(ns, scope, account)
    }
    fn delete_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<(), ApiError> {
        super::unix_credentials::delete_secret(ns, scope, account)
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
impl CredentialStorePort for WindowsCredentialStore {
    fn save_secret(&self, _: CredentialNamespace, _: &str, _: &str, _: &str) -> Result<(), ApiError> {
        Err(ApiError::new("UNSUPPORTED_OS", "No native credential store is available on this OS."))
    }
    fn load_secret(&self, _: CredentialNamespace, _: &str, _: &str) -> Result<Option<String>, ApiError> { Ok(None) }
    fn delete_secret(&self, _: CredentialNamespace, _: &str, _: &str) -> Result<(), ApiError> { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_disjoint_target_keys_per_namespace() {
        let mt5 = target_key(CredentialNamespace::Mt5, "Broker", "12345");
        let ai = target_key(CredentialNamespace::AiProvider, "provider", "openai");
        let data = target_key(CredentialNamespace::DataProvider, "provider", "finnhub");
        assert_eq!(mt5, "TAVI:MT5:Broker:12345");
        assert_eq!(ai, "TAVI:AI:provider:openai");
        assert_eq!(data, "TAVI:DATA:provider:finnhub");
    }
}

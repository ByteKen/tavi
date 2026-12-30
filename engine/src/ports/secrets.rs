use crate::domain::market::ApiError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CredentialNamespace {
    Mt5,
    AiProvider,
    DataProvider,
    /// Read/delete-only compatibility slot for migrating pre-namespace AI/Data API keys
    /// stored under `TAVI:MT5:{AI_PROVIDER|DATA_PROVIDER}:<provider>`.
    LegacyProviderCompat,
}

impl CredentialNamespace {
    pub fn target_prefix(self) -> &'static str {
        match self {
            Self::Mt5 | Self::LegacyProviderCompat => "TAVI:MT5",
            Self::AiProvider => "TAVI:AI",
            Self::DataProvider => "TAVI:DATA",
        }
    }

    pub fn linux_service(self) -> &'static str {
        match self {
            Self::Mt5 | Self::LegacyProviderCompat => "tavi-mt5",
            Self::AiProvider => "tavi-ai",
            Self::DataProvider => "tavi-data",
        }
    }
}

pub fn validate_credential_key<'a>(
    ns: CredentialNamespace,
    scope: &'a str,
    account: &'a str,
) -> Result<(&'a str, &'a str), ApiError> {
    let (s, a) = (scope.trim(), account.trim());
    if s.is_empty() || a.is_empty() {
        return Err(ApiError::new("CRED_INVALID_KEY", "Credential scope and account key are required."));
    }
    let bad = |v: &str| v.starts_with('-') || v.contains(':') || v.chars().any(|c| c == '\0' || c.is_control());
    if bad(s) || bad(a) {
        return Err(ApiError::new(
            "CRED_INVALID_KEY",
            "Credential keys cannot contain control characters, colons, or start with '-'.",
        ));
    }
    let is_legacy_reserved = s.eq_ignore_ascii_case("AI_PROVIDER") || s.eq_ignore_ascii_case("DATA_PROVIDER");
    if ns == CredentialNamespace::Mt5 && is_legacy_reserved {
        return Err(ApiError::new("CRED_RESERVED_SCOPE", "Server name conflicts with a reserved internal namespace."));
    }
    if ns == CredentialNamespace::LegacyProviderCompat && !is_legacy_reserved {
        return Err(ApiError::new("CRED_INVALID_KEY", "Legacy compatibility namespace is restricted to provider keys."));
    }
    Ok((s, a))
}

pub trait CredentialStorePort: Send + Sync {
    fn save_secret(&self, ns: CredentialNamespace, scope: &str, account: &str, secret: &str) -> Result<(), ApiError>;
    fn load_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<Option<String>, ApiError>;
    fn delete_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<(), ApiError>;
}

pub trait AutostartPort: Send + Sync {
    fn is_enabled(&self) -> Result<bool, ApiError>;
    fn set_enabled(&self, enabled: bool) -> Result<(), ApiError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolates_namespaces_and_blocks_injection_characters() {
        assert_eq!(CredentialNamespace::Mt5.target_prefix(), "TAVI:MT5");
        assert_eq!(CredentialNamespace::AiProvider.target_prefix(), "TAVI:AI");
        assert_eq!(CredentialNamespace::DataProvider.target_prefix(), "TAVI:DATA");
        assert!(validate_credential_key(CredentialNamespace::Mt5, "ICMarkets-Live", "512345").is_ok());
        assert!(validate_credential_key(CredentialNamespace::Mt5, "AI_PROVIDER", "openai").is_err());
        assert!(validate_credential_key(CredentialNamespace::Mt5, "DATA_PROVIDER", "finnhub").is_err());
        assert!(validate_credential_key(CredentialNamespace::AiProvider, "provider", "openai").is_ok());
        assert!(validate_credential_key(CredentialNamespace::Mt5, "Broker:Spoof", "123").is_err());
        assert!(validate_credential_key(CredentialNamespace::Mt5, "-flag", "123").is_err());
        assert!(validate_credential_key(CredentialNamespace::Mt5, "Broker\0Null", "123").is_err());
        assert!(validate_credential_key(CredentialNamespace::LegacyProviderCompat, "AI_PROVIDER", "openai").is_ok());
        assert!(validate_credential_key(CredentialNamespace::LegacyProviderCompat, "Broker", "123").is_err());
    }
}

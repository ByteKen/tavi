use std::path::Path;
use crate::adapters::platform::crypto_util::write_private_file_atomic;
use crate::domain::chat::mask_api_key;
use crate::domain::data_source::{
    DataSourceConfig, DataSourceKeyStatus, DataSourceKind,
    DataSourceSettingsResponse, DataSourceStatus,
};
use crate::domain::data_source::presets::data_provider_presets;
use crate::domain::market::ApiError;
use crate::ports::secrets::{CredentialNamespace, CredentialStorePort};

const CONFIG_FILE_NAME: &str = "data_source_config.json";
const VAULT_SCOPE: &str = "provider";
const LEGACY_VAULT_SCOPE: &str = "DATA_PROVIDER";

pub fn load_data_source_config(app_dir: &Path) -> DataSourceConfig {
    let path = app_dir.join(CONFIG_FILE_NAME);
    let Ok(text) = std::fs::read_to_string(path) else {
        return DataSourceConfig::default();
    };
    serde_json::from_str::<DataSourceConfig>(&text).unwrap_or_default()
}

pub fn save_data_source_config(
    app_dir: &Path,
    cfg: &DataSourceConfig,
) -> Result<DataSourceConfig, ApiError> {
    let path = app_dir.join(CONFIG_FILE_NAME);
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| ApiError::new("DATA_CONFIG_SERIALIZE", format!("Failed to serialize data source config: {e}")))?;
    write_private_file_atomic(&path, json.as_bytes())
        .map_err(|e| ApiError::new("DATA_CONFIG_WRITE", format!("Failed to write data source config: {e}")))?;
    Ok(cfg.clone())
}

pub fn save_data_source_key(
    creds: &dyn CredentialStorePort,
    provider: DataSourceKind,
    raw_key: &str,
) -> Result<DataSourceKeyStatus, ApiError> {
    if !provider.requires_api_key() {
        return Err(ApiError::new(
            "DATA_KEY_NOT_REQUIRED",
            format!("{} does not require an API key.", provider.display_name()),
        ));
    }
    let key = raw_key.trim();
    if key.is_empty() {
        return Err(ApiError::new("DATA_EMPTY_KEY", "API key cannot be empty."));
    }
    if key.chars().any(char::is_control) {
        return Err(ApiError::new("DATA_INVALID_KEY", "API key contains invalid control characters."));
    }
    creds.save_secret(CredentialNamespace::DataProvider, VAULT_SCOPE, provider.as_str(), key)?;
    let _ = creds.delete_secret(CredentialNamespace::LegacyProviderCompat, LEGACY_VAULT_SCOPE, provider.as_str());
    Ok(DataSourceKeyStatus {
        provider,
        configured: true,
        key_hint: Some(mask_api_key(key)),
        requires_key: true,
    })
}

pub fn load_data_source_key(
    creds: &dyn CredentialStorePort,
    provider: DataSourceKind,
) -> Result<Option<String>, ApiError> {
    if !provider.requires_api_key() {
        return Ok(None);
    }
    if let Some(found) = creds
        .load_secret(CredentialNamespace::DataProvider, VAULT_SCOPE, provider.as_str())?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        return Ok(Some(found));
    }
    if let Some(legacy) = creds
        .load_secret(CredentialNamespace::LegacyProviderCompat, LEGACY_VAULT_SCOPE, provider.as_str())?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        if creds.save_secret(CredentialNamespace::DataProvider, VAULT_SCOPE, provider.as_str(), &legacy).is_ok() {
            let _ = creds.delete_secret(CredentialNamespace::LegacyProviderCompat, LEGACY_VAULT_SCOPE, provider.as_str());
        }
        return Ok(Some(legacy));
    }
    Ok(None)
}

pub fn delete_data_source_key(
    creds: &dyn CredentialStorePort,
    provider: DataSourceKind,
) -> Result<DataSourceKeyStatus, ApiError> {
    if provider.requires_api_key() {
        creds.delete_secret(CredentialNamespace::DataProvider, VAULT_SCOPE, provider.as_str())?;
        let _ = creds.delete_secret(CredentialNamespace::LegacyProviderCompat, LEGACY_VAULT_SCOPE, provider.as_str());
    }
    Ok(DataSourceKeyStatus {
        provider,
        configured: false,
        key_hint: None,
        requires_key: provider.requires_api_key(),
    })
}

pub fn load_all_data_key_statuses(creds: &dyn CredentialStorePort) -> Vec<DataSourceKeyStatus> {
    DataSourceKind::ALL
        .iter()
        .map(|&provider| {
            let requires_key = provider.requires_api_key();
            let key = if requires_key {
                load_data_source_key(creds, provider).ok().flatten()
            } else {
                None
            };
            DataSourceKeyStatus {
                provider,
                configured: !requires_key || key.is_some(),
                key_hint: key.as_deref().map(mask_api_key),
                requires_key,
            }
        })
        .collect()
}

pub fn build_data_settings_response(
    app_dir: &Path,
    creds: &dyn CredentialStorePort,
    status: DataSourceStatus,
) -> DataSourceSettingsResponse {
    DataSourceSettingsResponse {
        config: load_data_source_config(app_dir),
        key_statuses: load_all_data_key_statuses(creds),
        presets: data_provider_presets(),
        status,
    }
}

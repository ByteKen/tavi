use std::sync::Arc;
use tauri::{State, WebviewWindow};
use crate::adapters::{
    brand_logo_cache::get_or_fetch_brand_logo,
    data_api::{
        alpaca, binance, coinbase, dispatch, mtf_source::MtfApiSource, oanda, okx,
        poller::DataApiRuntime, twelvedata,
        store::{build_data_settings_response, delete_data_source_key, save_data_source_config, save_data_source_key},
    },
    mtf_cache::spawn_mtf_prewarm_with_api,
};
use crate::domain::bridge_protocol::EaOutboundMsg;
use crate::domain::data_source::{
    DataSourceConfig, DataSourceKeyStatus, DataSourceKind, DataSourceSettingsResponse,
    DataSourceTestResult, OandaEnvironment,
};
use crate::domain::data_source::router::warehouse_symbol_key;
use crate::domain::market::{ApiError, Bar, BrokerSymbolsCatalog};
use crate::handlers::backtest_handler::BacktestWarehouseState;
use crate::handlers::terminal_handler::AppState;

pub struct DataSourceRuntimeState(pub Arc<DataApiRuntime>);

#[tauri::command]
pub async fn get_data_source_settings(
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
) -> Result<DataSourceSettingsResponse, ApiError> {
    let (app_dir, creds, status) = (state.app_dir.clone(), Arc::clone(&state.credentials), data_rt.0.status());
    tokio::task::spawn_blocking(move || build_data_settings_response(&app_dir, creds.as_ref(), status))
        .await
        .map_err(|e| ApiError::new("DATA_SETTINGS_ERR", format!("Failed to load data source settings: {e}")))
}

#[tauri::command]
pub async fn save_data_source_settings(
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    config: DataSourceConfig,
) -> Result<DataSourceSettingsResponse, ApiError> {
    let prev_source = data_rt.0.config().active_source;
    let (app_dir, cfg_save) = (state.app_dir.clone(), config.clone());
    let saved = tokio::task::spawn_blocking(move || save_data_source_config(&app_dir, &cfg_save))
        .await
        .map_err(|e| ApiError::new("DATA_SAVE_TASK", format!("Failed to save data source config: {e}")))??;
    if prev_source != saved.active_source {
        state.agent_hub.clear_mtf_cache();
    }
    data_rt.0.set_config(saved);
    let (app_dir2, creds, status) = (state.app_dir.clone(), Arc::clone(&state.credentials), data_rt.0.status());
    tokio::task::spawn_blocking(move || build_data_settings_response(&app_dir2, creds.as_ref(), status))
        .await
        .map_err(|e| ApiError::new("DATA_SETTINGS_ERR", format!("Failed to reload data source settings: {e}")))
}

#[tauri::command]
pub async fn save_data_source_api_key(
    window: WebviewWindow,
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    provider: DataSourceKind,
    api_key: String,
) -> Result<DataSourceKeyStatus, ApiError> {
    if window.label() != "main" {
        return Err(ApiError::new("FORBIDDEN_WINDOW", "Data API keys can only be modified from the main window."));
    }
    let creds = Arc::clone(&state.credentials);
    let res = tokio::task::spawn_blocking(move || save_data_source_key(creds.as_ref(), provider, &api_key))
        .await
        .map_err(|e| ApiError::new("DATA_CRED_TASK", format!("Credential task failed: {e}")))??;
    // If the user previously paused this provider, saving a key automatically re-enables it.
    let mut cfg = data_rt.0.config();
    if cfg.disabled_sources.contains(&provider) {
        cfg.disabled_sources.retain(|p| *p != provider);
        let (app_dir, cfg_save) = (state.app_dir.clone(), cfg.clone());
        let _ = tokio::task::spawn_blocking(move || save_data_source_config(&app_dir, &cfg_save)).await;
        data_rt.0.set_config(cfg);
    }
    data_rt.0.notify_key_changed();
    Ok(res)
}

#[tauri::command]
pub async fn delete_data_source_api_key(
    window: WebviewWindow,
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    provider: DataSourceKind,
) -> Result<DataSourceKeyStatus, ApiError> {
    if window.label() != "main" {
        return Err(ApiError::new("FORBIDDEN_WINDOW", "Data API keys can only be modified from the main window."));
    }
    let creds = Arc::clone(&state.credentials);
    let res = tokio::task::spawn_blocking(move || delete_data_source_key(creds.as_ref(), provider))
        .await
        .map_err(|e| ApiError::new("DATA_CRED_TASK", format!("Credential task failed: {e}")))??;
    data_rt.0.notify_key_changed();
    Ok(res)
}

#[tauri::command]
pub async fn test_data_source_connection(
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    provider: DataSourceKind,
    api_key_override: Option<String>,
    oanda_env: Option<OandaEnvironment>,
) -> Result<DataSourceTestResult, ApiError> {
    let ovr = api_key_override.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    match provider {
        DataSourceKind::Auto => Ok(binance::test_connection(&data_rt.0.rest_http).await),
        DataSourceKind::Mt5 => {
            let live = state.bridge.stats();
            Ok(DataSourceTestResult {
                provider, ok: live.connected, latency_ms: live.rtt_ms.round() as u64,
                detail: if live.connected { format!("Connected to MT5 #{} ({})", live.login, live.server) } else { "MetaTrader 5 bridge is not connected.".into() },
                sample_price: None, rate_limit_remaining: None,
            })
        }
        DataSourceKind::Binance => Ok(binance::test_connection(&data_rt.0.rest_http).await),
        DataSourceKind::Coinbase => Ok(coinbase::test_connection(&data_rt.0.rest_http).await),
        DataSourceKind::Okx => Ok(okx::test_connection(&data_rt.0.rest_http).await),
        DataSourceKind::Alpaca => {
            let key = match ovr { Some(k) => k, None => dispatch::load_provider_key(&state.credentials, provider).await? };
            Ok(alpaca::test_connection(&data_rt.0.rest_http, &key).await)
        }
        DataSourceKind::TwelveData => {
            let key = match ovr { Some(k) => k, None => dispatch::load_provider_key(&state.credentials, provider).await? };
            Ok(twelvedata::test_connection(&data_rt.0.rest_http, &key).await)
        }
        DataSourceKind::Oanda => {
            let key = match ovr { Some(k) => k, None => dispatch::load_provider_key(&state.credentials, provider).await? };
            let env = oanda_env.unwrap_or_else(|| data_rt.0.config().oanda_env);
            Ok(oanda::test_connection(&data_rt.0.rest_http, &key, env).await)
        }
    }
}

#[tauri::command]
pub async fn fetch_market_history(
    state: State<'_, AppState>,
    warehouse: State<'_, BacktestWarehouseState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    api_source: State<'_, Arc<MtfApiSource>>,
    symbol: String,
    timeframe: String,
    count: Option<u32>,
    before_time: Option<i64>,
) -> Result<Vec<Bar>, ApiError> {
    let req_count = count.unwrap_or(1_500);
    let (bars, resolved) = dispatch::fetch_routed_history(&state, &data_rt.0, &symbol, &timeframe, req_count, before_time).await?;
    if !bars.is_empty() {
        let wh_sym = warehouse_symbol_key(resolved, &symbol);
        let (wh, tf_wh, b_wh) = (Arc::clone(&warehouse.0), timeframe.clone(), bars.clone());
        tokio::task::spawn_blocking(move || { let _ = wh.upsert_bars(&wh_sym, &tf_wh, &b_wh); });
    }
    if before_time.is_none() {
        state.agent_hub.record_history(&symbol, &timeframe, &bars);
        spawn_mtf_prewarm_with_api(Arc::clone(&state.agent_hub), Arc::clone(&state.bridge), Arc::clone(&api_source), symbol);
    }
    Ok(bars)
}

#[tauri::command]
pub async fn subscribe_market_stream(
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    symbols: Vec<String>,
    timeframe: String,
) -> Result<(), ApiError> {
    let first = symbols.first().cloned().unwrap_or_else(|| "BTCUSD".into());
    state.agent_hub.set_active_stream(Some(&first), &timeframe);
    let route = dispatch::resolve_route_for_app(&state, &data_rt.0, &first).await;
    data_rt.0.set_target(first.clone(), timeframe.clone());
    if route.provider == DataSourceKind::Mt5 {
        let _ = state.bridge.send_raw(&EaOutboundMsg::Subscribe { symbols, timeframe });
    }
    Ok(())
}

#[tauri::command]
pub async fn search_market_symbols(
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    query: String,
    limit: Option<u32>,
) -> Result<BrokerSymbolsCatalog, ApiError> {
    dispatch::search_routed_symbols(&state, &data_rt.0, &query, limit.unwrap_or(60)).await
}

#[tauri::command]
pub async fn get_brand_logo(
    state: State<'_, AppState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    brand: String,
) -> Result<Option<String>, ApiError> {
    Ok(get_or_fetch_brand_logo(&data_rt.0.rest_http, &state.app_dir, &brand).await)
}

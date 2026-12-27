use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use crate::adapters::data_api::dispatch::resolve_route_for_app;
use crate::adapters::storage::sqlite_bar_warehouse::SqliteBarWarehouse;
use crate::domain::backtest::{
    prop_firm_presets, BarWarehouseStats, PropFirmMatchSummary, PropFirmRule, StressTestRequest,
    StressTestResult, StressTradeInput,
};
use crate::domain::data_source::DataSourceKind;
use crate::domain::data_source::router::{crypto_failover_chain, warehouse_symbol_key};
use crate::domain::market::{ApiError, Bar};
use crate::handlers::data_source_handler::{fetch_active_source_history, DataSourceRuntimeState};
use crate::handlers::terminal_handler::AppState;
use crate::use_cases::backtest::stress::{match_prop_firm_challenges, run_monte_carlo_stress_test};

pub struct BacktestWarehouseState(pub Arc<SqliteBarWarehouse>);

async fn resolve_wh_key(
    state: &AppState, warehouse: &SqliteBarWarehouse, data_rt: &DataSourceRuntimeState, symbol: &str, timeframe: &str,
) -> String {
    let route = resolve_route_for_app(state, &data_rt.0, symbol).await;
    let primary = warehouse_symbol_key(route.provider, symbol);
    if !route.provider.is_zero_key_crypto() || route.explicit_prefix {
        return primary;
    }
    let cfg = data_rt.0.config();
    let chain = crypto_failover_chain(route.provider, &cfg, false);
    if chain.len() <= 1 { return primary; }
    if warehouse.stats(&primary, timeframe).map(|s| s.bar_count).unwrap_or(0) > 0 {
        return primary;
    }
    for alt in chain.into_iter().skip(1) {
        let alt_key = warehouse_symbol_key(alt, symbol);
        if warehouse.stats(&alt_key, timeframe).map(|s| s.bar_count).unwrap_or(0) > 0 {
            return alt_key;
        }
    }
    primary
}

#[tauri::command]
pub async fn backtest_warehouse_stats(
    state: State<'_, AppState>,
    warehouse: State<'_, BacktestWarehouseState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    symbol: String,
    timeframe: String,
) -> Result<BarWarehouseStats, ApiError> {
    let wh_sym = resolve_wh_key(&state, &warehouse.0, &data_rt, &symbol, &timeframe).await;
    let wh = Arc::clone(&warehouse.0);
    let mut stats = tokio::task::spawn_blocking(move || wh.stats(&wh_sym, &timeframe))
        .await
        .map_err(|e| ApiError::new("WAREHOUSE_TASK_ERR", format!("Warehouse stats failed: {e}")))??;
    stats.symbol = symbol;
    Ok(stats)
}

#[tauri::command]
pub async fn backtest_load_warehouse_bars(
    state: State<'_, AppState>,
    warehouse: State<'_, BacktestWarehouseState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    symbol: String,
    timeframe: String,
    from_time: Option<i64>,
    to_time: Option<i64>,
    max_bars: Option<usize>,
) -> Result<Vec<Bar>, ApiError> {
    let wh_sym = resolve_wh_key(&state, &warehouse.0, &data_rt, &symbol, &timeframe).await;
    let wh = Arc::clone(&warehouse.0);
    tokio::task::spawn_blocking(move || wh.load_bars(&wh_sym, &timeframe, from_time, to_time, max_bars))
        .await
        .map_err(|e| ApiError::new("WAREHOUSE_TASK_ERR", format!("Warehouse load failed: {e}")))?
}

#[tauri::command]
pub async fn backtest_save_warehouse_bars(
    state: State<'_, AppState>,
    warehouse: State<'_, BacktestWarehouseState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    symbol: String,
    timeframe: String,
    bars: Vec<Bar>,
) -> Result<BarWarehouseStats, ApiError> {
    let wh_sym = resolve_wh_key(&state, &warehouse.0, &data_rt, &symbol, &timeframe).await;
    let wh = Arc::clone(&warehouse.0);
    let mut stats = tokio::task::spawn_blocking(move || wh.upsert_bars(&wh_sym, &timeframe, &bars))
        .await
        .map_err(|e| ApiError::new("WAREHOUSE_TASK_ERR", format!("Warehouse save failed: {e}")))??;
    stats.symbol = symbol;
    Ok(stats)
}

#[tauri::command]
pub async fn backtest_clear_warehouse(
    state: State<'_, AppState>,
    warehouse: State<'_, BacktestWarehouseState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    symbol: String,
    timeframe: String,
) -> Result<(), ApiError> {
    let wh_sym = resolve_wh_key(&state, &warehouse.0, &data_rt, &symbol, &timeframe).await;
    let wh = Arc::clone(&warehouse.0);
    tokio::task::spawn_blocking(move || wh.clear_series(&wh_sym, &timeframe))
        .await
        .map_err(|e| ApiError::new("WAREHOUSE_TASK_ERR", format!("Warehouse clear failed: {e}")))?
}

/// Pulls deep history pages directly inside Rust (from MT5 or the active Market Data API),
/// storing each venue under an isolated warehouse series key to prevent price collisions.
#[tauri::command]
pub async fn backtest_sync_mt5_history(
    app: AppHandle,
    state: State<'_, AppState>,
    warehouse: State<'_, BacktestWarehouseState>,
    data_rt: State<'_, DataSourceRuntimeState>,
    symbol: String,
    timeframe: String,
    wire_timeframe: Option<String>,
    target_bars: Option<usize>,
    target_from_time: Option<i64>,
) -> Result<BarWarehouseStats, ApiError> {
    let wire_tf = wire_timeframe.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| timeframe.clone());
    let goal = target_bars.unwrap_or(50_000).clamp(1_500, 200_000);
    let route = resolve_route_for_app(&state, &data_rt.0, &symbol).await;
    let existing_key = resolve_wh_key(&state, &warehouse.0, &data_rt, &symbol, &wire_tf).await;
    let existing_stats = {
        let (wh, k, tf) = (Arc::clone(&warehouse.0), existing_key.clone(), wire_tf.clone());
        tokio::task::spawn_blocking(move || wh.stats(&k, &tf)).await.ok().and_then(Result::ok)
    };
    let reuse_td_head = route.provider == DataSourceKind::TwelveData
        && existing_stats.as_ref().is_some_and(|s| s.bar_count >= 100 && s.earliest_time.is_some());

    let (resolved, wh_sym, mut stats) = if reuse_td_head {
        let mut s = existing_stats.unwrap();
        s.symbol = symbol.clone();
        (DataSourceKind::TwelveData, existing_key, s)
    } else {
        let (head, res_kind) = fetch_active_source_history(&state, &data_rt.0, &symbol, &wire_tf, 5_000, None, Some(&app)).await?;
        let key = warehouse_symbol_key(res_kind, &symbol);
        let (wh, s_init, t_init) = (Arc::clone(&warehouse.0), key.clone(), wire_tf.clone());
        let mut s = tokio::task::spawn_blocking(move || wh.upsert_bars(&s_init, &t_init, &head))
            .await
            .map_err(|e| ApiError::new("WAREHOUSE_TASK_ERR", format!("Warehouse upsert failed: {e}")))??;
        s.symbol = symbol.clone();
        (res_kind, key, s)
    };
    let max_pages = if resolved == DataSourceKind::TwelveData { 3 } else { 42 };
    let _ = app.emit("tavi://backtest-sync-progress", &stats);

    let mut before = stats.earliest_time;
    for _page in 0..max_pages {
        let hit_target = stats.bar_count >= goal;
        let hit_from = target_from_time.is_some_and(|ft| stats.earliest_time.is_some_and(|et| et <= ft));
        if hit_target && (target_from_time.is_none() || hit_from) { break; }
        if target_from_time.is_some() && hit_from && stats.bar_count >= 500 { break; }
        let Some(cursor) = before else { break };
        let Ok((chunk, _)) = fetch_active_source_history(&state, &data_rt.0, &symbol, &wire_tf, 5_000, Some(cursor), Some(&app)).await else { break };
        let older_only: Vec<Bar> = chunk.into_iter().filter(|b| b.time < cursor).collect();
        if older_only.is_empty() { break; }
        let prev_count = stats.bar_count;
        let wh_page = Arc::clone(&warehouse.0);
        let (s_p, t_p) = (wh_sym.clone(), wire_tf.clone());
        stats = tokio::task::spawn_blocking(move || wh_page.upsert_bars(&s_p, &t_p, &older_only))
            .await
            .map_err(|e| ApiError::new("WAREHOUSE_TASK_ERR", format!("Warehouse upsert failed: {e}")))??;
        stats.symbol = symbol.clone();
        let _ = app.emit("tavi://backtest-sync-progress", &stats);
        if stats.bar_count <= prev_count || stats.earliest_time == before { break; }
        before = stats.earliest_time;
    }

    Ok(stats)
}

#[tauri::command]
pub fn backtest_prop_firm_presets() -> Vec<PropFirmRule> { prop_firm_presets() }

#[tauri::command]
pub async fn backtest_run_stress_test(request: StressTestRequest) -> Result<StressTestResult, ApiError> {
    tokio::task::spawn_blocking(move || run_monte_carlo_stress_test(&request))
        .await
        .map_err(|e| ApiError::new("STRESS_TASK_ERR", format!("Stress test failed: {e}")))?
}

#[tauri::command]
pub async fn backtest_match_prop_firms(
    trades: Vec<StressTradeInput>,
    initial_capital: f64,
    simulations: Option<usize>,
    seed: Option<u64>,
) -> Result<PropFirmMatchSummary, ApiError> {
    let (sims, s) = (simulations.unwrap_or(1_000), seed.unwrap_or(2026_0701));
    tokio::task::spawn_blocking(move || match_prop_firm_challenges(&trades, initial_capital, sims, s))
        .await
        .map_err(|e| ApiError::new("STRESS_TASK_ERR", format!("Prop-firm match failed: {e}")))?
}

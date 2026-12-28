use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::task::JoinSet;
use crate::adapters::agent::{hub::AgentHub, hub_context::now_utc_secs};
use crate::adapters::data_api::{
    dispatch::{fetch_routed_history_parts, resolve_route_with_creds},
    poller::DataApiRuntime,
};
use crate::adapters::mt5::bridge::Mt5BridgeServer;
use crate::adapters::storage::sqlite_bar_warehouse::SqliteBarWarehouse;
use crate::domain::context_v2::MIN_BARS_FOR_READY;
use crate::domain::data_source::router::{
    classify_symbol, crypto_failover_chain, warehouse_symbol_key, ResolvedRoute, SymbolAssetClass,
};
use crate::domain::data_source::DataSourceKind;
use crate::domain::market::Bar;
use crate::ports::secrets::CredentialStorePort;
use crate::use_cases::market_context::structure_indicators::{normalize_timeframe, timeframe_seconds};

pub const MTF_API_TIMEOUT: Duration = Duration::from_millis(4_500);
const MTF_FETCH_COUNT: u32 = 300;
const BG_API_COOLDOWN: Duration = Duration::from_secs(60);
const ON_DEMAND_RETRY_COOLDOWN: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MtfWarmMode {
    /// Background UI refresh or symbol-load pre-warm: warehouse-only for quota-strict Twelve Data.
    Background,
    /// Explicit agent/MCP query: checks warehouse first, then fetches missing timeframes on demand.
    OnDemand,
}

/// Warehouse-first, quota-aware multi-timeframe bar provider shared across MCP, AI Chat, and UI context.
pub struct MtfApiSource {
    pub data_rt: Arc<DataApiRuntime>,
    pub credentials: Arc<dyn CredentialStorePort>,
    pub warehouse: Arc<SqliteBarWarehouse>,
    last_net_attempt: Mutex<HashMap<String, Instant>>,
}

impl MtfApiSource {
    pub fn new(data_rt: Arc<DataApiRuntime>, credentials: Arc<dyn CredentialStorePort>, warehouse: Arc<SqliteBarWarehouse>) -> Self {
        Self { data_rt, credentials, warehouse, last_net_attempt: Mutex::new(HashMap::new()) }
    }

    pub fn is_api_mode(&self) -> bool { self.data_rt.config().active_source != DataSourceKind::Mt5 }

    pub fn effective_connection(&self, bridge: &Mt5BridgeServer, hub: &AgentHub, symbol: &str) -> (bool, f64) {
        if !self.is_api_mode() {
            let st = bridge.stats();
            return (st.connected, st.rtt_ms);
        }
        let st = self.data_rt.status();
        let connected = st.connected || hub.latest_bar_time(symbol, &hub.active_stream().1) > 0;
        (connected, 0.0)
    }

    fn allow_net_attempt(&self, key: &str, mode: MtfWarmMode) -> bool {
        let gap = match mode { MtfWarmMode::Background => BG_API_COOLDOWN, MtfWarmMode::OnDemand => ON_DEMAND_RETRY_COOLDOWN };
        let Ok(mut map) = self.last_net_attempt.lock() else { return true };
        if map.get(key).is_some_and(|t| t.elapsed() < gap) { return false; }
        if map.len() > 256 { map.retain(|_, t| t.elapsed() < BG_API_COOLDOWN); }
        map.insert(key.to_string(), Instant::now());
        true
    }

    async fn load_warehouse(&self, route: &ResolvedRoute, symbol: &str, tf: &str, count: u32) -> Vec<Bar> {
        let mut keys = vec![warehouse_symbol_key(route.provider, symbol)];
        if route.provider.is_zero_key_crypto() && !route.explicit_prefix {
            for alt in crypto_failover_chain(route.provider, &self.data_rt.config(), false).into_iter().skip(1) {
                let k = warehouse_symbol_key(alt, symbol);
                if !keys.contains(&k) { keys.push(k); }
            }
        }
        let (wh, tf_owned, max_bars) = (Arc::clone(&self.warehouse), tf.to_string(), count as usize);
        tokio::task::spawn_blocking(move || {
            for key in keys {
                if let Ok(bars) = wh.load_bars(&key, &tf_owned, None, None, Some(max_bars)) {
                    if !bars.is_empty() { return bars; }
                }
            }
            Vec::new()
        }).await.unwrap_or_default()
    }

    /// Fetches bars for MCP/context tools (warehouse-first on APIs, MT5 pipe on MT5).
    pub async fn fetch_bars(
        &self, bridge: &Mt5BridgeServer, symbol: &str, timeframe: &str,
        count: u32, timeout: Duration, mode: MtfWarmMode,
    ) -> Vec<Bar> {
        let tf = normalize_timeframe(timeframe);
        let route = resolve_route_with_creds(&self.credentials, &self.data_rt, symbol).await;
        if route.provider == DataSourceKind::Mt5 {
            if !bridge.is_connected() { return Vec::new(); }
            return bridge.request_history(route.raw_symbol, tf.to_string(), count, None, timeout).await.unwrap_or_default();
        }

        let wh_bars = self.load_warehouse(&route, symbol, tf, count).await;
        let min_ok = (count as usize / 2).clamp(MIN_BARS_FOR_READY, 250);
        if is_series_fresh(route.provider, &route.raw_symbol, tf, &wh_bars, min_ok, now_utc_secs()) {
            return wh_bars;
        }

        let allow_network = mode == MtfWarmMode::OnDemand || route.provider != DataSourceKind::TwelveData;
        let attempt_key = format!("{}:{}:{}", route.provider.as_str(), symbol.trim().to_ascii_uppercase(), tf);
        if !allow_network || !self.allow_net_attempt(&attempt_key, mode) {
            return wh_bars;
        }

        let fetched = tokio::time::timeout(
            timeout,
            fetch_routed_history_parts(bridge, &self.credentials, &self.data_rt, symbol, tf, count, None),
        ).await;
        if let Ok(Ok((bars, resolved))) = fetched {
            if !bars.is_empty() {
                let (wh, wh_key, tf_wh, copy) = (Arc::clone(&self.warehouse), warehouse_symbol_key(resolved, symbol), tf.to_string(), bars.clone());
                tokio::task::spawn_blocking(move || { let _ = wh.upsert_bars(&wh_key, &tf_wh, &copy); });
                return bars;
            }
        }
        wh_bars
    }

    /// Warms missing or stale timeframes in `hub` without burning Twelve Data quota in the background.
    pub async fn warm_targets(
        self: &Arc<Self>, hub: &Arc<AgentHub>, bridge: &Arc<Mt5BridgeServer>,
        symbol: &str, targets: &[&str], mode: MtfWarmMode,
    ) {
        let sym = symbol.trim().to_string();
        if sym.is_empty() { return; }
        let stale = hub.stale_timeframes(&sym, targets);
        if stale.is_empty() { return; }

        let route = resolve_route_with_creds(&self.credentials, &self.data_rt, &sym).await;
        if route.provider == DataSourceKind::Mt5 {
            crate::adapters::mtf_cache::ensure_mtf_warm(hub, bridge, &sym, targets).await;
            return;
        }

        let now_s = now_utc_secs();
        let need: Vec<&'static str> = stale.into_iter().filter(|&tf| {
            let existing = hub.cached_bars(&sym, tf);
            !is_series_fresh(route.provider, &route.raw_symbol, tf, &existing, MIN_BARS_FOR_READY, now_s)
        }).collect();
        if need.is_empty() { return; }

        // Keep Twelve Data fetches strictly sequential so the requested TF gets first credit
        // and td_guard never races multiple concurrent bursts against the 8/min free tier.
        if route.provider == DataSourceKind::TwelveData {
            for tf in need {
                let bars = self.fetch_bars(bridge, &sym, tf, MTF_FETCH_COUNT, MTF_API_TIMEOUT, mode).await;
                if bars.len() >= MIN_BARS_FOR_READY { hub.record_history(&sym, tf, &bars); }
                else if mode == MtfWarmMode::OnDemand { hub.mark_tf_failed(&sym, tf); }
            }
            return;
        }

        let mut set = JoinSet::new();
        for tf in need {
            let (src, b, s) = (Arc::clone(self), Arc::clone(bridge), sym.clone());
            set.spawn(async move { (tf, src.fetch_bars(&b, &s, tf, MTF_FETCH_COUNT, MTF_API_TIMEOUT, mode).await) });
        }
        while let Some(joined) = set.join_next().await {
            if let Ok((tf, bars)) = joined {
                if bars.len() >= MIN_BARS_FOR_READY { hub.record_history(&sym, tf, &bars); }
                else { hub.mark_tf_failed(&sym, tf); }
            }
        }
    }
}

/// True only during the UTC FX/Metals/Equity weekend close window (Fri 22:00 UTC to Sun 21:30 UTC).
pub fn is_weekend_closed_utc(raw_symbol: &str, now_unix: i64) -> bool {
    if now_unix <= 0 || classify_symbol(raw_symbol) == SymbolAssetClass::Crypto { return false; }
    let day = now_unix.div_euclid(86_400).rem_euclid(7); // 0=Thu, 1=Fri, 2=Sat, 3=Sun
    let sec = now_unix.rem_euclid(86_400);
    (day == 1 && sec >= 22 * 3_600) || day == 2 || (day == 3 && sec < 21 * 3_600 + 1_800)
}

/// Checks whether cached OHLCV bars are dense and recent enough to skip a remote API request.
pub fn is_series_fresh(
    provider: DataSourceKind, raw_symbol: &str, timeframe: &str, bars: &[Bar], min_bars: usize, now_unix: i64,
) -> bool {
    if bars.len() < min_bars.max(MIN_BARS_FOR_READY) { return false; }
    let Some(last) = bars.last() else { return false };
    if last.time <= 0 || now_unix <= 0 { return true; }
    let age = now_unix - last.time;
    if age < 0 { return true; }
    if is_weekend_closed_utc(raw_symbol, now_unix) { return age <= 72 * 3_600; }
    let tf_secs = timeframe_seconds(normalize_timeframe(timeframe)).max(60);
    let grace = if provider == DataSourceKind::TwelveData { tf_secs.max(300) } else if tf_secs >= 86_400 { 3_600 } else { 60 };
    age <= tf_secs + grace
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_series(count: usize, step: i64, last_time: i64) -> Vec<Bar> {
        (0..count).map(|i| Bar {
            time: last_time - ((count - 1 - i) as i64) * step,
            open: 100.0, high: 101.0, low: 99.0, close: 100.5, volume: 10,
        }).collect()
    }

    #[test]
    fn freshness_respects_weekend_window_and_rejects_stale_weekday_bars() {
        let sun = 1_798_372_800i64; // Sunday 2026-12-27 12:00 UTC
        let gold_bars = mk_series(40, 3_600, sun - 38 * 3_600);
        assert!(is_series_fresh(DataSourceKind::TwelveData, "XAU/USD", "1H", &gold_bars, 30, sun));
        assert!(!is_series_fresh(DataSourceKind::Binance, "BTC/USD", "1H", &gold_bars, 30, sun));

        let tue = sun + 2 * 86_400;
        assert!(!is_series_fresh(DataSourceKind::TwelveData, "XAU/USD", "1H", &gold_bars, 30, tue));
        let fresh_1h = mk_series(40, 3_600, tue - 1_200);
        assert!(is_series_fresh(DataSourceKind::TwelveData, "XAU/USD", "1H", &fresh_1h, 30, tue));
        assert!(is_series_fresh(DataSourceKind::Binance, "BTC/USD", "1H", &fresh_1h, 30, tue));
    }
}

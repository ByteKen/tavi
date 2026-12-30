use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex};
use std::time::Duration;
use reqwest::Client;
use tauri::{AppHandle, Emitter};
use tokio::sync::Notify;
use crate::adapters::{
    agent::hub::AgentHub, alert_engine::AlertEngine,
    data_api::{
        alpaca, dispatch::{compute_availability, fetch_crypto_quote_with_failover},
        oanda::run_oanda_stream_cycle, store::{load_data_source_config, load_data_source_key},
        td_guard, twelvedata_ws::run_twelvedata_cycle,
    },
};
use crate::domain::data_source::{
    router::{resolve_provider_for_symbol, ProviderAvailability},
    DataSourceConfig, DataSourceKind, DataSourceStatus, DataTickPayload, OandaEnvironment,
};
use crate::handlers::alert_handler::dispatch_fired_alerts;
use crate::ports::secrets::CredentialStorePort;

pub struct DataApiRuntime {
    pub rest_http: Client,
    pub stream_http: Client,
    pub ws_http: Client,
    config: Mutex<DataSourceConfig>,
    target: Mutex<(String, String)>,
    status: Mutex<DataSourceStatus>,
    pub(crate) oanda_account: Mutex<Option<(OandaEnvironment, String)>>,
    avail_cache: Mutex<Option<ProviderAvailability>>,
    key_cache: Mutex<HashMap<DataSourceKind, Option<String>>>,
    event_sink: Mutex<Option<Arc<dyn Fn(&str, serde_json::Value) + Send + Sync>>>,
    pub(crate) generation: AtomicU64,
    pub(crate) notify: Notify,
}

impl DataApiRuntime {
    pub fn new(app_dir: &PathBuf) -> Self {
        let cfg = load_data_source_config(app_dir);
        let status = build_idle_status(&cfg);
        let mk = |read_s: u64| Client::builder()
            .connect_timeout(Duration::from_secs(12)).read_timeout(Duration::from_secs(read_s))
            .redirect(reqwest::redirect::Policy::none()).tcp_keepalive(Duration::from_secs(25))
            .user_agent("Tavi-Terminal/1.0").build().unwrap_or_else(|_| Client::new());
        let ws_http = Client::builder()
            .http1_only().connect_timeout(Duration::from_secs(12)).tcp_keepalive(Duration::from_secs(20))
            .user_agent("Tavi-Terminal/1.0").build().unwrap_or_else(|_| Client::new());
        Self {
            rest_http: mk(20), stream_http: mk(45), ws_http, config: Mutex::new(cfg),
            target: Mutex::new(("BTCUSD".into(), "15m".into())), status: Mutex::new(status),
            oanda_account: Mutex::new(None), avail_cache: Mutex::new(None), key_cache: Mutex::new(HashMap::new()),
            event_sink: Mutex::new(None), generation: AtomicU64::new(1), notify: Notify::new(),
        }
    }

    pub fn set_event_sink(&self, sink: Arc<dyn Fn(&str, serde_json::Value) + Send + Sync>) {
        if let Ok(mut g) = self.event_sink.lock() { *g = Some(sink); }
    }
    pub fn config(&self) -> DataSourceConfig { self.config.lock().map(|g| g.clone()).unwrap_or_default() }
    pub fn status(&self) -> DataSourceStatus { self.status.lock().map(|g| g.clone()).unwrap_or_else(|_| build_idle_status(&DataSourceConfig::default())) }
    fn clear_secret_caches(&self) {
        if let Ok(mut acct) = self.oanda_account.lock() { *acct = None; }
        if let Ok(mut av) = self.avail_cache.lock() { *av = None; }
        if let Ok(mut kc) = self.key_cache.lock() { kc.clear(); }
    }
    pub fn set_config(&self, cfg: DataSourceConfig) {
        if let Ok(mut g) = self.config.lock() { *g = cfg.clone(); }
        self.clear_secret_caches();
        self.update_status(build_idle_status(&cfg));
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.notify.notify_waiters();
    }
    pub fn set_target(&self, symbol: String, timeframe: String) {
        let changed = self.target.lock().map(|mut g| if g.0.eq_ignore_ascii_case(&symbol) && g.1 == timeframe { false } else { *g = (symbol, timeframe); true }).unwrap_or(false);
        if changed { self.generation.fetch_add(1, Ordering::SeqCst); self.notify.notify_waiters(); }
    }
    pub fn notify_key_changed(&self) {
        self.clear_secret_caches();
        td_guard::invalidate_on_key_change();
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.notify.notify_waiters();
    }
    pub fn record_api_health(&self, resolved: Option<DataSourceKind>, ok: bool, streaming: bool, detail: String, rate_left: Option<u32>, err: Option<String>) {
        let cfg = self.config();
        let eff = resolved.unwrap_or(cfg.active_source);
        self.update_status(DataSourceStatus {
            active_source: cfg.active_source, resolved_source: resolved, connected: ok, streaming: ok && streaming,
            label: eff.short_label().into(), detail, read_only_execution: eff.is_api_source(), rate_limit_remaining: rate_left, last_error: err,
        });
    }
    fn update_status(&self, next: DataSourceStatus) {
        if let Ok(mut g) = self.status.lock() { *g = next.clone(); }
        if let Some(sink) = self.event_sink.lock().ok().and_then(|g| g.clone()) {
            if let Ok(val) = serde_json::to_value(&next) { sink("tavi://data-source-status", val); }
        }
    }
    async fn cached_availability(&self, creds: &Arc<dyn CredentialStorePort>) -> ProviderAvailability {
        if let Ok(g) = self.avail_cache.lock() { if let Some(av) = *g { return av; } }
        let av = compute_availability(creds).await;
        if let Ok(mut g) = self.avail_cache.lock() { *g = Some(av); }
        av
    }
    pub(crate) async fn cached_key(&self, creds: &Arc<dyn CredentialStorePort>, provider: DataSourceKind) -> Option<String> {
        if let Ok(g) = self.key_cache.lock() { if let Some(v) = g.get(&provider) { return v.clone(); } }
        let loaded = load_key_async(creds, provider).await;
        if let Ok(mut g) = self.key_cache.lock() { g.insert(provider, loaded.clone()); }
        loaded
    }

    pub fn spawn_poller(
        self: &Arc<Self>, app: AppHandle, creds: Arc<dyn CredentialStorePort>,
        hub: Arc<AgentHub>, alerts: Arc<AlertEngine>,
    ) {
        let rt = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                let gen = rt.generation.load(Ordering::SeqCst);
                let cfg = rt.config();
                if cfg.active_source == DataSourceKind::Mt5 { wait_until_generation_change(&rt, gen).await; continue; }
                let (symbol, tf) = rt.target.lock().map(|g| g.clone()).unwrap_or_else(|_| ("BTCUSD".into(), "15m".into()));
                let avail = rt.cached_availability(&creds).await;
                let route = resolve_provider_for_symbol(&symbol, &cfg, &avail);
                let raw = route.raw_symbol.clone();

                if cfg.active_source == DataSourceKind::Auto && !route.explicit_prefix && route.provider.requires_api_key() && !cfg.is_keyed_provider_enabled(route.provider) {
                    let msg = format!("{} paused in Combined Auto · enable in Settings", route.provider.display_name());
                    rt.record_api_health(Some(route.provider), false, false, msg.clone(), None, Some(msg));
                    wait_or_wake(&rt, gen, Duration::from_secs(10)).await;
                    continue;
                }

                match route.provider {
                    DataSourceKind::Auto | DataSourceKind::Mt5 => wait_until_generation_change(&rt, gen).await,
                    DataSourceKind::Binance | DataSourceKind::Coinbase | DataSourceKind::Okx => {
                        let delay = match fetch_crypto_quote_with_failover(&rt.rest_http, &cfg, &route, &tf).await {
                            Ok((mut tick, venue)) => {
                                tick.symbol = symbol.clone();
                                emit_data_tick(&app, &hub, &alerts, &tick);
                                rt.record_api_health(Some(venue), true, true, format!("{} live · {raw}", venue.display_name()), None, None);
                                Duration::from_millis(2_000)
                            }
                            Err((e, failed_venue)) => {
                                rt.record_api_health(Some(failed_venue), false, false, e.message.clone(), None, Some(e.message.clone()));
                                error_backoff_delay(&e.code, &e.message, Duration::from_secs(5))
                            }
                        };
                        wait_or_wake(&rt, gen, delay).await;
                    }
                    DataSourceKind::Alpaca => {
                        let delay = if let Some(k) = rt.cached_key(&creds, DataSourceKind::Alpaca).await {
                            match alpaca::fetch_quote(&rt.rest_http, &k, &raw, &tf).await {
                                Ok(mut tick) => {
                                    tick.symbol = symbol.clone();
                                    emit_data_tick(&app, &hub, &alerts, &tick);
                                    rt.record_api_health(Some(DataSourceKind::Alpaca), true, true, format!("Alpaca IEX · {raw}"), None, None);
                                    Duration::from_millis(2_000)
                                }
                                Err(e) => {
                                    rt.record_api_health(Some(DataSourceKind::Alpaca), false, false, e.message.clone(), None, Some(e.message.clone()));
                                    error_backoff_delay(&e.code, &e.message, Duration::from_secs(5))
                                }
                            }
                        } else {
                            rt.record_api_health(Some(DataSourceKind::Alpaca), false, false, "Add Alpaca or Twelve Data key in Settings -> Data Sources".into(), None, Some("Stock API key not configured".into()));
                            Duration::from_secs(15)
                        };
                        wait_or_wake(&rt, gen, delay).await;
                    }
                    DataSourceKind::TwelveData => run_twelvedata_cycle(&rt, gen, &symbol, &raw, &tf, &app, &creds, &hub, &alerts).await,
                    DataSourceKind::Oanda => run_oanda_stream_cycle(&rt, gen, cfg.oanda_env, &symbol, &raw, &tf, &app, &creds, &hub, &alerts).await,
                }
            }
        });
    }
}

pub(crate) fn error_backoff_delay(code: &str, msg: &str, default_delay: Duration) -> Duration {
    let up = format!("{} {}", code.to_ascii_uppercase(), msg.to_ascii_uppercase());
    if up.contains("AUTH") || up.contains("401") || up.contains("403") { Duration::from_secs(30) }
    else if up.contains("RATE_LIMIT") || up.contains("429") { Duration::from_secs(20) }
    else { default_delay }
}
pub(crate) fn emit_data_tick(app: &AppHandle, hub: &AgentHub, alerts: &AlertEngine, tick: &DataTickPayload) {
    let _ = app.emit("tavi://tick", serde_json::json!({ "source": "api", "symbol": tick.symbol, "bid": tick.bid, "ask": tick.ask, "spreadPips": tick.spread_pips, "timestampMs": tick.timestamp_ms, "bar": tick.bar }));
    hub.record_tick(&tick.symbol, tick.bid, tick.ask, tick.spread_pips, tick.timestamp_ms, &tick.bar);
    dispatch_fired_alerts(app, alerts, &tick.symbol, tick.bid, tick.bar.time);
}
pub(crate) async fn load_key_async(creds: &Arc<dyn CredentialStorePort>, provider: DataSourceKind) -> Option<String> {
    let c = Arc::clone(creds);
    tokio::task::spawn_blocking(move || load_data_source_key(c.as_ref(), provider).ok().flatten()).await.ok().flatten()
}
async fn wait_until_generation_change(rt: &DataApiRuntime, gen: u64) {
    let fut = rt.notify.notified(); tokio::pin!(fut); fut.as_mut().enable();
    if rt.generation.load(Ordering::SeqCst) == gen { fut.await; }
}
pub(crate) async fn wait_or_wake(rt: &DataApiRuntime, gen: u64, dur: Duration) {
    let fut = rt.notify.notified(); tokio::pin!(fut); fut.as_mut().enable();
    if rt.generation.load(Ordering::SeqCst) == gen { let _ = tokio::time::timeout(dur, fut).await; }
}
fn build_idle_status(cfg: &DataSourceConfig) -> DataSourceStatus {
    DataSourceStatus { active_source: cfg.active_source, resolved_source: None, connected: false, streaming: false, label: cfg.active_source.short_label().into(), detail: format!("{} selected", cfg.active_source.display_name()), read_only_execution: cfg.active_source.is_api_source(), rate_limit_remaining: None, last_error: None }
}

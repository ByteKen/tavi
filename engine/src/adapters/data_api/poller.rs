use std::path::PathBuf;
use std::sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex};
use std::time::Duration;
use futures_util::StreamExt;
use reqwest::Client;
use tauri::{AppHandle, Emitter};
use tokio::sync::Notify;
use crate::adapters::{
    agent::hub::AgentHub, alert_engine::AlertEngine,
    data_api::{
        alpaca, dispatch::{compute_availability, fetch_crypto_quote_with_failover}, oanda,
        store::{load_data_source_config, load_data_source_key}, td_guard,
        twelvedata_ws::run_twelvedata_cycle,
    },
};
use crate::domain::data_source::{
    timeframe_seconds, DataSourceConfig, DataSourceKind, DataSourceStatus, DataTickPayload, OandaEnvironment,
};
use crate::domain::data_source::router::resolve_provider_for_symbol;
use crate::domain::market::Bar;
use crate::handlers::alert_handler::dispatch_fired_alerts;
use crate::ports::secrets::CredentialStorePort;
use crate::use_cases::market_context::structure::symbol_pip_size;

pub struct DataApiRuntime {
    pub rest_http: Client,
    pub stream_http: Client,
    pub ws_http: Client,
    config: Mutex<DataSourceConfig>,
    target: Mutex<(String, String)>,
    status: Mutex<DataSourceStatus>,
    oanda_account: Mutex<Option<(OandaEnvironment, String)>>,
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
            .tcp_keepalive(Duration::from_secs(25)).user_agent("Tavi-Terminal/1.0")
            .build().unwrap_or_else(|_| Client::new());
        let ws_http = Client::builder()
            .http1_only().connect_timeout(Duration::from_secs(12))
            .tcp_keepalive(Duration::from_secs(20)).user_agent("Tavi-Terminal/1.0")
            .build().unwrap_or_else(|_| Client::new());
        Self {
            rest_http: mk(20), stream_http: mk(45), ws_http, config: Mutex::new(cfg),
            target: Mutex::new(("BTCUSD".into(), "15m".into())), status: Mutex::new(status),
            oanda_account: Mutex::new(None), event_sink: Mutex::new(None),
            generation: AtomicU64::new(1), notify: Notify::new(),
        }
    }

    pub fn set_event_sink(&self, sink: Arc<dyn Fn(&str, serde_json::Value) + Send + Sync>) {
        if let Ok(mut g) = self.event_sink.lock() { *g = Some(sink); }
    }
    pub fn config(&self) -> DataSourceConfig { self.config.lock().map(|g| g.clone()).unwrap_or_default() }
    pub fn status(&self) -> DataSourceStatus { self.status.lock().map(|g| g.clone()).unwrap_or_else(|_| build_idle_status(&DataSourceConfig::default())) }
    pub fn set_config(&self, cfg: DataSourceConfig) {
        if let Ok(mut g) = self.config.lock() { *g = cfg.clone(); }
        if let Ok(mut acct) = self.oanda_account.lock() { *acct = None; }
        self.update_status(build_idle_status(&cfg));
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.notify.notify_waiters();
    }
    pub fn set_target(&self, symbol: String, timeframe: String) {
        let changed = self.target.lock().map(|mut g| if g.0.eq_ignore_ascii_case(&symbol) && g.1 == timeframe { false } else { *g = (symbol, timeframe); true }).unwrap_or(false);
        if changed { self.generation.fetch_add(1, Ordering::SeqCst); self.notify.notify_waiters(); }
    }
    pub fn notify_key_changed(&self) {
        if let Ok(mut acct) = self.oanda_account.lock() { *acct = None; }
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

    pub fn spawn_poller(
        self: &Arc<Self>, app: AppHandle, creds: Arc<dyn CredentialStorePort>,
        hub: Arc<AgentHub>, alerts: Arc<AlertEngine>,
    ) {
        let rt = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                let gen = rt.generation.load(Ordering::SeqCst);
                let cfg = rt.config();
                if cfg.active_source == DataSourceKind::Mt5 { rt.notify.notified().await; continue; }
                let (symbol, tf) = rt.target.lock().map(|g| g.clone()).unwrap_or_else(|_| ("BTCUSD".into(), "15m".into()));
                let avail = compute_availability(&creds).await;
                let route = resolve_provider_for_symbol(&symbol, &cfg, &avail);
                let raw = route.raw_symbol.clone();

                if cfg.active_source == DataSourceKind::Auto
                    && !route.explicit_prefix
                    && route.provider.requires_api_key()
                    && !cfg.is_keyed_provider_enabled(route.provider)
                {
                    let msg = format!("{} paused in Combined Auto · enable in Settings", route.provider.display_name());
                    rt.record_api_health(Some(route.provider), false, false, msg.clone(), None, Some(msg));
                    wait_or_wake(&rt, gen, Duration::from_secs(10)).await;
                    continue;
                }

                match route.provider {
                    DataSourceKind::Auto | DataSourceKind::Mt5 => {
                        rt.notify.notified().await;
                    }
                    DataSourceKind::Binance | DataSourceKind::Coinbase | DataSourceKind::Okx => {
                        match fetch_crypto_quote_with_failover(&rt.rest_http, &cfg, &route, &tf).await {
                            Ok((mut tick, venue)) => {
                                tick.symbol = symbol.clone();
                                emit_data_tick(&app, &hub, &alerts, &tick);
                                rt.record_api_health(Some(venue), true, true, format!("{} live · {raw}", venue.display_name()), None, None);
                            }
                            Err((e, failed_venue)) => rt.record_api_health(Some(failed_venue), false, false, e.message.clone(), None, Some(e.message)),
                        }
                        wait_or_wake(&rt, gen, Duration::from_millis(2_000)).await;
                    }
                    DataSourceKind::Alpaca => {
                        if let Some(k) = load_key_async(&creds, DataSourceKind::Alpaca).await {
                            match alpaca::fetch_quote(&rt.rest_http, &k, &raw, &tf).await {
                                Ok(mut tick) => {
                                    tick.symbol = symbol.clone();
                                    emit_data_tick(&app, &hub, &alerts, &tick);
                                    rt.record_api_health(Some(DataSourceKind::Alpaca), true, true, format!("Alpaca IEX · {raw}"), None, None);
                                }
                                Err(e) => rt.record_api_health(Some(DataSourceKind::Alpaca), false, false, e.message.clone(), None, Some(e.message)),
                            }
                            wait_or_wake(&rt, gen, Duration::from_millis(2_000)).await;
                        } else {
                            rt.record_api_health(Some(DataSourceKind::Alpaca), false, false, "Add Alpaca or Twelve Data key in Settings -> Data Sources".into(), None, Some("Stock API key not configured".into()));
                            wait_or_wake(&rt, gen, Duration::from_secs(10)).await;
                        }
                    }
                    DataSourceKind::TwelveData => run_twelvedata_cycle(&rt, gen, &symbol, &raw, &tf, &app, &creds, &hub, &alerts).await,
                    DataSourceKind::Oanda => run_oanda_stream_cycle(&rt, gen, cfg.oanda_env, &symbol, &raw, &tf, &app, &creds, &hub, &alerts).await,
                }
            }
        });
    }
}

async fn run_oanda_stream_cycle(
    rt: &Arc<DataApiRuntime>, gen: u64, env: OandaEnvironment, orig_sym: &str, raw: &str, tf: &str,
    app: &AppHandle, creds: &Arc<dyn CredentialStorePort>, hub: &Arc<AgentHub>, alerts: &Arc<AlertEngine>,
) {
    let Some(key) = load_key_async(creds, DataSourceKind::Oanda).await else {
        rt.record_api_health(Some(DataSourceKind::Oanda), false, false, "Add OANDA or Twelve Data API key in Settings -> Data Sources".into(), None, Some("FX/Gold API key not configured".into()));
        wait_or_wake(rt, gen, Duration::from_secs(10)).await;
        return;
    };
    let mut current_bar = match oanda::fetch_quote(&rt.rest_http, &key, env, raw, tf).await {
        Ok(mut tick) => {
            tick.symbol = orig_sym.into();
            emit_data_tick(app, hub, alerts, &tick);
            rt.record_api_health(Some(DataSourceKind::Oanda), true, false, format!("OANDA {:?} · {raw}", env), None, None);
            Some(tick.bar)
        }
        Err(e) => {
            rt.record_api_health(Some(DataSourceKind::Oanda), false, false, e.message.clone(), None, Some(e.message));
            wait_or_wake(rt, gen, Duration::from_secs(4)).await;
            return;
        }
    };
    let cached = rt.oanda_account.lock().ok().and_then(|g| g.as_ref().filter(|(e, _)| *e == env).map(|(_, id)| id.clone()));
    let acct_id = match cached {
        Some(id) => Ok(id),
        None => oanda::fetch_primary_account_id(&rt.rest_http, &key, env).await.inspect(|id| {
            if let Ok(mut g) = rt.oanda_account.lock() { *g = Some((env, id.clone())); }
        }),
    };
    if let Ok(account_id) = acct_id {
        if let Ok(resp) = oanda::open_pricing_stream(&rt.stream_http, &key, env, &account_id, raw).await {
            rt.record_api_health(Some(DataSourceKind::Oanda), true, true, format!("OANDA {:?} Live Stream · {raw}", env), None, None);
            let (tf_secs, pip) = (timeframe_seconds(tf).max(60), symbol_pip_size(raw).max(1e-6));
            let (mut stream, mut buf) = (resp.bytes_stream(), String::new());
            while rt.generation.load(Ordering::SeqCst) == gen {
                let next = tokio::select! { _ = rt.notify.notified() => break, item = stream.next() => item };
                let Some(Ok(bytes)) = next else { break };
                buf.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(nl) = buf.find('\n') {
                    let line = buf[..nl].trim().to_string();
                    buf.drain(..=nl);
                    if let Some((bid, ask, ts_ms)) = oanda::parse_oanda_stream_price(&line) {
                        let mid = (bid + ask) * 0.5;
                        let bucket = ((ts_ms / 1000) as i64 / tf_secs) * tf_secs;
                        let bar = match current_bar {
                            Some(mut b) if b.time == bucket => { b.close = mid; if mid > b.high { b.high = mid; } if mid < b.low { b.low = mid; } b.volume += 1; b }
                            _ => Bar { time: bucket, open: mid, high: mid, low: mid, close: mid, volume: 1 },
                        };
                        current_bar = Some(bar.clone());
                        let spread_pips = ((ask - bid).max(0.0) / pip * 10.0).round() / 10.0;
                        emit_data_tick(app, hub, alerts, &DataTickPayload { symbol: orig_sym.into(), bid, ask, spread_pips, timestamp_ms: ts_ms, bar });
                    }
                }
            }
        }
    }
    wait_or_wake(rt, gen, Duration::from_secs(2)).await;
}

pub(crate) fn emit_data_tick(app: &AppHandle, hub: &AgentHub, alerts: &AlertEngine, tick: &DataTickPayload) {
    let _ = app.emit("tavi://tick", serde_json::json!({
        "source": "api", "symbol": tick.symbol, "bid": tick.bid, "ask": tick.ask,
        "spreadPips": tick.spread_pips, "timestampMs": tick.timestamp_ms, "bar": tick.bar,
    }));
    hub.record_tick(&tick.symbol, tick.bid, tick.ask, tick.spread_pips, tick.timestamp_ms, &tick.bar);
    dispatch_fired_alerts(app, alerts, &tick.symbol, tick.bid, tick.bar.time);
}

pub(crate) async fn load_key_async(creds: &Arc<dyn CredentialStorePort>, provider: DataSourceKind) -> Option<String> {
    let c = Arc::clone(creds);
    tokio::task::spawn_blocking(move || load_data_source_key(c.as_ref(), provider).ok().flatten()).await.ok().flatten()
}

pub(crate) async fn wait_or_wake(rt: &DataApiRuntime, gen: u64, dur: Duration) {
    if rt.generation.load(Ordering::SeqCst) != gen { return; }
    let _ = tokio::time::timeout(dur, rt.notify.notified()).await;
}

fn build_idle_status(cfg: &DataSourceConfig) -> DataSourceStatus {
    DataSourceStatus {
        active_source: cfg.active_source, resolved_source: None, connected: false, streaming: false,
        label: cfg.active_source.short_label().into(), detail: format!("{} selected", cfg.active_source.display_name()),
        read_only_execution: cfg.active_source.is_api_source(), rate_limit_remaining: None, last_error: None,
    }
}

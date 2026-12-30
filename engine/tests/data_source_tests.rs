use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use serde_json::{json, Value};
use tavi_lib::adapters::{
    agent::hub::AgentHub,
    data_api::{
        alpaca::{map_alpaca_timeframe, parse_alpaca_bars, split_alpaca_credentials},
        binance::{map_binance_interval, parse_binance_klines},
        coinbase::{map_coinbase_granularity, parse_coinbase_candles},
        mtf_source::MtfApiSource,
        oanda::{map_oanda_granularity, parse_oanda_candles, parse_oanda_stream_price},
        okx::{map_okx_bar, parse_okx_candles},
        poller::DataApiRuntime,
        store::{delete_data_source_key, load_all_data_key_statuses, load_data_source_config, load_data_source_key, save_data_source_config, save_data_source_key},
        twelvedata::{map_twelvedata_interval, parse_twelvedata_series},
    },
    mcp::server::{dispatch_mcp_json_rpc, McpDeps}, mt5::bridge::Mt5BridgeServer,
    storage::{sqlite_bar_warehouse::SqliteBarWarehouse, sqlite_repo::SqliteWorkspaceRepo},
};
use tavi_lib::domain::data_source::{
    format_utc_datetime, parse_utc_datetime, to_alpaca_symbol, to_binance_symbol,
    to_coinbase_product, to_oanda_instrument, to_okx_inst_id, to_twelvedata_symbol,
    DataSourceConfig, DataSourceKind, OandaEnvironment,
};
use tavi_lib::domain::data_source::router::{
    classify_symbol, crypto_failover_chain, resolve_provider_for_symbol, warehouse_symbol_key,
    ProviderAvailability, SymbolAssetClass,
};
use tavi_lib::domain::market::{ApiError, Bar};
use tavi_lib::ports::secrets::{CredentialNamespace, CredentialStorePort};

#[derive(Default)]
struct MemoryVault {
    entries: Mutex<HashMap<(String, String, String), String>>,
}

impl CredentialStorePort for MemoryVault {
    fn save_secret(&self, ns: CredentialNamespace, scope: &str, account: &str, password: &str) -> Result<(), ApiError> {
        self.entries.lock().unwrap().insert((ns.target_prefix().into(), scope.into(), account.into()), password.into());
        Ok(())
    }
    fn load_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<Option<String>, ApiError> {
        Ok(self.entries.lock().unwrap().get(&(ns.target_prefix().into(), scope.into(), account.into())).cloned())
    }
    fn delete_secret(&self, ns: CredentialNamespace, scope: &str, account: &str) -> Result<(), ApiError> {
        self.entries.lock().unwrap().remove(&(ns.target_prefix().into(), scope.into(), account.into()));
        Ok(())
    }
}

#[test]
fn symbol_mapping_normalizes_across_all_providers() {
    assert_eq!(to_binance_symbol("BTCUSD"), "BTCUSDT");
    assert_eq!(to_coinbase_product("ETHUSDT"), "ETH-USD");
    assert_eq!(to_okx_inst_id("SOLUSD"), "SOL-USDT");
    assert_eq!(to_okx_inst_id("TON-USD"), "TON-USDT");
    assert_eq!(to_alpaca_symbol("nvda"), "NVDA");
    assert_eq!(to_twelvedata_symbol("GOLD"), "XAU/USD");
    assert_eq!(to_twelvedata_symbol("NAS100"), "NDX");
    assert_eq!(to_oanda_instrument("GOLD"), "XAU_USD");
    assert_eq!(to_oanda_instrument("EUR/USD"), "EUR_USD");
}

#[test]
fn auto_router_isolates_mt5_from_combined_data_apis_and_namespaces_warehouse() {
    let api_cfg = DataSourceConfig {
        active_source: DataSourceKind::Auto,
        oanda_env: OandaEnvironment::Practice,
        enabled_sources: vec![DataSourceKind::Binance, DataSourceKind::Coinbase, DataSourceKind::Okx],
        disabled_sources: vec![],
    };
    let avail = ProviderAvailability {
        oanda_configured: true, alpaca_configured: true, twelvedata_configured: true,
    };

    assert_eq!(resolve_provider_for_symbol("BTCUSD", &api_cfg, &avail).provider, DataSourceKind::Binance);
    assert_eq!(resolve_provider_for_symbol("ETH-USD", &api_cfg, &avail).provider, DataSourceKind::Coinbase);
    assert_eq!(resolve_provider_for_symbol("SUI-USDT", &api_cfg, &avail).provider, DataSourceKind::Okx);
    assert_eq!(resolve_provider_for_symbol("XAUUSD", &api_cfg, &avail).provider, DataSourceKind::Oanda);
    assert_eq!(resolve_provider_for_symbol("NVDA", &api_cfg, &avail).provider, DataSourceKind::Alpaca);

    let explicit = resolve_provider_for_symbol("OKX:XAUT-USDT", &api_cfg, &avail);
    assert_eq!(explicit.provider, DataSourceKind::Okx);
    assert_eq!(explicit.raw_symbol, "XAUT-USDT");
    assert!(explicit.explicit_prefix);

    // MT5 mode stays strictly isolated: even crypto symbols stay on MT5 broker feed
    let mt5_cfg = DataSourceConfig { active_source: DataSourceKind::Mt5, ..api_cfg };
    assert_eq!(resolve_provider_for_symbol("BTCUSD", &mt5_cfg, &avail).provider, DataSourceKind::Mt5);
    assert_eq!(resolve_provider_for_symbol("XAUUSD", &mt5_cfg, &avail).provider, DataSourceKind::Mt5);

    // Warehouse series keys prevent broker vs API candle collisions
    assert_eq!(warehouse_symbol_key(DataSourceKind::Mt5, "BTCUSD"), "BTCUSD");
    assert_eq!(warehouse_symbol_key(DataSourceKind::Binance, "BTCUSD"), "BINANCE::BTCUSD");
    assert_eq!(warehouse_symbol_key(DataSourceKind::Oanda, "XAUUSD"), "OANDA::XAUUSD");

    // Combined Auto fails over across enabled zero-key crypto venues, while explicit pins stay strict
    let auto_cfg = DataSourceConfig {
        active_source: DataSourceKind::Auto,
        oanda_env: OandaEnvironment::Practice,
        enabled_sources: vec![DataSourceKind::Binance, DataSourceKind::Coinbase, DataSourceKind::Okx],
        disabled_sources: vec![],
    };
    assert_eq!(
        crypto_failover_chain(DataSourceKind::Coinbase, &auto_cfg, false),
        vec![DataSourceKind::Coinbase, DataSourceKind::Binance, DataSourceKind::Okx],
    );
    assert_eq!(
        crypto_failover_chain(DataSourceKind::Coinbase, &auto_cfg, true),
        vec![DataSourceKind::Coinbase],
    );
    let pinned_cb = DataSourceConfig { active_source: DataSourceKind::Coinbase, ..auto_cfg.clone() };
    assert_eq!(
        crypto_failover_chain(DataSourceKind::Coinbase, &pinned_cb, false),
        vec![DataSourceKind::Coinbase],
    );

    // Broad crypto classification recognizes separated & stablecoin pairs without hardcoding every altcoin
    assert_eq!(classify_symbol("RENDER/USD"), SymbolAssetClass::Crypto);
    assert_eq!(classify_symbol("WLD-USD"), SymbolAssetClass::Crypto);
    assert_eq!(classify_symbol("ARB/BTC"), SymbolAssetClass::Crypto);
    assert_eq!(classify_symbol("BONKUSDT"), SymbolAssetClass::Crypto);
    assert_eq!(classify_symbol("XAU/USD"), SymbolAssetClass::ForexOrMetal);
    assert_eq!(classify_symbol("EUR/USD"), SymbolAssetClass::ForexOrMetal);
    assert_eq!(classify_symbol("BRK-B"), SymbolAssetClass::EquityOrEtf);
    assert_eq!(classify_symbol("AAPL"), SymbolAssetClass::EquityOrEtf);

    // Pausing a keyed provider skips it in Combined Auto while preserving fallback to other active keyed feeds
    let paused_oanda = DataSourceConfig { disabled_sources: vec![DataSourceKind::Oanda], ..auto_cfg.clone() };
    assert_eq!(resolve_provider_for_symbol("XAUUSD", &paused_oanda, &avail).provider, DataSourceKind::TwelveData);
    let pinned_oanda = DataSourceConfig { active_source: DataSourceKind::Oanda, ..paused_oanda };
    assert_eq!(resolve_provider_for_symbol("XAUUSD", &pinned_oanda, &avail).provider, DataSourceKind::Oanda);
}

#[test]
fn utc_datetime_parses_space_and_rfc3339_timestamps() {
    let ts = parse_utc_datetime("2024-02-29 14:30:05").expect("leap day");
    assert_eq!(format_utc_datetime(ts), "2024-02-29 14:30:05");
    let iso = parse_utc_datetime("2024-02-29T14:30:05.123Z").expect("rfc3339");
    assert_eq!(iso, ts);
}

#[test]
fn provider_parsers_extract_ohlcv_and_credentials_accurately() {
    assert_eq!(map_binance_interval("1H"), "1h");
    assert_eq!(map_coinbase_granularity("15m"), 900);
    assert_eq!(map_okx_bar("1D"), "1Dutc");
    assert_eq!(map_alpaca_timeframe("15m"), "15Min");
    assert_eq!(map_twelvedata_interval("15m"), "15min");
    assert_eq!(map_oanda_granularity("4H"), "H4");

    assert_eq!(split_alpaca_credentials("PK123:SEC456").unwrap(), ("PK123", "SEC456"));
    assert!(split_alpaca_credentials("missing_colon").is_err());

    let b_bars = parse_binance_klines(&json!([[1700000000000i64, "35000", "35120", "34950", "35100", "98.2"]]));
    assert_eq!(b_bars.len(), 1);

    // Coinbase order is [time, low, high, open, close, volume]
    let cb_bars = parse_coinbase_candles(&json!([[1700000000i64, 34900.0, 35200.0, 35000.0, 35150.0, 42.5]]));
    assert_eq!(cb_bars.len(), 1);
    assert!((cb_bars[0].open - 35000.0).abs() < 1e-6);
    assert!((cb_bars[0].low - 34900.0).abs() < 1e-6);
    assert!((cb_bars[0].high - 35200.0).abs() < 1e-6);

    let okx_bars = parse_okx_candles(&json!({"code": "0", "data": [["1700000000000", "2.10", "2.25", "2.05", "2.20", "1000"]]})).unwrap();
    assert_eq!(okx_bars.len(), 1);

    let alp_bars = parse_alpaca_bars(&json!({"bars": [{"t": "2026-12-26T15:00:00Z", "o": 140.0, "h": 142.5, "l": 139.5, "c": 141.8, "v": 12000}]}));
    assert_eq!(alp_bars.len(), 1);
    assert!((alp_bars[0].close - 141.8).abs() < 1e-6);

    let td_err = parse_twelvedata_series(&json!({"status": "error", "code": 429, "message": "API credits exhausted"}));
    assert_eq!(td_err.unwrap_err().code, "TWELVEDATA_RATE_LIMIT");

    let o_bars = parse_oanda_candles(&json!({"candles": [{"time": "1700000000.000", "volume": 150, "mid": {"o": "1.085", "h": "1.086", "l": "1.084", "c": "1.0859"}}]}));
    assert_eq!(o_bars.len(), 1);
    assert!(parse_oanda_stream_price(r#"{"type":"HEARTBEAT"}"#).is_none());
    let (bid, ask, _) = parse_oanda_stream_price(r#"{"type":"PRICE","time":"1700000005.25","bids":[{"price":"2650.1"}],"asks":[{"price":"2650.4"}]}"#).unwrap();
    assert!((bid - 2650.1).abs() < 1e-6 && (ask - 2650.4).abs() < 1e-6);
}

#[test]
fn data_source_secrets_stay_isolated_in_vault_and_never_touch_json() {
    let dir = std::env::temp_dir().join(format!("tavi_ds_vault_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let vault = MemoryVault::default();

    let cfg = DataSourceConfig {
        active_source: DataSourceKind::Auto,
        oanda_env: OandaEnvironment::Practice,
        enabled_sources: vec![DataSourceKind::Binance, DataSourceKind::Coinbase],
        disabled_sources: vec![DataSourceKind::TwelveData],
    };
    save_data_source_config(&dir, &cfg).expect("save config");
    assert_eq!(load_data_source_config(&dir), cfg);

    let secret = "PKTEST1234:ALPACA_SUPER_SECRET_9999";
    let status = save_data_source_key(&vault, DataSourceKind::Alpaca, secret).expect("save key");
    assert!(status.configured);
    assert_ne!(status.key_hint.as_deref(), Some(secret));
    assert_eq!(load_data_source_key(&vault, DataSourceKind::Alpaca).unwrap().as_deref(), Some(secret));

    let raw_json = std::fs::read_to_string(dir.join("data_source_config.json")).expect("json exists");
    assert!(!raw_json.contains(secret));

    let all = load_all_data_key_statuses(&vault);
    assert!(all.iter().find(|k| k.provider == DataSourceKind::Coinbase).unwrap().configured);
    assert!(all.iter().find(|k| k.provider == DataSourceKind::Okx).unwrap().configured);
    assert!(all.iter().find(|k| k.provider == DataSourceKind::Alpaca).unwrap().configured);
    assert!(!all.iter().find(|k| k.provider == DataSourceKind::TwelveData).unwrap().configured);

    let deleted = delete_data_source_key(&vault, DataSourceKind::Alpaca).expect("delete key");
    assert!(!deleted.configured);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn api_mtf_warms_htf_from_warehouse_without_mt5_and_reports_connected() {
    let dir = std::env::temp_dir().join(format!("tavi_api_mtf_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let data_rt = Arc::new(DataApiRuntime::new(&dir));
    data_rt.set_config(DataSourceConfig { active_source: DataSourceKind::TwelveData, ..Default::default() });
    let wh = Arc::new(SqliteBarWarehouse::open_in_memory().unwrap());
    let now_s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
    let wh_key = warehouse_symbol_key(DataSourceKind::TwelveData, "GOLD");
    for (tf, step) in [("15m", 900i64), ("1H", 3_600), ("4H", 14_400), ("1D", 86_400)] {
        let bars: Vec<Bar> = (0..45).map(|i| Bar {
            time: now_s - (44 - i) * step,
            open: 2600.0 + i as f64, high: 2604.0 + i as f64, low: 2598.0 + i as f64, close: 2601.2 + i as f64, volume: 100,
        }).collect();
        wh.upsert_bars(&wh_key, tf, &bars).unwrap();
    }
    let creds: Arc<dyn CredentialStorePort> = Arc::new(MemoryVault::default());
    let api_source = Arc::new(MtfApiSource::new(Arc::clone(&data_rt), creds, wh));
    let hub = Arc::new(AgentHub::default());
    hub.set_active_stream(Some("GOLD"), "15m");
    let deps = McpDeps {
        hub, bridge: Arc::new(Mt5BridgeServer::default()),
        repo: Arc::new(SqliteWorkspaceRepo::open_in_memory().unwrap()), api_source: Some(api_source),
    };
    let req = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "get_market_context", "arguments": { "symbol": "GOLD", "timeframe": "15m", "schema_version": "v2" } } }).to_string();
    let res = dispatch_mcp_json_rpc(&deps, &req).await.unwrap();
    let ctx: Value = serde_json::from_str(res.pointer("/result/content/0/text").unwrap().as_str().unwrap()).unwrap();
    assert_eq!(ctx.get("dataReady").and_then(Value::as_bool), Some(true));
    assert_eq!(ctx.get("connected").and_then(Value::as_bool), Some(true));
    for tf_k in ["1D", "4H", "1H", "15m"] {
        assert_eq!(ctx.pointer(&format!("/htfSummary/{tf_k}/dataReady")).and_then(Value::as_bool), Some(true), "missing {tf_k}");
    }
    let _ = std::fs::remove_dir_all(&dir);
}

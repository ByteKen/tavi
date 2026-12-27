use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use reqwest::Client;
use serde_json::Value;
use crate::domain::data_source::{
    format_utc_datetime, to_coinbase_product, DataSourceKind, DataSourceTestResult, DataTickPayload,
};
use crate::domain::market::{ApiError, Bar, BrokerSymbolInfo, BrokerSymbolsCatalog};
use crate::use_cases::market_context::structure::symbol_pip_size;

const COINBASE_BASE: &str = "https://api.exchange.coinbase.com";
static PRODUCTS_CACHE: OnceLock<Mutex<Option<(Instant, Vec<BrokerSymbolInfo>)>>> = OnceLock::new();

pub fn map_coinbase_granularity(tf: &str) -> i64 {
    match tf.trim() {
        "1m" | "M1" => 60,
        "5m" | "M5" => 300,
        "15m" | "M15" => 900,
        "1H" | "1h" | "H1" => 3_600,
        "6H" | "6h" | "H6" => 21_600,
        "1D" | "1d" | "D" | "D1" => 86_400,
        _ => 900,
    }
}

/// Parses Coinbase Exchange candle rows `[time, low, high, open, close, volume]` into ascending `Vec<Bar>`.
pub fn parse_coinbase_candles(val: &Value) -> Vec<Bar> {
    let Some(rows) = val.as_array() else { return Vec::new() };
    let mut bars = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(c) = row.as_array() else { continue };
        if c.len() < 6 { continue; }
        let Some(time) = c[0].as_i64() else { continue };
        let (low, high, open, close) = (pf(&c[1]), pf(&c[2]), pf(&c[3]), pf(&c[4]));
        let volume = pf(&c[5]).max(0.0) as u64;
        if open > 0.0 && high > 0.0 && low > 0.0 && close > 0.0 {
            bars.push(Bar { time, open, high, low, close, volume });
        }
    }
    bars.sort_by_key(|b| b.time);
    bars.dedup_by_key(|b| b.time);
    bars
}

fn pf(v: &Value) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())).unwrap_or(0.0)
}

fn to_iso_utc(ts: i64) -> String {
    format!("{}Z", format_utc_datetime(ts).replace(' ', "T"))
}

async fn get_json(client: &Client, path: &str, symbol: &str) -> Result<Value, ApiError> {
    let resp = client.get(format!("{COINBASE_BASE}{path}")).send().await
        .map_err(|e| {
            let dbg = format!("{e:?}").to_ascii_lowercase();
            let is_tls = dbg.contains("cert") || dbg.contains("tls") || dbg.contains("issuer") || dbg.contains("handshake");
            let msg = if is_tls {
                "Coinbase TLS blocked by local network/ISP (invalid certificate). Use Binance Public or a VPN.".into()
            } else {
                format!("Coinbase network error: {e}")
            };
            ApiError::new("COINBASE_NET", msg)
        })?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if status.as_u16() == 404 {
        return Err(ApiError::new("COINBASE_SYMBOL_UNSUPPORTED", format!("'{symbol}' is not listed on Coinbase Exchange.")));
    }
    if !status.is_success() {
        let detail: String = body.trim().chars().take(160).collect();
        return Err(ApiError::new("COINBASE_HTTP", format!("Coinbase ({status}): {detail}")));
    }
    serde_json::from_str::<Value>(&body)
        .map_err(|e| ApiError::new("COINBASE_PARSE", format!("Invalid Coinbase JSON: {e}")))
}

pub async fn fetch_history(
    client: &Client, symbol: &str, timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<Vec<Bar>, ApiError> {
    let prod = to_coinbase_product(symbol);
    let gran = map_coinbase_granularity(timeframe);
    let goal = count.clamp(1, 1_500) as usize;
    let now_s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let mut end_s = before_time.filter(|&t| t > 0).map(|t| t.saturating_sub(1)).unwrap_or(now_s);
    let mut collected = Vec::with_capacity(goal);

    for _page in 0..5 {
        if collected.len() >= goal { break; }
        let span = gran.saturating_mul(295);
        let start_s = end_s.saturating_sub(span);
        let path = format!("/products/{prod}/candles?granularity={gran}&start={}&end={}", to_iso_utc(start_s), to_iso_utc(end_s));
        let chunk = parse_coinbase_candles(&get_json(client, &path, symbol).await?);
        if chunk.is_empty() { break; }
        let earliest = chunk[0].time;
        collected.extend(chunk);
        if earliest >= end_s { break; }
        end_s = earliest.saturating_sub(1);
    }

    collected.sort_by_key(|b| b.time);
    collected.dedup_by_key(|b| b.time);
    if collected.len() > goal { collected.drain(0..(collected.len() - goal)); }
    Ok(collected)
}

pub async fn fetch_quote(client: &Client, symbol: &str, timeframe: &str) -> Result<DataTickPayload, ApiError> {
    let prod = to_coinbase_product(symbol);
    let gran = map_coinbase_granularity(timeframe);
    let now_s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let tick_path = format!("/products/{prod}/ticker");
    let candle_path = format!("/products/{prod}/candles?granularity={gran}&start={}&end={}", to_iso_utc(now_s - gran * 3), to_iso_utc(now_s));
    let (tick_res, candle_res) = tokio::join!(
        get_json(client, &tick_path, symbol),
        get_json(client, &candle_path, symbol),
    );
    let tick = tick_res?;
    let mut bar = parse_coinbase_candles(&candle_res?).into_iter().last().unwrap_or_else(|| {
        let p = pf(&tick["price"]).max(pf(&tick["bid"]));
        Bar { time: (now_s / gran) * gran, open: p, high: p, low: p, close: p, volume: 0 }
    });
    let bid = pf(&tick["bid"]).max(pf(&tick["price"]));
    let ask = pf(&tick["ask"]).max(bid);
    if bid <= 0.0 { return Err(ApiError::new("COINBASE_EMPTY", format!("No live quote for {symbol}."))); }
    bar.close = bid;
    if bid > bar.high { bar.high = bid; }
    if bid < bar.low { bar.low = bid; }
    let pip = symbol_pip_size(symbol).max(1e-6);
    let spread_pips = ((ask - bid).max(0.0) / pip * 10.0).round() / 10.0;
    let ts_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    Ok(DataTickPayload { symbol: symbol.into(), bid, ask, spread_pips, timestamp_ms: ts_ms, bar })
}

pub async fn search_symbols(client: &Client, query: &str, limit: u32) -> Result<BrokerSymbolsCatalog, ApiError> {
    let cache = PRODUCTS_CACHE.get_or_init(|| Mutex::new(None));
    let cached = cache.lock().ok().and_then(|g| g.as_ref().and_then(|(ts, rows)| (ts.elapsed() < Duration::from_secs(900)).then(|| rows.clone())));
    let all_rows = match cached {
        Some(rows) => rows,
        None => {
            let val = get_json(client, "/products", "PRODUCTS").await?;
            let mut rows = Vec::new();
            if let Some(arr) = val.as_array() {
                for item in arr {
                    if item.get("status").and_then(Value::as_str) != Some("online") { continue; }
                    let quote = item.get("quote_currency").and_then(Value::as_str).unwrap_or("");
                    if !matches!(quote, "USD" | "USDC" | "EUR") { continue; }
                    let Some(id) = item.get("id").and_then(Value::as_str) else { continue };
                    let base = item.get("base_currency").and_then(Value::as_str).unwrap_or("");
                    let inc = pf(&item["quote_increment"]);
                    let digits = if inc > 0.0 { (-inc.log10()).round().clamp(0.0, 6.0) as u32 } else { 2 };
                    let pt = 10f64.powi(-(digits as i32));
                    rows.push(BrokerSymbolInfo {
                        name: id.to_string(), description: format!("{base} / {quote} Spot"),
                        path: "Crypto\\Coinbase".into(), digits, point: pt, tick_size: pt,
                        tick_value: 1.0, contract_size: 1.0, vol_min: 0.001, vol_max: 1000.0, vol_step: 0.001,
                        selected: matches!(base, "BTC" | "ETH" | "SOL" | "XRP" | "LINK" | "AVAX"),
                    });
                }
            }
            if let Ok(mut g) = cache.lock() { *g = Some((Instant::now(), rows.clone())); }
            rows
        }
    };
    let (q, max) = (query.trim().to_ascii_uppercase(), limit.clamp(1, 100) as usize);
    let symbols = all_rows.iter()
        .filter(|s| q.is_empty() || s.name.contains(&q) || s.name.replace('-', "").contains(&q) || s.description.to_ascii_uppercase().contains(&q))
        .take(max).cloned().collect();
    Ok(BrokerSymbolsCatalog { server: "Coinbase Public".into(), total: all_rows.len() as u32, aliases: Default::default(), symbols })
}

pub async fn test_connection(client: &Client) -> DataSourceTestResult {
    let started = Instant::now();
    match fetch_quote(client, "BTC-USD", "15m").await {
        Ok(tick) => DataSourceTestResult {
            provider: DataSourceKind::Coinbase, ok: true, latency_ms: started.elapsed().as_millis() as u64,
            detail: format!("Connected to Coinbase Public (BTC-USD @ {:.2})", tick.bid),
            sample_price: Some(tick.bid), rate_limit_remaining: None,
        },
        Err(err) => DataSourceTestResult {
            provider: DataSourceKind::Coinbase, ok: false, latency_ms: started.elapsed().as_millis() as u64,
            detail: err.message, sample_price: None, rate_limit_remaining: None,
        },
    }
}

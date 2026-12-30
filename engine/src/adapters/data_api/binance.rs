use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use reqwest::Client;
use serde_json::Value;
use crate::adapters::data_api::provider_helpers::{
    now_epoch_ms, parse_json_f64 as parse_f64, read_capped_body, validate_path_segment, MAX_API_BODY_BYTES,
};
use crate::domain::data_source::{to_binance_symbol, DataSourceKind, DataSourceTestResult, DataTickPayload};
use crate::domain::market::{ApiError, Bar, BrokerSymbolInfo, BrokerSymbolsCatalog};
use crate::use_cases::market_context::structure::symbol_pip_size;

const BINANCE_BASES: [&str; 2] = ["https://data-api.binance.vision", "https://api.binance.com"];
static EXCHANGE_CACHE: OnceLock<Mutex<Option<(Instant, Vec<BrokerSymbolInfo>)>>> = OnceLock::new();

pub fn map_binance_interval(tf: &str) -> &'static str {
    match tf.trim() {
        "1m" | "M1" => "1m", "3m" | "M3" => "3m", "5m" | "M5" => "5m", "15m" | "M15" => "15m",
        "30m" | "M30" => "30m", "1H" | "1h" | "H1" => "1h", "2H" | "2h" | "H2" => "2h",
        "4H" | "4h" | "H4" => "4h", "6H" | "6h" | "H6" => "6h", "8H" | "8h" | "H8" => "8h",
        "12H" | "12h" | "H12" => "12h", "1D" | "1d" | "D" | "D1" => "1d",
        "1W" | "1w" | "W" | "W1" => "1w", "1M" | "MN1" => "1M",
        _ => "15m",
    }
}

pub fn parse_binance_klines(val: &Value) -> Vec<Bar> {
    let Some(rows) = val.as_array() else { return Vec::new() };
    let mut bars = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(cols) = row.as_array() else { continue };
        if cols.len() < 6 { continue; }
        let Some(open_ms) = cols[0].as_i64() else { continue };
        let (open, high, low, close) = (parse_f64(&cols[1]), parse_f64(&cols[2]), parse_f64(&cols[3]), parse_f64(&cols[4]));
        let volume = parse_f64(&cols[5]).max(0.0) as u64;
        if open > 0.0 && high > 0.0 && low > 0.0 && close > 0.0 {
            bars.push(Bar { time: open_ms / 1000, open, high, low, close, volume });
        }
    }
    bars.sort_by_key(|b| b.time);
    bars.dedup_by_key(|b| b.time);
    bars
}

async fn get_json_with_fallback(client: &Client, path_and_query: &str, symbol: &str) -> Result<Value, ApiError> {
    let mut last_err = ApiError::new("BINANCE_HTTP", "Binance request failed.");
    for base in BINANCE_BASES {
        let url = format!("{base}{path_and_query}");
        match client.get(&url).send().await {
            Ok(resp) => {
                let status = resp.status();
                let body = read_capped_body(resp, MAX_API_BODY_BYTES).await;
                if status.is_success() {
                    return serde_json::from_str::<Value>(&body)
                        .map_err(|e| ApiError::new("BINANCE_PARSE", format!("Invalid Binance JSON: {e}")));
                }
                if status.as_u16() == 400 && body.contains("-1121") {
                    return Err(ApiError::new(
                        "BINANCE_SYMBOL_UNSUPPORTED",
                        format!("'{symbol}' is not listed on Binance Spot. Try BTCUSD, ETHUSD, SOLUSD, or switch to Twelve Data / OANDA for Forex & Gold."),
                    ));
                }
                let detail: String = body.trim().chars().take(160).collect();
                last_err = ApiError::new("BINANCE_HTTP", format!("Binance ({status}): {detail}"));
                if status.as_u16() != 451 && !status.is_server_error() { return Err(last_err); }
            }
            Err(e) => { last_err = ApiError::new("BINANCE_NET", format!("Binance connection error: {e}")); }
        }
    }
    Err(last_err)
}

pub async fn fetch_history(
    client: &Client, symbol: &str, timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<Vec<Bar>, ApiError> {
    let raw_sym = to_binance_symbol(symbol);
    let (b_sym, interval) = (validate_path_segment(&raw_sym, "Binance")?, map_binance_interval(timeframe));
    let goal = count.clamp(1, 5_000) as usize;
    let mut collected: Vec<Bar> = Vec::with_capacity(goal);
    let mut cursor_ms = before_time.filter(|&t| t > 0).map(|t| t.saturating_mul(1000).saturating_sub(1));

    for _page in 0..6 {
        let remaining = goal.saturating_sub(collected.len());
        if remaining == 0 { break; }
        let limit = remaining.min(1_000);
        let mut path = format!("/api/v3/klines?symbol={b_sym}&interval={interval}&limit={limit}");
        if let Some(end_ms) = cursor_ms { path.push_str(&format!("&endTime={end_ms}")); }
        let chunk = parse_binance_klines(&get_json_with_fallback(client, &path, symbol).await?);
        if chunk.is_empty() { break; }
        let (earliest, received) = (chunk[0].time, chunk.len());
        collected.extend(chunk);
        if received < limit { break; }
        cursor_ms = Some(earliest.saturating_mul(1000).saturating_sub(1));
    }

    collected.sort_by_key(|b| b.time);
    collected.dedup_by_key(|b| b.time);
    if collected.len() > goal { collected.drain(0..(collected.len() - goal)); }
    Ok(collected)
}

pub async fn fetch_quote(client: &Client, symbol: &str, timeframe: &str) -> Result<DataTickPayload, ApiError> {
    let raw_sym = to_binance_symbol(symbol);
    let (b_sym, interval) = (validate_path_segment(&raw_sym, "Binance")?, map_binance_interval(timeframe));
    let book_path = format!("/api/v3/ticker/bookTicker?symbol={b_sym}");
    let kline_path = format!("/api/v3/klines?symbol={b_sym}&interval={interval}&limit=1");
    let (book_res, kline_res) = tokio::join!(
        get_json_with_fallback(client, &book_path, symbol),
        get_json_with_fallback(client, &kline_path, symbol),
    );
    let book = book_res?;
    let mut bar = parse_binance_klines(&kline_res?).into_iter().last()
        .ok_or_else(|| ApiError::new("BINANCE_EMPTY", format!("No live candle returned for {symbol}.")))?;

    let bid = parse_f64(&book["bidPrice"]);
    let ask = parse_f64(&book["askPrice"]);
    let bid = if bid > 0.0 { bid } else { bar.close };
    let ask = if ask > 0.0 { ask } else { bid };
    bar.close = bid;
    if bid > bar.high { bar.high = bid; }
    if bid < bar.low { bar.low = bid; }

    let pip = symbol_pip_size(symbol).max(1e-6);
    let spread_pips = ((ask - bid).max(0.0) / pip * 10.0).round() / 10.0;
    Ok(DataTickPayload { symbol: symbol.to_string(), bid, ask, spread_pips, timestamp_ms: now_epoch_ms(), bar })
}

pub async fn search_symbols(client: &Client, query: &str, limit: u32) -> Result<BrokerSymbolsCatalog, ApiError> {
    let cache = EXCHANGE_CACHE.get_or_init(|| Mutex::new(None));
    let cached = cache.lock().ok().and_then(|g| {
        g.as_ref().and_then(|(ts, rows)| (ts.elapsed() < Duration::from_secs(900)).then(|| rows.clone()))
    });
    let all_rows = match cached {
        Some(rows) => rows,
        None => {
            let val = get_json_with_fallback(client, "/api/v3/exchangeInfo?permissions=SPOT", "SPOT").await?;
            let mut rows = Vec::new();
            if let Some(arr) = val.get("symbols").and_then(Value::as_array) {
                for item in arr {
                    if item.get("status").and_then(Value::as_str) != Some("TRADING") { continue; }
                    let quote = item.get("quoteAsset").and_then(Value::as_str).unwrap_or("");
                    if !matches!(quote, "USDT" | "USD" | "FDUSD") { continue; }
                    let Some(name) = item.get("symbol").and_then(Value::as_str) else { continue };
                    let base = item.get("baseAsset").and_then(Value::as_str).unwrap_or("");
                    let digits = item.get("quotePrecision").and_then(Value::as_u64).unwrap_or(2).min(6) as u32;
                    let pt = 10f64.powi(-(digits as i32));
                    rows.push(BrokerSymbolInfo {
                        name: name.to_string(), description: format!("{base} / {quote} Spot"),
                        path: "Crypto\\Binance Spot".into(), digits, point: pt, tick_size: pt,
                        tick_value: 1.0, contract_size: 1.0, vol_min: 0.001, vol_max: 1000.0, vol_step: 0.001,
                        selected: matches!(base, "BTC" | "ETH" | "SOL" | "XRP" | "BNB" | "PAXG"),
                    });
                }
            }
            if let Ok(mut g) = cache.lock() { *g = Some((Instant::now(), rows.clone())); }
            rows
        }
    };

    let q = query.trim().to_ascii_uppercase();
    let max = limit.clamp(1, 100) as usize;
    let symbols = all_rows.iter()
        .filter(|s| q.is_empty() || s.name.contains(&q) || s.description.to_ascii_uppercase().contains(&q))
        .take(max).cloned().collect();
    Ok(BrokerSymbolsCatalog { server: "Binance Public Spot".into(), total: all_rows.len() as u32, aliases: Default::default(), symbols })
}

pub async fn test_connection(client: &Client) -> DataSourceTestResult {
    let started = Instant::now();
    match fetch_quote(client, "BTCUSD", "15m").await {
        Ok(tick) => DataSourceTestResult {
            provider: DataSourceKind::Binance, ok: true, latency_ms: started.elapsed().as_millis() as u64,
            detail: format!("Connected to Binance Public Spot (BTC/USDT @ {:.2})", tick.bid),
            sample_price: Some(tick.bid), rate_limit_remaining: None,
        },
        Err(err) => DataSourceTestResult {
            provider: DataSourceKind::Binance, ok: false, latency_ms: started.elapsed().as_millis() as u64,
            detail: err.message, sample_price: None, rate_limit_remaining: None,
        },
    }
}

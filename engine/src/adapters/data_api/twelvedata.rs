use std::time::Instant;
use reqwest::Client;
use serde_json::Value;
use crate::adapters::data_api::td_guard as td_guard;
use crate::domain::data_source::{
    format_utc_datetime, parse_utc_datetime, to_twelvedata_symbol, DataSourceKind,
    DataSourceTestResult, DataTickPayload,
};
use crate::domain::market::{ApiError, Bar, BrokerSymbolInfo, BrokerSymbolsCatalog};

const TWELVEDATA_BASE: &str = "https://api.twelvedata.com";

pub fn map_twelvedata_interval(tf: &str) -> &'static str {
    match tf.trim() {
        "1m" | "M1" => "1min", "5m" | "M5" => "5min", "15m" | "M15" => "15min",
        "30m" | "M30" => "30min", "45m" => "45min", "1H" | "1h" | "H1" => "1h",
        "2H" | "2h" | "H2" => "2h", "4H" | "4h" | "H4" => "4h", "8H" | "8h" | "H8" => "8h",
        "1D" | "1d" | "D" | "D1" => "1day", "1W" | "1w" | "W" | "W1" => "1week",
        "1M" | "MN1" => "1month",
        _ => "15min",
    }
}

pub fn parse_twelvedata_series(val: &Value) -> Result<Vec<Bar>, ApiError> {
    if val.get("status").and_then(Value::as_str) == Some("error") {
        let code = val.get("code").and_then(Value::as_u64).unwrap_or(400);
        let msg = val.get("message").and_then(Value::as_str).unwrap_or("Twelve Data error.");
        let err_code = if code == 429 {
            td_guard::record_rate_limited(60);
            "TWELVEDATA_RATE_LIMIT"
        } else {
            "TWELVEDATA_API_ERR"
        };
        return Err(ApiError::new(err_code, msg));
    }
    let Some(rows) = val.get("values").and_then(Value::as_array) else { return Ok(Vec::new()) };
    let mut bars = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(time) = row.get("datetime").and_then(Value::as_str).and_then(parse_utc_datetime) else { continue };
        let (open, high, low, close) = (parse_f64(&row["open"]), parse_f64(&row["high"]), parse_f64(&row["low"]), parse_f64(&row["close"]));
        let volume = parse_f64(&row["volume"]).max(0.0) as u64;
        if open > 0.0 && high > 0.0 && low > 0.0 && close > 0.0 {
            bars.push(Bar { time, open, high, low, close, volume });
        }
    }
    bars.sort_by_key(|b| b.time);
    bars.dedup_by_key(|b| b.time);
    Ok(bars)
}

fn parse_f64(v: &Value) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())).unwrap_or(0.0)
}

async fn get_authed(client: &Client, api_key: &str, url: &str) -> Result<(Value, Option<u32>), ApiError> {
    let resp = client
        .get(url)
        .header("Authorization", format!("apikey {}", api_key.trim()))
        .send()
        .await
        .map_err(|e| ApiError::new("TWELVEDATA_NET", format!("Twelve Data network error: {e}")))?;
    let status = resp.status();
    let credits_left = resp.headers().get("api-credits-left").and_then(|h| h.to_str().ok()).and_then(|s| s.trim().parse::<u32>().ok());
    let body = resp.text().await.unwrap_or_default();
    if status.as_u16() == 429 {
        td_guard::record_rate_limited(60);
        return Err(ApiError::new("TWELVEDATA_RATE_LIMIT", "Twelve Data minute/daily credit limit reached. Waiting before next update."));
    }
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(ApiError::new("TWELVEDATA_AUTH", "Invalid Twelve Data API key. Check your key in Settings -> Data Sources."));
    }
    let val = serde_json::from_str::<Value>(&body)
        .map_err(|e| ApiError::new("TWELVEDATA_PARSE", format!("Invalid Twelve Data JSON ({status}): {e}")))?;
    if !status.is_success() {
        let msg = val.get("message").and_then(Value::as_str).unwrap_or("Twelve Data request failed.");
        return Err(ApiError::new("TWELVEDATA_HTTP", format!("Twelve Data ({status}): {msg}")));
    }
    Ok((val, credits_left))
}

async fn fetch_history_remote(
    client: &Client, api_key: &str, td_sym: &str, interval: &str, timeframe: &str,
    count: u32, before_time: Option<i64>, is_background: bool,
) -> Result<(Vec<Bar>, Option<u32>), ApiError> {
    if let Err(wait) = td_guard::try_acquire_credit(is_background) {
        if let Some(stale) = td_guard::lookup_series(td_sym, interval, before_time, count, true) {
            return Ok(stale);
        }
        return Err(ApiError::new(
            "TWELVEDATA_RATE_LIMIT",
            format!("Twelve Data quota guard active: wait {}s before next request.", wait.as_secs().max(1)),
        ));
    }
    let mut url = format!(
        "{TWELVEDATA_BASE}/time_series?symbol={}&interval={interval}&outputsize={}&timezone=UTC&order=asc",
        url_encode(td_sym), count.clamp(1, 5_000),
    );
    if let Some(bt) = before_time.filter(|&t| t > 0) {
        let dt = format_utc_datetime(bt.saturating_sub(1));
        url.push_str(&format!("&end_date={}", url_encode(&dt)));
    }
    match get_authed(client, api_key, &url).await {
        Ok((val, credits)) => {
            let bars = parse_twelvedata_series(&val)?;
            td_guard::store_series(td_sym, interval, timeframe, before_time, count, &bars, credits);
            Ok((bars, credits))
        }
        Err(err) => {
            if err.code == "TWELVEDATA_RATE_LIMIT" {
                if let Some(stale) = td_guard::lookup_series(td_sym, interval, before_time, count, true) {
                    return Ok(stale);
                }
            }
            Err(err)
        }
    }
}

pub async fn fetch_history(
    client: &Client, api_key: &str, symbol: &str, timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<(Vec<Bar>, Option<u32>), ApiError> {
    let (td_sym, interval) = (to_twelvedata_symbol(symbol), map_twelvedata_interval(timeframe));
    if let Some(cached) = td_guard::lookup_series(&td_sym, interval, before_time, count, false) {
        return Ok(cached);
    }
    fetch_history_remote(client, api_key, &td_sym, interval, timeframe, count, before_time, false).await
}

pub async fn fetch_quote(
    client: &Client, api_key: &str, symbol: &str, timeframe: &str,
) -> Result<(DataTickPayload, Option<u32>), ApiError> {
    let (td_sym, interval) = (to_twelvedata_symbol(symbol), map_twelvedata_interval(timeframe));
    let (bars, credits) = match td_guard::lookup_series(&td_sym, interval, None, 1, false) {
        Some(cached) => cached,
        None => fetch_history_remote(client, api_key, &td_sym, interval, timeframe, 1, None, true).await?,
    };
    let bar = bars.into_iter().last()
        .ok_or_else(|| ApiError::new("TWELVEDATA_EMPTY", format!("No recent bars returned by Twelve Data for {symbol}.")))?;
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    Ok((DataTickPayload { symbol: symbol.to_string(), bid: bar.close, ask: bar.close, spread_pips: 0.0, timestamp_ms: now_ms, bar }, credits))
}

pub async fn search_symbols(client: &Client, api_key: &str, query: &str, limit: u32) -> Result<BrokerSymbolsCatalog, ApiError> {
    let q = query.trim();
    if q.is_empty() { return Ok(curated_catalog()); }
    let q_lower = q.to_ascii_lowercase();
    let local = filter_curated(&q_lower);
    let q_flat = q_lower.replace(['/', '_', '-', ' '], "");
    let exact_local = local.symbols.iter().any(|s| s.name.to_ascii_lowercase().replace('/', "") == q_flat);
    if q.len() < 3 || exact_local {
        return Ok(local);
    }
    if let Some(cached) = td_guard::lookup_search(&q_lower) {
        return Ok(cached);
    }
    if td_guard::try_acquire_credit(false).is_err() {
        return Ok(local);
    }
    let url = format!("{TWELVEDATA_BASE}/symbol_search?symbol={}&outputsize={}", url_encode(q), limit.clamp(1, 50));
    let (val, _) = get_authed(client, api_key, &url).await?;
    let mut symbols = Vec::new();
    if let Some(rows) = val.get("data").and_then(Value::as_array) {
        for item in rows {
            let Some(sym) = item.get("symbol").and_then(Value::as_str) else { continue };
            let name = item.get("instrument_name").and_then(Value::as_str).unwrap_or("");
            let kind = item.get("instrument_type").and_then(Value::as_str).unwrap_or("Market");
            let digits = if kind.eq_ignore_ascii_case("Forex") { 5 } else { 2 };
            let pt = 10f64.powi(-(digits as i32));
            symbols.push(BrokerSymbolInfo {
                name: sym.to_string(), description: name.to_string(), path: format!("{kind}\\Twelve Data"),
                digits, point: pt, tick_size: pt, tick_value: 1.0, contract_size: 1.0,
                vol_min: 0.01, vol_max: 100.0, vol_step: 0.01, selected: false,
            });
        }
    }
    let catalog = BrokerSymbolsCatalog { server: "Twelve Data".into(), total: symbols.len() as u32, aliases: Default::default(), symbols };
    td_guard::store_search(&q_lower, &catalog);
    Ok(catalog)
}

pub async fn test_connection(client: &Client, api_key: &str) -> DataSourceTestResult {
    let started = Instant::now();
    let res = fetch_history_remote(client, api_key, "EUR/USD", "1h", "1H", 1, None, false).await;
    match res.and_then(|(bars, credits)| {
        bars.into_iter().last().map(|b| (b.close, credits))
            .ok_or_else(|| ApiError::new("TWELVEDATA_EMPTY", "No bars returned by Twelve Data."))
    }) {
        Ok((price, credits)) => DataSourceTestResult {
            provider: DataSourceKind::TwelveData, ok: true, latency_ms: started.elapsed().as_millis() as u64,
            detail: match credits {
                Some(c) => format!("Connected to Twelve Data (EUR/USD @ {price:.5} · {c} credits left)"),
                None => format!("Connected to Twelve Data (EUR/USD @ {price:.5})"),
            },
            sample_price: Some(price), rate_limit_remaining: credits,
        },
        Err(err) => DataSourceTestResult {
            provider: DataSourceKind::TwelveData, ok: false, latency_ms: started.elapsed().as_millis() as u64,
            detail: err.message, sample_price: None, rate_limit_remaining: None,
        },
    }
}

fn filter_curated(q_lower: &str) -> BrokerSymbolsCatalog {
    let q_flat = q_lower.replace(['/', '_', '-', ' '], "");
    let all = curated_catalog();
    let symbols: Vec<BrokerSymbolInfo> = all.symbols.into_iter().filter(|s| {
        let name_l = s.name.to_ascii_lowercase();
        let desc_l = s.description.to_ascii_lowercase();
        name_l.contains(q_lower) || name_l.replace('/', "").contains(&q_flat) || desc_l.contains(q_lower)
    }).collect();
    BrokerSymbolsCatalog { server: "Twelve Data".into(), total: symbols.len() as u32, aliases: Default::default(), symbols }
}

fn curated_catalog() -> BrokerSymbolsCatalog {
    let presets = [
        ("XAU/USD", "Gold Spot / US Dollar", "Metals", 2), ("XAG/USD", "Silver Spot / US Dollar", "Metals", 3),
        ("EUR/USD", "Euro / US Dollar", "Forex", 5), ("GBP/USD", "British Pound / US Dollar", "Forex", 5),
        ("USD/JPY", "US Dollar / Japanese Yen", "Forex", 3), ("AUD/USD", "Australian Dollar / US Dollar", "Forex", 5),
        ("USD/CAD", "US Dollar / Canadian Dollar", "Forex", 5), ("USD/CHF", "US Dollar / Swiss Franc", "Forex", 5),
        ("DJI", "Dow Jones Industrial Average", "Indices", 2), ("NDX", "Nasdaq 100 Index", "Indices", 2),
        ("SPX", "S&P 500 Index", "Indices", 2), ("BTC/USD", "Bitcoin / US Dollar", "Crypto", 2),
        ("ETH/USD", "Ethereum / US Dollar", "Crypto", 2), ("AAPL", "Apple Inc.", "Stocks", 2),
        ("NVDA", "NVIDIA Corp.", "Stocks", 2), ("TSLA", "Tesla Inc.", "Stocks", 2),
        ("MSFT", "Microsoft Corp.", "Stocks", 2), ("SPY", "SPDR S&P 500 ETF", "ETF", 2),
    ];
    let symbols = presets.iter().map(|(n, d, c, dig)| {
        let pt = 10f64.powi(-(*dig as i32));
        BrokerSymbolInfo {
            name: (*n).into(), description: (*d).into(), path: format!("{c}\\Twelve Data"), digits: *dig,
            point: pt, tick_size: pt, tick_value: 1.0, contract_size: 1.0,
            vol_min: 0.01, vol_max: 100.0, vol_step: 0.01, selected: true,
        }
    }).collect();
    BrokerSymbolsCatalog { server: "Twelve Data".into(), total: presets.len() as u32, aliases: Default::default(), symbols }
}

fn url_encode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 8);
    for b in raw.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(b as char),
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

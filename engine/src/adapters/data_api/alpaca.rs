use std::time::Instant;
use reqwest::Client;
use serde_json::Value;
use crate::domain::data_source::{
    format_utc_datetime, parse_utc_datetime, timeframe_seconds, to_alpaca_symbol,
    DataSourceKind, DataSourceTestResult, DataTickPayload,
};
use crate::domain::market::{ApiError, Bar, BrokerSymbolInfo, BrokerSymbolsCatalog};

const ALPACA_DATA_BASE: &str = "https://data.alpaca.markets/v2";

pub fn map_alpaca_timeframe(tf: &str) -> &'static str {
    match tf.trim() {
        "1m" | "M1" => "1Min", "3m" | "M3" => "3Min", "5m" | "M5" => "5Min",
        "15m" | "M15" => "15Min", "30m" | "M30" => "30Min",
        "1H" | "1h" | "H1" => "1Hour", "2H" | "2h" | "H2" => "2Hour",
        "4H" | "4h" | "H4" => "4Hour", "1D" | "1d" | "D" | "D1" => "1Day",
        "1W" | "1w" | "W" | "W1" => "1Week", "1M" | "MN1" => "1Month",
        _ => "15Min",
    }
}

/// Splits `KEY_ID:SECRET_KEY` (stored as one OS Keychain secret) into `(key_id, secret_key)`.
pub fn split_alpaca_credentials(raw: &str) -> Result<(&str, &str), ApiError> {
    let trimmed = raw.trim();
    let Some((id, sec)) = trimmed.split_once(':') else {
        return Err(ApiError::new(
            "ALPACA_KEY_FORMAT",
            "Alpaca requires KEY_ID:SECRET_KEY separated by a colon (e.g. PK...:secret...).",
        ));
    };
    let (id, sec) = (id.trim(), sec.trim());
    if id.is_empty() || sec.is_empty() {
        return Err(ApiError::new("ALPACA_KEY_FORMAT", "Both Alpaca Key ID and Secret Key are required (KEY_ID:SECRET_KEY)."));
    }
    Ok((id, sec))
}

pub fn parse_alpaca_bars(val: &Value) -> Vec<Bar> {
    let Some(rows) = val.get("bars").and_then(Value::as_array) else { return Vec::new() };
    let mut bars = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(time) = row.get("t").and_then(Value::as_str).and_then(parse_utc_datetime) else { continue };
        let (o, h, l, c) = (pf(&row["o"]), pf(&row["h"]), pf(&row["l"]), pf(&row["c"]));
        let v = row.get("v").and_then(Value::as_u64).unwrap_or(0);
        if o > 0.0 && h > 0.0 && l > 0.0 && c > 0.0 {
            bars.push(Bar { time, open: o, high: h, low: l, close: c, volume: v });
        }
    }
    bars.sort_by_key(|b| b.time);
    bars.dedup_by_key(|b| b.time);
    bars
}

fn pf(v: &Value) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())).unwrap_or(0.0)
}

fn to_rfc3339(ts: i64) -> String {
    format!("{}Z", format_utc_datetime(ts).replace(' ', "T"))
}

async fn get_authed(client: &Client, raw_key: &str, url: &str) -> Result<Value, ApiError> {
    let (key_id, secret) = split_alpaca_credentials(raw_key)?;
    let resp = client.get(url)
        .header("APCA-API-KEY-ID", key_id)
        .header("APCA-API-SECRET-KEY", secret)
        .send().await
        .map_err(|e| ApiError::new("ALPACA_NET", format!("Alpaca network error: {e}")))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(ApiError::new("ALPACA_AUTH", "Alpaca rejected the API key. Check KEY_ID:SECRET_KEY in Settings -> Data Sources."));
    }
    if status.as_u16() == 429 {
        return Err(ApiError::new("ALPACA_RATE_LIMIT", "Alpaca rate limit reached. Retrying shortly."));
    }
    let val = serde_json::from_str::<Value>(&body)
        .map_err(|e| ApiError::new("ALPACA_PARSE", format!("Invalid Alpaca JSON ({status}): {e}")))?;
    if !status.is_success() {
        let msg = val.get("message").and_then(Value::as_str).unwrap_or("Alpaca request failed.");
        return Err(ApiError::new("ALPACA_HTTP", format!("Alpaca ({status}): {msg}")));
    }
    Ok(val)
}

pub async fn fetch_history(
    client: &Client, raw_key: &str, symbol: &str, timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<Vec<Bar>, ApiError> {
    let sym = to_alpaca_symbol(symbol);
    let tf = map_alpaca_timeframe(timeframe);
    let lim = count.clamp(1, 5_000);
    let now_s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let end_s = before_time.filter(|&t| t > 0).map(|t| t.saturating_sub(1)).unwrap_or(now_s);
    // Look back wide enough to span weekends & overnight equity sessions
    let span_s = timeframe_seconds(timeframe).saturating_mul((lim as i64).saturating_mul(6)).clamp(86_400 * 10, 86_400 * 1_800);
    let start_s = end_s.saturating_sub(span_s);
    let url = format!(
        "{ALPACA_DATA_BASE}/stocks/{sym}/bars?timeframe={tf}&limit={lim}&feed=iex&adjustment=split&sort=desc&start={}&end={}",
        to_rfc3339(start_s), to_rfc3339(end_s),
    );
    Ok(parse_alpaca_bars(&get_authed(client, raw_key, &url).await?))
}

pub async fn fetch_quote(client: &Client, raw_key: &str, symbol: &str, timeframe: &str) -> Result<DataTickPayload, ApiError> {
    let sym = to_alpaca_symbol(symbol);
    let url = format!("{ALPACA_DATA_BASE}/stocks/{sym}/snapshot?feed=iex");
    let val = get_authed(client, raw_key, &url).await?;
    let trade_px = pf(&val["latestTrade"]["p"]);
    let raw_bid = pf(&val["latestQuote"]["bp"]);
    let raw_ask = pf(&val["latestQuote"]["ap"]);
    let bid = if raw_bid > 0.0 { raw_bid } else { trade_px };
    let ask = if raw_ask > 0.0 && raw_ask >= bid { raw_ask } else { bid };
    if bid <= 0.0 {
        return Err(ApiError::new("ALPACA_EMPTY", format!("No live IEX quote returned by Alpaca for {symbol}.")));
    }
    let mb = &val["minuteBar"];
    let tf_s = timeframe_seconds(timeframe).max(60);
    let now_s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let bar_t = mb.get("t").and_then(Value::as_str).and_then(parse_utc_datetime).map(|t| (t / tf_s) * tf_s).unwrap_or((now_s / tf_s) * tf_s);
    let o = pf(&mb["o"]);
    let bar = if o > 0.0 {
        Bar { time: bar_t, open: o, high: pf(&mb["h"]).max(bid), low: pf(&mb["l"]).min(bid), close: bid, volume: mb.get("v").and_then(Value::as_u64).unwrap_or(0) }
    } else {
        Bar { time: bar_t, open: bid, high: bid, low: bid, close: bid, volume: 0 }
    };
    let spread_pips = ((ask - bid).max(0.0) * 100.0 * 10.0).round() / 10.0;
    let ts_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    Ok(DataTickPayload { symbol: symbol.into(), bid, ask, spread_pips, timestamp_ms: ts_ms, bar })
}

pub fn search_symbols(query: &str, limit: u32) -> BrokerSymbolsCatalog {
    const POPULAR: &[(&str, &str)] = &[
        ("AAPL", "Apple Inc."), ("NVDA", "NVIDIA Corp."), ("MSFT", "Microsoft Corp."),
        ("TSLA", "Tesla Inc."), ("AMZN", "Amazon.com Inc."), ("META", "Meta Platforms"),
        ("GOOGL", "Alphabet Inc."), ("AMD", "Advanced Micro Devices"), ("SPY", "SPDR S&P 500 ETF"),
        ("QQQ", "Invesco QQQ Trust"), ("IWM", "iShares Russell 2000 ETF"), ("DIA", "SPDR Dow Jones ETF"),
        ("NFLX", "Netflix Inc."), ("PLTR", "Palantir Technologies"), ("COIN", "Coinbase Global"),
        ("MSTR", "Strategy Inc."), ("JPM", "JPMorgan Chase"), ("GLD", "SPDR Gold Shares ETF"),
        ("SLV", "iShares Silver Trust"), ("TLT", "iShares 20+ Year Treasury ETF"),
        ("AVGO", "Broadcom Inc."), ("SMCI", "Super Micro Computer"), ("ARM", "Arm Holdings"),
    ];
    let q = query.trim().to_ascii_uppercase();
    let max = limit.clamp(1, 50) as usize;
    let mut symbols: Vec<BrokerSymbolInfo> = POPULAR.iter()
        .filter(|(t, n)| q.is_empty() || t.contains(&q) || n.to_ascii_uppercase().contains(&q))
        .take(max)
        .map(|(t, n)| equity_info(t, n, true))
        .collect();
    if !q.is_empty() && q.len() <= 6 && q.chars().all(|c| c.is_ascii_alphabetic() || c == '.') && !symbols.iter().any(|s| s.name == q) {
        symbols.insert(0, equity_info(&q, "US Equity (Alpaca IEX)", false));
    }
    BrokerSymbolsCatalog { server: "Alpaca IEX".into(), total: symbols.len() as u32, aliases: Default::default(), symbols }
}

fn equity_info(name: &str, desc: &str, selected: bool) -> BrokerSymbolInfo {
    BrokerSymbolInfo {
        name: name.into(), description: desc.into(), path: "Stocks\\Alpaca".into(), digits: 2,
        point: 0.01, tick_size: 0.01, tick_value: 1.0, contract_size: 1.0,
        vol_min: 1.0, vol_max: 100_000.0, vol_step: 1.0, selected,
    }
}

pub async fn test_connection(client: &Client, raw_key: &str) -> DataSourceTestResult {
    let started = Instant::now();
    match fetch_quote(client, raw_key, "AAPL", "1H").await {
        Ok(tick) => DataSourceTestResult {
            provider: DataSourceKind::Alpaca, ok: true, latency_ms: started.elapsed().as_millis() as u64,
            detail: format!("Connected to Alpaca IEX (AAPL @ {:.2})", tick.bid),
            sample_price: Some(tick.bid), rate_limit_remaining: None,
        },
        Err(err) => DataSourceTestResult {
            provider: DataSourceKind::Alpaca, ok: false, latency_ms: started.elapsed().as_millis() as u64,
            detail: err.message, sample_price: None, rate_limit_remaining: None,
        },
    }
}

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use reqwest::Client;
use serde_json::Value;
use crate::domain::data_source::{to_okx_inst_id, DataSourceKind, DataSourceTestResult, DataTickPayload};
use crate::domain::market::{ApiError, Bar, BrokerSymbolInfo, BrokerSymbolsCatalog};
use crate::use_cases::market_context::structure::symbol_pip_size;

const OKX_BASES: [&str; 2] = ["https://www.okx.com", "https://openapi.okx.com"];
static OKX_CACHE: OnceLock<Mutex<Option<(Instant, Vec<BrokerSymbolInfo>)>>> = OnceLock::new();

pub fn map_okx_bar(tf: &str) -> &'static str {
    match tf.trim() {
        "1m" | "M1" => "1m", "3m" | "M3" => "3m", "5m" | "M5" => "5m", "15m" | "M15" => "15m",
        "30m" | "M30" => "30m", "1H" | "1h" | "H1" => "1H", "2H" | "2h" | "H2" => "2H",
        "4H" | "4h" | "H4" => "4H", "6H" | "6h" | "H6" => "6Hutc", "12H" | "12h" | "H12" => "12Hutc",
        "1D" | "1d" | "D" | "D1" => "1Dutc", "1W" | "1w" | "W" | "W1" => "1Wutc", "1M" | "MN1" => "1Mutc",
        _ => "15m",
    }
}

pub fn parse_okx_candles(val: &Value) -> Result<Vec<Bar>, ApiError> {
    if let Some(code) = val.get("code").and_then(Value::as_str) {
        if code != "0" {
            let msg = val.get("msg").and_then(Value::as_str).unwrap_or("OKX API error.");
            return Err(ApiError::new("OKX_API_ERR", format!("OKX ({code}): {msg}")));
        }
    }
    let Some(rows) = val.get("data").and_then(Value::as_array) else { return Ok(Vec::new()) };
    let mut bars = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(c) = row.as_array() else { continue };
        if c.len() < 6 { continue; }
        let Some(ts_ms) = c[0].as_str().and_then(|s| s.parse::<i64>().ok()).or_else(|| c[0].as_i64()) else { continue };
        let (open, high, low, close) = (pf(&c[1]), pf(&c[2]), pf(&c[3]), pf(&c[4]));
        let volume = pf(&c[5]).max(0.0) as u64;
        if open > 0.0 && high > 0.0 && low > 0.0 && close > 0.0 {
            bars.push(Bar { time: ts_ms / 1000, open, high, low, close, volume });
        }
    }
    bars.sort_by_key(|b| b.time);
    bars.dedup_by_key(|b| b.time);
    Ok(bars)
}

fn pf(v: &Value) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())).unwrap_or(0.0)
}

async fn get_json(client: &Client, path: &str) -> Result<Value, ApiError> {
    let mut last_err = ApiError::new("OKX_NET", "OKX request failed.");
    for base in OKX_BASES {
        match client.get(format!("{base}{path}")).send().await {
            Ok(resp) => {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                if status.is_success() {
                    return serde_json::from_str::<Value>(&body)
                        .map_err(|e| ApiError::new("OKX_PARSE", format!("Invalid OKX JSON: {e}")));
                }
                let detail: String = body.trim().chars().take(160).collect();
                last_err = ApiError::new("OKX_HTTP", format!("OKX ({status}): {detail}"));
                if !status.is_server_error() { return Err(last_err); }
            }
            Err(e) => {
                let dbg = format!("{e:?}").to_ascii_lowercase();
                let is_tls = dbg.contains("cert") || dbg.contains("tls") || dbg.contains("issuer") || dbg.contains("handshake");
                let msg = if is_tls {
                    "OKX TLS blocked by local network/ISP (invalid certificate). Use Binance Public or a VPN.".into()
                } else {
                    format!("OKX network error: {e}")
                };
                last_err = ApiError::new("OKX_NET", msg);
            }
        }
    }
    Err(last_err)
}

pub async fn fetch_history(
    client: &Client, symbol: &str, timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<Vec<Bar>, ApiError> {
    let inst = to_okx_inst_id(symbol);
    let bar = map_okx_bar(timeframe);
    let goal = count.clamp(1, 1_500) as usize;
    let mut after_ms = before_time.filter(|&t| t > 0).map(|t| t.saturating_mul(1000));
    let mut collected = Vec::with_capacity(goal);

    for page in 0..6 {
        let remaining = goal.saturating_sub(collected.len());
        if remaining == 0 { break; }
        let limit = remaining.min(300);
        let endpoint = if page == 0 && after_ms.is_none() { "candles" } else { "history-candles" };
        let mut path = format!("/api/v5/market/{endpoint}?instId={inst}&bar={bar}&limit={limit}");
        if let Some(ms) = after_ms { path.push_str(&format!("&after={ms}")); }
        let chunk = parse_okx_candles(&get_json(client, &path).await?)?;
        if chunk.is_empty() { break; }
        let (earliest, received) = (chunk[0].time, chunk.len());
        collected.extend(chunk);
        if received < limit { break; }
        after_ms = Some(earliest.saturating_mul(1000));
    }

    collected.sort_by_key(|b| b.time);
    collected.dedup_by_key(|b| b.time);
    if collected.len() > goal { collected.drain(0..(collected.len() - goal)); }
    Ok(collected)
}

pub async fn fetch_quote(client: &Client, symbol: &str, timeframe: &str) -> Result<DataTickPayload, ApiError> {
    let inst = to_okx_inst_id(symbol);
    let bar_tf = map_okx_bar(timeframe);
    let tick_path = format!("/api/v5/market/ticker?instId={inst}");
    let candle_path = format!("/api/v5/market/candles?instId={inst}&bar={bar_tf}&limit=1");
    let (tick_res, candle_res) = tokio::join!(
        get_json(client, &tick_path),
        get_json(client, &candle_path),
    );
    let tick_val = tick_res?;
    let row = tick_val.pointer("/data/0")
        .ok_or_else(|| ApiError::new("OKX_EMPTY", format!("No live ticker returned by OKX for {symbol}.")))?;
    let mut bar = parse_okx_candles(&candle_res?)?.into_iter().last()
        .ok_or_else(|| ApiError::new("OKX_EMPTY", format!("No live candle returned by OKX for {symbol}.")))?;
    let bid = pf(&row["bidPx"]).max(pf(&row["last"]));
    let ask = pf(&row["askPx"]).max(bid);
    bar.close = bid;
    if bid > bar.high { bar.high = bid; }
    if bid < bar.low { bar.low = bid; }
    let pip = symbol_pip_size(symbol).max(1e-6);
    let spread_pips = ((ask - bid).max(0.0) / pip * 10.0).round() / 10.0;
    let ts_ms = row.get("ts").and_then(Value::as_str).and_then(|s| s.parse::<u64>().ok())
        .unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0));
    Ok(DataTickPayload { symbol: symbol.into(), bid, ask, spread_pips, timestamp_ms: ts_ms, bar })
}

pub async fn search_symbols(client: &Client, query: &str, limit: u32) -> Result<BrokerSymbolsCatalog, ApiError> {
    let cache = OKX_CACHE.get_or_init(|| Mutex::new(None));
    let cached = cache.lock().ok().and_then(|g| g.as_ref().and_then(|(ts, rows)| (ts.elapsed() < Duration::from_secs(900)).then(|| rows.clone())));
    let all_rows = match cached {
        Some(rows) => rows,
        None => {
            let val = get_json(client, "/api/v5/public/instruments?instType=SPOT").await?;
            let mut rows = Vec::new();
            if let Some(arr) = val.get("data").and_then(Value::as_array) {
                for item in arr {
                    if item.get("state").and_then(Value::as_str) != Some("live") { continue; }
                    let quote = item.get("quoteCcy").and_then(Value::as_str).unwrap_or("");
                    if !matches!(quote, "USDT" | "USD" | "USDC") { continue; }
                    let Some(id) = item.get("instId").and_then(Value::as_str) else { continue };
                    let base = item.get("baseCcy").and_then(Value::as_str).unwrap_or("");
                    let tick = pf(&item["tickSz"]);
                    let digits = if tick > 0.0 { (-tick.log10()).round().clamp(0.0, 6.0) as u32 } else { 2 };
                    let pt = 10f64.powi(-(digits as i32));
                    rows.push(BrokerSymbolInfo {
                        name: id.to_string(), description: format!("{base} / {quote} Spot"),
                        path: "Crypto\\OKX".into(), digits, point: pt, tick_size: pt,
                        tick_value: 1.0, contract_size: 1.0, vol_min: 0.001, vol_max: 1000.0, vol_step: 0.001,
                        selected: matches!(base, "BTC" | "ETH" | "SOL" | "TON" | "SUI" | "XAUT"),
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
    Ok(BrokerSymbolsCatalog { server: "OKX Public".into(), total: all_rows.len() as u32, aliases: Default::default(), symbols })
}

pub async fn test_connection(client: &Client) -> DataSourceTestResult {
    let started = Instant::now();
    match fetch_quote(client, "BTC-USDT", "15m").await {
        Ok(tick) => DataSourceTestResult {
            provider: DataSourceKind::Okx, ok: true, latency_ms: started.elapsed().as_millis() as u64,
            detail: format!("Connected to OKX Public (BTC-USDT @ {:.2})", tick.bid),
            sample_price: Some(tick.bid), rate_limit_remaining: None,
        },
        Err(err) => DataSourceTestResult {
            provider: DataSourceKind::Okx, ok: false, latency_ms: started.elapsed().as_millis() as u64,
            detail: err.message, sample_price: None, rate_limit_remaining: None,
        },
    }
}

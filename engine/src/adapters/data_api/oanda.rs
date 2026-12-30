use std::sync::{atomic::Ordering, Arc};
use std::time::{Duration, Instant};
use futures_util::StreamExt;
use reqwest::{Client, Response};
use serde_json::Value;
use tauri::AppHandle;
use crate::adapters::agent::hub::AgentHub;
use crate::adapters::alert_engine::AlertEngine;
use crate::adapters::data_api::poller::{emit_data_tick, error_backoff_delay, wait_or_wake, DataApiRuntime};
use crate::adapters::data_api::provider_helpers::{
    now_epoch_ms, parse_json_f64 as parse_f64, read_capped_body, validate_path_segment, MAX_API_BODY_BYTES,
};
use crate::domain::data_source::{
    timeframe_seconds, to_oanda_instrument, DataSourceKind, DataSourceTestResult, DataTickPayload, OandaEnvironment,
};
use crate::domain::market::{ApiError, Bar, BrokerSymbolInfo, BrokerSymbolsCatalog};
use crate::ports::secrets::CredentialStorePort;
use crate::use_cases::market_context::structure::symbol_pip_size;

const MAX_OANDA_STREAM_BUF_BYTES: usize = 256 * 1024;

pub fn map_oanda_granularity(tf: &str) -> &'static str {
    match tf.trim() {
        "1m" | "M1" => "M1", "2m" | "M2" => "M2", "4m" | "M4" => "M4", "5m" | "M5" => "M5",
        "10m" | "M10" => "M10", "15m" | "M15" => "M15", "30m" | "M30" => "M30",
        "1H" | "1h" | "H1" => "H1", "2H" | "2h" | "H2" => "H2", "3H" | "3h" | "H3" => "H3",
        "4H" | "4h" | "H4" => "H4", "6H" | "6h" | "H6" => "H6", "8H" | "8h" | "H8" => "H8",
        "12H" | "12h" | "H12" => "H12", "1D" | "1d" | "D" | "D1" => "D",
        "1W" | "1w" | "W" | "W1" => "W", "1M" | "MN1" => "M",
        _ => "M15",
    }
}

pub fn parse_oanda_candles(val: &Value) -> Vec<Bar> {
    let Some(rows) = val.get("candles").and_then(Value::as_array) else { return Vec::new() };
    let mut bars = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(time) = parse_unix_secs(&row["time"]) else { continue };
        let Some(ohlc) = row.get("mid").or_else(|| row.get("bid")) else { continue };
        let (open, high, low, close) = (parse_f64(&ohlc["o"]), parse_f64(&ohlc["h"]), parse_f64(&ohlc["l"]), parse_f64(&ohlc["c"]));
        let volume = row.get("volume").and_then(Value::as_u64).unwrap_or(0);
        if open > 0.0 && high > 0.0 && low > 0.0 && close > 0.0 {
            bars.push(Bar { time, open, high, low, close, volume });
        }
    }
    bars.sort_by_key(|b| b.time);
    bars.dedup_by_key(|b| b.time);
    bars
}

/// Parses an OANDA v20 NDJSON streaming line; returns `Some((bid, ask, timestamp_ms))` for `PRICE` frames.
pub fn parse_oanda_stream_price(line: &str) -> Option<(f64, f64, u64)> {
    let val = serde_json::from_str::<Value>(line).ok()?;
    if val.get("type").and_then(Value::as_str) != Some("PRICE") { return None; }
    let bid = val.pointer("/bids/0/price").map(parse_f64).unwrap_or(0.0);
    let ask = val.pointer("/asks/0/price").map(parse_f64).unwrap_or(0.0);
    if bid <= 0.0 || ask <= 0.0 { return None; }
    Some((bid, ask, parse_unix_ms(&val["time"]).unwrap_or_else(now_epoch_ms)))
}

fn parse_unix_secs(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_f64().map(|f| f.floor() as i64))
        .or_else(|| v.as_str()?.trim().split('.').next()?.parse::<i64>().ok())
}

fn parse_unix_ms(v: &Value) -> Option<u64> {
    v.as_f64().or_else(|| v.as_str()?.trim().parse::<f64>().ok()).map(|f| (f * 1000.0) as u64)
}

async fn get_authed_json(client: &Client, api_key: &str, url: &str) -> Result<Value, ApiError> {
    let resp = client.get(url)
        .header("Authorization", format!("Bearer {}", api_key.trim()))
        .header("Accept-Datetime-Format", "UNIX")
        .send().await.map_err(|e| ApiError::new("OANDA_NET", format!("OANDA network error: {e}")))?;
    let status = resp.status();
    let body = read_capped_body(resp, MAX_API_BODY_BYTES).await;
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(ApiError::new("OANDA_AUTH", "OANDA rejected the API token. Verify token and Practice/Live mode."));
    }
    let val = serde_json::from_str::<Value>(&body)
        .map_err(|e| ApiError::new("OANDA_PARSE", format!("Invalid OANDA JSON ({status}): {e}")))?;
    if !status.is_success() {
        let msg = val.get("errorMessage").and_then(Value::as_str).unwrap_or("OANDA request failed.");
        return Err(ApiError::new("OANDA_HTTP", format!("OANDA ({status}): {msg}")));
    }
    Ok(val)
}

pub async fn fetch_primary_account_id(client: &Client, api_key: &str, env: OandaEnvironment) -> Result<String, ApiError> {
    let val = get_authed_json(client, api_key, &format!("{}/v3/accounts", env.rest_base_url())).await?;
    val.pointer("/accounts/0/id").and_then(Value::as_str).map(str::to_string)
        .ok_or_else(|| ApiError::new("OANDA_NO_ACCOUNT", "No OANDA account found for this API token."))
}

pub async fn fetch_history(
    client: &Client, api_key: &str, env: OandaEnvironment, symbol: &str, timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<Vec<Bar>, ApiError> {
    let raw_inst = to_oanda_instrument(symbol);
    let (inst, gran) = (validate_path_segment(&raw_inst, "OANDA")?, map_oanda_granularity(timeframe));
    let mut url = format!("{}/v3/instruments/{inst}/candles?granularity={gran}&count={}&price=M", env.rest_base_url(), count.clamp(1, 5_000));
    if let Some(bt) = before_time.filter(|&t| t > 0) { url.push_str(&format!("&to={}", bt.saturating_sub(1))); }
    Ok(parse_oanda_candles(&get_authed_json(client, api_key, &url).await?))
}

pub async fn fetch_quote(
    client: &Client, api_key: &str, env: OandaEnvironment, symbol: &str, timeframe: &str,
) -> Result<DataTickPayload, ApiError> {
    let raw_inst = to_oanda_instrument(symbol);
    let (inst, gran) = (validate_path_segment(&raw_inst, "OANDA")?, map_oanda_granularity(timeframe));
    let url = format!("{}/v3/instruments/{inst}/candles?granularity={gran}&count=1&price=MBA", env.rest_base_url());
    let val = get_authed_json(client, api_key, &url).await?;
    let last_raw = val.get("candles").and_then(Value::as_array).and_then(|a| a.last())
        .ok_or_else(|| ApiError::new("OANDA_EMPTY", format!("No live candle returned by OANDA for {symbol}.")))?;
    let bar = parse_oanda_candles(&val).into_iter().last()
        .ok_or_else(|| ApiError::new("OANDA_EMPTY", format!("Could not parse OANDA candle for {symbol}.")))?;
    let bid = last_raw.pointer("/bid/c").map(parse_f64).filter(|&v| v > 0.0).unwrap_or(bar.close);
    let ask = last_raw.pointer("/ask/c").map(parse_f64).filter(|&v| v > 0.0).unwrap_or(bid);
    let pip = symbol_pip_size(symbol).max(1e-6);
    let spread_pips = ((ask - bid).max(0.0) / pip * 10.0).round() / 10.0;
    Ok(DataTickPayload { symbol: symbol.to_string(), bid, ask, spread_pips, timestamp_ms: now_epoch_ms(), bar })
}

pub async fn open_pricing_stream(
    client: &Client, api_key: &str, env: OandaEnvironment, account_id: &str, symbol: &str,
) -> Result<Response, ApiError> {
    let acct = validate_path_segment(account_id, "OANDA")?;
    let raw_inst = to_oanda_instrument(symbol);
    let inst = validate_path_segment(&raw_inst, "OANDA")?;
    let url = format!("{}/v3/accounts/{acct}/pricing/stream?instruments={inst}", env.stream_base_url());
    let resp = client.get(&url)
        .header("Authorization", format!("Bearer {}", api_key.trim()))
        .header("Accept-Datetime-Format", "UNIX")
        .send().await.map_err(|e| ApiError::new("OANDA_STREAM_NET", format!("OANDA stream error: {e}")))?;
    if !resp.status().is_success() {
        return Err(ApiError::new("OANDA_STREAM_HTTP", format!("OANDA stream HTTP {}", resp.status())));
    }
    Ok(resp)
}

pub async fn search_symbols(
    client: &Client, api_key: &str, env: OandaEnvironment, query: &str, limit: u32,
) -> Result<BrokerSymbolsCatalog, ApiError> {
    let account_id = fetch_primary_account_id(client, api_key, env).await?;
    let acct = validate_path_segment(&account_id, "OANDA")?;
    let val = get_authed_json(client, api_key, &format!("{}/v3/accounts/{acct}/instruments", env.rest_base_url())).await?;
    let (q, max) = (query.trim().to_ascii_uppercase(), limit.clamp(1, 100) as usize);
    let arr = val.get("instruments").and_then(Value::as_array);
    let total = arr.map(|a| a.len() as u32).unwrap_or(0);
    let mut symbols = Vec::new();
    if let Some(rows) = arr {
        for item in rows {
            let Some(name) = item.get("name").and_then(Value::as_str) else { continue };
            let desc = item.get("displayName").and_then(Value::as_str).unwrap_or(name);
            let kind = item.get("type").and_then(Value::as_str).unwrap_or("CFD");
            if !q.is_empty() && !name.contains(&q) && !desc.to_ascii_uppercase().contains(&q) && !name.replace('_', "").contains(&q) { continue; }
            let digits = item.get("displayPrecision").and_then(Value::as_u64).unwrap_or(5).min(6) as u32;
            let pt = 10f64.powi(-(digits as i32));
            symbols.push(BrokerSymbolInfo {
                name: name.to_string(), description: desc.to_string(), path: format!("{kind}\\OANDA"),
                digits, point: pt, tick_size: pt, tick_value: 1.0, contract_size: 1.0,
                vol_min: 0.01, vol_max: 100.0, vol_step: 0.01,
                selected: matches!(name, "XAU_USD" | "EUR_USD" | "GBP_USD" | "USD_JPY"),
            });
            if symbols.len() >= max { break; }
        }
    }
    Ok(BrokerSymbolsCatalog { server: format!("OANDA {:?}", env), total, aliases: Default::default(), symbols })
}

pub async fn test_connection(client: &Client, api_key: &str, env: OandaEnvironment) -> DataSourceTestResult {
    let started = Instant::now();
    let res = match fetch_primary_account_id(client, api_key, env).await {
        Ok(acct) => fetch_quote(client, api_key, env, "EURUSD", "1H").await.map(|t| (acct, t)),
        Err(e) => Err(e),
    };
    match res {
        Ok((acct, tick)) => DataSourceTestResult {
            provider: DataSourceKind::Oanda, ok: true, latency_ms: started.elapsed().as_millis() as u64,
            detail: format!("Connected to OANDA {:?} ({acct}) · EUR/USD @ {:.5}", env, tick.bid),
            sample_price: Some(tick.bid), rate_limit_remaining: None,
        },
        Err(err) => DataSourceTestResult {
            provider: DataSourceKind::Oanda, ok: false, latency_ms: started.elapsed().as_millis() as u64,
            detail: err.message, sample_price: None, rate_limit_remaining: None,
        },
    }
}

pub(crate) async fn run_oanda_stream_cycle(
    rt: &Arc<DataApiRuntime>, gen: u64, env: OandaEnvironment, orig_sym: &str, raw: &str, tf: &str,
    app: &AppHandle, creds: &Arc<dyn CredentialStorePort>, hub: &Arc<AgentHub>, alerts: &Arc<AlertEngine>,
) {
    let Some(key) = rt.cached_key(creds, DataSourceKind::Oanda).await else {
        rt.record_api_health(Some(DataSourceKind::Oanda), false, false, "Add OANDA or Twelve Data API key in Settings -> Data Sources".into(), None, Some("FX/Gold API key not configured".into()));
        wait_or_wake(rt, gen, Duration::from_secs(15)).await;
        return;
    };
    let mut current_bar = match fetch_quote(&rt.rest_http, &key, env, raw, tf).await {
        Ok(mut tick) => {
            tick.symbol = orig_sym.into();
            emit_data_tick(app, hub, alerts, &tick);
            rt.record_api_health(Some(DataSourceKind::Oanda), true, false, format!("OANDA {:?} · {raw}", env), None, None);
            Some(tick.bar)
        }
        Err(e) => {
            let delay = error_backoff_delay(&e.code, &e.message, Duration::from_secs(5));
            rt.record_api_health(Some(DataSourceKind::Oanda), false, false, e.message.clone(), None, Some(e.message));
            wait_or_wake(rt, gen, delay).await;
            return;
        }
    };
    let cached = rt.oanda_account.lock().ok().and_then(|g| g.as_ref().filter(|(e, _)| *e == env).map(|(_, id)| id.clone()));
    let acct_id = match cached {
        Some(id) => Ok(id),
        None => fetch_primary_account_id(&rt.rest_http, &key, env).await.inspect(|id| { if let Ok(mut g) = rt.oanda_account.lock() { *g = Some((env, id.clone())); } }),
    };
    if let Ok(account_id) = acct_id {
        if let Ok(resp) = open_pricing_stream(&rt.stream_http, &key, env, &account_id, raw).await {
            rt.record_api_health(Some(DataSourceKind::Oanda), true, true, format!("OANDA {:?} Live Stream · {raw}", env), None, None);
            let (tf_secs, pip) = (timeframe_seconds(tf).max(60), symbol_pip_size(raw).max(1e-6));
            let (mut stream, mut buf) = (resp.bytes_stream(), String::new());
            while rt.generation.load(Ordering::SeqCst) == gen {
                let next = tokio::select! { _ = rt.notify.notified() => break, item = stream.next() => item };
                let Some(Ok(bytes)) = next else { break };
                if buf.len().saturating_add(bytes.len()) > MAX_OANDA_STREAM_BUF_BYTES { break; }
                buf.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(nl) = buf.find('\n') {
                    let line = buf[..nl].trim().to_string();
                    buf.drain(..=nl);
                    if let Some((bid, ask, ts_ms)) = parse_oanda_stream_price(&line) {
                        let (mid, bucket) = ((bid + ask) * 0.5, ((ts_ms / 1000) as i64 / tf_secs) * tf_secs);
                        let bar = match current_bar {
                            Some(mut b) if b.time == bucket => { b.close = mid; b.high = b.high.max(mid); b.low = b.low.min(mid); b.volume += 1; b }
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

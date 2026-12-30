use std::sync::{atomic::{AtomicU64, Ordering}, Arc};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use reqwest::{Client, StatusCode, Upgraded};
use serde_json::Value;
use tauri::AppHandle;
use tokio::io::AsyncWriteExt;
use tokio::sync::Notify;
use crate::adapters::agent::hub::AgentHub;
use crate::adapters::alert_engine::AlertEngine;
use crate::adapters::data_api::poller::{emit_data_tick, error_backoff_delay, wait_or_wake, DataApiRuntime};
use crate::adapters::data_api::td_guard as td_guard;
use crate::adapters::data_api::twelvedata::{fetch_quote, map_twelvedata_interval};
use crate::adapters::ws::codec::{
    compute_ws_accept_key, encode_masked_ws_frame, generate_ws_client_key, next_ws_mask, read_ws_frame, WsFrame,
};
use crate::domain::data_source::{timeframe_seconds, to_twelvedata_symbol, DataSourceKind, DataTickPayload};
use crate::domain::market::Bar;
use crate::ports::secrets::CredentialStorePort;
use crate::use_cases::market_context::structure::symbol_pip_size;

const TD_WS_UPGRADE_URL: &str = "https://ws.twelvedata.com/v1/quotes/price";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TdWsOutcome { Interrupted, PlanUnsupported, Disconnected(String) }

#[derive(Debug, Clone, PartialEq)]
pub enum TdWsEvent {
    SubscribeOk,
    SubscribeFailed(String),
    Price { price: f64, bid: f64, ask: f64, ts_ms: u64 },
    Heartbeat,
    Other,
}

fn norm_sym(s: &str) -> String { s.trim().to_ascii_uppercase().replace(['/', '_', '-', ' '], "") }
fn parse_num(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())).filter(|n| n.is_finite() && *n > 0.0)
}

pub fn parse_td_ws_message(text: &str, expected_td_sym: &str) -> TdWsEvent {
    let Ok(val) = serde_json::from_str::<Value>(text) else { return TdWsEvent::Other };
    match val.get("event").and_then(Value::as_str).unwrap_or("") {
        "subscribe-status" => {
            let status = val.get("status").and_then(Value::as_str).unwrap_or("");
            let exp = norm_sym(expected_td_sym);
            let matched_ok = val.get("success").and_then(Value::as_array).is_some_and(|arr| {
                arr.iter().any(|it| it.get("symbol").and_then(Value::as_str).is_some_and(|s| norm_sym(s) == exp))
            });
            let has_fail = val.get("fails").and_then(Value::as_array).is_some_and(|arr| !arr.is_empty());
            if status == "ok" && matched_ok && !has_fail {
                TdWsEvent::SubscribeOk
            } else {
                let reason = val.get("message").and_then(Value::as_str).unwrap_or("Symbol not enabled for WebSocket on current Twelve Data plan");
                TdWsEvent::SubscribeFailed(reason.to_string())
            }
        }
        "price" => {
            if val.get("symbol").and_then(Value::as_str).is_some_and(|s| norm_sym(s) != norm_sym(expected_td_sym)) {
                return TdWsEvent::Other;
            }
            let Some(price) = parse_num(&val["price"]) else { return TdWsEvent::Other };
            let (bid, ask) = (parse_num(&val["bid"]).unwrap_or(price), parse_num(&val["ask"]).unwrap_or(price));
            let raw_ts = val.get("timestamp").and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())));
            let ts_ms = match raw_ts {
                Some(t) if t > 10_000_000_000 => t,
                Some(t) if t > 0 => t.saturating_mul(1_000),
                _ => SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0),
            };
            TdWsEvent::Price { price, bid, ask, ts_ms }
        }
        "heartbeat" => TdWsEvent::Heartbeat,
        _ => TdWsEvent::Other,
    }
}

async fn write_ws_frame(ws: &mut Upgraded, opcode: u8, payload: &[u8]) -> std::io::Result<()> {
    tokio::time::timeout(Duration::from_secs(10), async {
        ws.write_all(&encode_masked_ws_frame(opcode, payload, next_ws_mask())).await?;
        ws.flush().await
    }).await.map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "WS write timed out"))?
}

/// Hybrid Twelve Data live loop: tries RFC 6455 WebSocket first (0 REST credits), then falls back to quota-paced REST.
pub(crate) async fn run_twelvedata_cycle(
    rt: &Arc<DataApiRuntime>, gen: u64, orig_sym: &str, raw: &str, tf: &str,
    app: &AppHandle, creds: &Arc<dyn CredentialStorePort>, hub: &Arc<AgentHub>, alerts: &Arc<AlertEngine>,
) {
    let Some(k) = rt.cached_key(creds, DataSourceKind::TwelveData).await else {
        rt.record_api_health(Some(DataSourceKind::TwelveData), false, false, "Add Twelve Data API key in Settings -> Data Sources".into(), None, Some("API key not configured".into()));
        wait_or_wake(rt, gen, Duration::from_secs(15)).await;
        return;
    };
    let (td_sym, interval) = (to_twelvedata_symbol(raw), map_twelvedata_interval(tf));
    if !td_guard::is_ws_unsupported(&td_sym) {
        wait_or_wake(rt, gen, Duration::from_millis(800)).await;
        if rt.generation.load(Ordering::SeqCst) != gen { return; }
        match run_twelvedata_ws_session(
            &rt.ws_http, &k, orig_sym, &td_sym, tf, &rt.generation, gen, &rt.notify,
            || rt.record_api_health(Some(DataSourceKind::TwelveData), true, true, format!("Twelve Data WS · {td_sym}"), None, None),
            |tick| emit_data_tick(app, hub, alerts, &tick),
        ).await {
            TdWsOutcome::Interrupted => return,
            TdWsOutcome::Disconnected(_) => { wait_or_wake(rt, gen, Duration::from_secs(4)).await; return; }
            TdWsOutcome::PlanUnsupported => td_guard::mark_ws_unsupported(&td_sym),
        }
    }
    let rem = td_guard::remaining_poll_wait(&td_sym, interval, tf);
    if !rem.is_zero() { wait_or_wake(rt, gen, rem).await; return; }
    wait_or_wake(rt, gen, Duration::from_millis(2_000)).await;
    if rt.generation.load(Ordering::SeqCst) != gen { return; }
    let post = td_guard::remaining_poll_wait(&td_sym, interval, tf);
    if !post.is_zero() { wait_or_wake(rt, gen, post).await; return; }
    let mut wait = Duration::from_millis(DataSourceKind::TwelveData.default_poll_ms());
    match fetch_quote(&rt.rest_http, &k, raw, tf).await {
        Ok((mut tick, credits)) => {
            tick.symbol = orig_sym.into();
            emit_data_tick(app, hub, alerts, &tick);
            rt.record_api_health(Some(DataSourceKind::TwelveData), true, false, format!("Twelve Data · {raw}"), credits, None);
            let next_rem = td_guard::remaining_poll_wait(&td_sym, interval, tf);
            if !next_rem.is_zero() { wait = next_rem; }
        }
        Err(e) => {
            wait = if e.code == "TWELVEDATA_RATE_LIMIT" { Duration::from_secs(60) } else { error_backoff_delay(&e.code, &e.message, wait) };
            rt.record_api_health(Some(DataSourceKind::TwelveData), false, false, e.message.clone(), None, Some(e.message));
        }
    }
    wait_or_wake(rt, gen, wait).await;
}

pub async fn run_twelvedata_ws_session<FConn, FTick>(
    ws_http: &Client, api_key: &str, orig_sym: &str, td_sym: &str, tf: &str,
    generation: &AtomicU64, gen: u64, notify: &Notify,
    on_connected: FConn, mut on_tick: FTick,
) -> TdWsOutcome
where
    FConn: FnOnce(),
    FTick: FnMut(DataTickPayload),
{
    let ws_key = generate_ws_client_key();
    let req = ws_http.get(TD_WS_UPGRADE_URL)
        .header("X-TD-APIKEY", api_key.trim()).header("Connection", "Upgrade").header("Upgrade", "websocket")
        .header("Sec-WebSocket-Version", "13").header("Sec-WebSocket-Key", &ws_key);
    let resp = tokio::select! {
        _ = notify.notified() => return TdWsOutcome::Interrupted,
        res = tokio::time::timeout(Duration::from_secs(15), req.send()) => match res {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => return TdWsOutcome::Disconnected(format!("WS connect error: {e}")),
            Err(_) => return TdWsOutcome::Disconnected("WS connect timed out".into()),
        },
    };
    if matches!(resp.status(), StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::PAYMENT_REQUIRED) { return TdWsOutcome::PlanUnsupported; }
    if resp.status() != StatusCode::SWITCHING_PROTOCOLS { return TdWsOutcome::Disconnected(format!("WS upgrade rejected ({})", resp.status())); }
    let actual_accept = resp.headers().get("sec-websocket-accept").and_then(|v| v.to_str().ok()).unwrap_or("");
    if actual_accept.trim() != compute_ws_accept_key(&ws_key) { return TdWsOutcome::Disconnected("WS accept key mismatch".into()); }
    let mut ws = match tokio::time::timeout(Duration::from_secs(10), resp.upgrade()).await {
        Ok(Ok(u)) => u,
        Ok(Err(e)) => return TdWsOutcome::Disconnected(format!("WS upgrade failed: {e}")),
        Err(_) => return TdWsOutcome::Disconnected("WS upgrade timed out".into()),
    };
    let sub_msg = serde_json::json!({ "action": "subscribe", "params": { "symbols": td_sym } }).to_string();
    if write_ws_frame(&mut ws, 0x1, sub_msg.as_bytes()).await.is_err() { return TdWsOutcome::Disconnected("WS subscribe send failed".into()); }

    let interval = map_twelvedata_interval(tf);
    let (tf_secs, pip) = (timeframe_seconds(tf).max(60), symbol_pip_size(orig_sym).max(1e-6));
    let mut current_bar = td_guard::lookup_series(td_sym, interval, None, 1, true).and_then(|(b, _)| b.into_iter().last());
    let (mut subscribed, mut on_conn, mut last_rx) = (false, Some(on_connected), tokio::time::Instant::now());
    let mut hb = tokio::time::interval_at(tokio::time::Instant::now() + Duration::from_secs(10), Duration::from_secs(10));
    hb.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let sub_deadline = tokio::time::sleep(Duration::from_secs(8));
    tokio::pin!(sub_deadline);

    while generation.load(Ordering::SeqCst) == gen {
        tokio::select! {
            _ = notify.notified() => { let _ = write_ws_frame(&mut ws, 0x8, &[]).await; return TdWsOutcome::Interrupted; }
            _ = &mut sub_deadline, if !subscribed => { let _ = write_ws_frame(&mut ws, 0x8, &[]).await; return TdWsOutcome::PlanUnsupported; }
            _ = hb.tick(), if subscribed => {
                if last_rx.elapsed() > Duration::from_secs(45) {
                    return TdWsOutcome::Disconnected("WS silent timeout".into());
                }
                if write_ws_frame(&mut ws, 0x1, br#"{"action":"heartbeat"}"#).await.is_err() {
                    return TdWsOutcome::Disconnected("WS heartbeat failed".into());
                }
            }
            frame = read_ws_frame(&mut ws) => {
                last_rx = tokio::time::Instant::now();
                match frame {
                Ok(WsFrame::Ping(p)) => { let _ = write_ws_frame(&mut ws, 0xA, &p).await; }
                Ok(WsFrame::Close) => return if subscribed { TdWsOutcome::Disconnected("WS closed".into()) } else { TdWsOutcome::PlanUnsupported },
                Ok(WsFrame::Text(txt)) => match parse_td_ws_message(&txt, td_sym) {
                    TdWsEvent::SubscribeOk => { subscribed = true; if let Some(cb) = on_conn.take() { cb(); } }
                    TdWsEvent::SubscribeFailed(_) => { let _ = write_ws_frame(&mut ws, 0x8, &[]).await; return TdWsOutcome::PlanUnsupported; }
                    TdWsEvent::Price { price, bid, ask, ts_ms } => {
                        if !subscribed { subscribed = true; if let Some(cb) = on_conn.take() { cb(); } }
                        if current_bar.is_none() {
                            current_bar = td_guard::lookup_series(td_sym, interval, None, 1, true).and_then(|(b, _)| b.into_iter().last());
                        }
                        let bucket = ((ts_ms / 1_000) as i64 / tf_secs) * tf_secs;
                        let bar = match current_bar {
                            Some(mut b) if b.time == bucket => {
                                b.close = price;
                                if price > b.high { b.high = price; }
                                if price < b.low { b.low = price; }
                                b.volume = b.volume.saturating_add(1);
                                b
                            }
                            _ => Bar { time: bucket, open: price, high: price, low: price, close: price, volume: 1 },
                        };
                        current_bar = Some(bar.clone());
                        td_guard::store_series(td_sym, interval, tf, None, 1, std::slice::from_ref(&bar), None);
                        let spread_pips = ((ask - bid).max(0.0) / pip * 10.0).round() / 10.0;
                        on_tick(DataTickPayload { symbol: orig_sym.into(), bid, ask, spread_pips, timestamp_ms: ts_ms, bar });
                    }
                    TdWsEvent::Heartbeat | TdWsEvent::Other => {}
                },
                Ok(WsFrame::Other) => {}
                Err(e) => return TdWsOutcome::Disconnected(format!("WS read error: {e}")),
                }
            }
        }
    }
    let _ = write_ws_frame(&mut ws, 0x8, &[]).await;
    TdWsOutcome::Interrupted
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_subscribe_status_ok_and_plan_failure() {
        let ok = r#"{"event":"subscribe-status","status":"ok","success":[{"symbol":"EUR/USD","type":"Currency"}],"fails":[]}"#;
        assert_eq!(parse_td_ws_message(ok, "EUR/USD"), TdWsEvent::SubscribeOk);
        let fail = r#"{"event":"subscribe-status","status":"ok","success":[],"fails":[{"symbol":"XAU/USD"}]}"#;
        assert!(matches!(parse_td_ws_message(fail, "XAU/USD"), TdWsEvent::SubscribeFailed(_)));
    }

    #[test]
    fn parses_live_price_ticks_and_ignores_other_symbols() {
        let tick = r#"{"event":"price","symbol":"EUR/USD","timestamp":1718025600,"price":1.0842,"bid":1.0841,"ask":1.0843}"#;
        assert_eq!(
            parse_td_ws_message(tick, "EUR/USD"),
            TdWsEvent::Price { price: 1.0842, bid: 1.0841, ask: 1.0843, ts_ms: 1_718_025_600_000 }
        );
        assert_eq!(parse_td_ws_message(tick, "XAU/USD"), TdWsEvent::Other);
    }
}

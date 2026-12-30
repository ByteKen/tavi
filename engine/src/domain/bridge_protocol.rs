use std::collections::HashMap;
use serde::{Deserialize, Serialize};
use crate::domain::market::{AccountSnapshot, Bar, BrokerSymbolInfo, PendingOrder, Position};
use crate::domain::workspace::TradeHistoryRecord;

pub const BRIDGE_PROTOCOL_VERSION: &str = "tavi.bridge.v1";
pub const BUNDLED_EA_VERSION: &str = "1.51";
pub const DEFAULT_PIPE_NAME: &str = r"\\.\pipe\tavi-mt5-bridge";
pub const DEFAULT_TCP_ADDR: &str = "127.0.0.1:7410";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EconomicCalendarEvent {
    pub title: String,
    pub country: String,
    pub date: String,
    pub impact: String,
    #[serde(default)]
    pub actual: String,
    #[serde(default)]
    pub forecast: String,
    #[serde(default)]
    pub previous: String,
}

/// Newline-delimited JSON messages sent from MQL5 `TaviBridge.mq5` to Rust.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EaInboundMsg {
    Hello {
        protocol: String,
        ea_version: String,
        transport: String,
        login: String,
        server: String,
        #[serde(default)]
        auth_token: Option<String>,
    },
    Tick { symbol: String, bid: f64, ask: f64, spread_pips: f64, ts_ms: u64, bar: Bar },
    AccountState { account: AccountSnapshot },
    PositionsSnapshot { positions: Vec<Position> },
    OrdersSnapshot { orders: Vec<PendingOrder> },
    DealsSnapshot { deals: Vec<TradeHistoryRecord> },
    SymbolsSnapshot {
        server: String,
        total: u32,
        #[serde(default)]
        aliases: HashMap<String, String>,
        symbols: Vec<BrokerSymbolInfo>,
    },
    SymbolsRes { req_id: String, total: u32, symbols: Vec<BrokerSymbolInfo> },
    HistoryRes { req_id: String, symbol: String, timeframe: String, bars: Vec<Bar> },
    CalendarRes { req_id: String, week: String, events: Vec<EconomicCalendarEvent> },
    OrderAck { req_id: String, ticket: String, price: f64, lots: f64 },
    OrderErr { req_id: String, retcode: i32, message: String },
    TradeRuleFired {
        ticket: String,
        symbol: String,
        rule: String,
        price: f64,
        #[serde(default)]
        closed_lots: f64,
        #[serde(default)]
        new_sl: f64,
    },
    Pong { seq: u64, ea_ts_ms: u64 },
    Heartbeat { ts_ms: u64 },
}

/// Newline-delimited JSON messages sent from Rust to MQL5 `TaviBridge.mq5`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EaOutboundMsg {
    Welcome {
        protocol: String,
        server_version: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        auth_token: Option<String>,
    },
    Subscribe { symbols: Vec<String>, timeframe: String },
    HistoryReq {
        req_id: String,
        symbol: String,
        timeframe: String,
        count: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        before_time: Option<i64>,
    },
    OrderSend {
        req_id: String, symbol: String, side: String, order_type: String,
        lots: f64, price: f64, sl: f64, tp: f64, comment: String,
    },
    PositionModify { req_id: String, ticket: String, sl: f64, tp: f64 },
    PositionClose { req_id: String, ticket: String, lots: f64 },
    OrderModify { req_id: String, ticket: String, price: f64, sl: f64, tp: f64 },
    OrderCancel { req_id: String, ticket: String },
    SetTradeRules {
        req_id: String,
        ticket: String,
        auto_be_trigger: f64,
        auto_be_offset_pts: f64,
        tp1_price: f64,
        tp1_close_pct: f64,
        tp1_move_be: bool,
        tp2_price: f64,
        tp2_close_pct: f64,
    },
    ClearTradeRules { req_id: String, ticket: String },
    DealsReq { days: u32 },
    SymbolsReq,
    SymbolsSearch { req_id: String, query: String, limit: u32 },
    CalendarReq { req_id: String, week: String, from_time: i64, to_time: i64 },
    Ping { seq: u64 },
}

pub fn encode_frame(msg: &EaOutboundMsg) -> Result<String, serde_json::Error> {
    let mut line = serde_json::to_string(msg)?;
    line.push('\n');
    Ok(line)
}

pub fn decode_inbound_frame(line: &str) -> Result<EaInboundMsg, serde_json::Error> {
    serde_json::from_str::<EaInboundMsg>(line.trim())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_bridge_frames() {
        let raw = r#"{"type":"hello","protocol":"tavi.bridge.v1","ea_version":"1.51","transport":"NAMED_PIPE","login":"51284902","server":"ICMarketsSC-Demo","auth_token":"abc123"}"#;
        match decode_inbound_frame(raw).expect("valid hello") {
            EaInboundMsg::Hello { login, transport, auth_token, .. } => {
                assert_eq!(login, "51284902");
                assert_eq!(transport, "NAMED_PIPE");
                assert_eq!(auth_token.as_deref(), Some("abc123"));
            }
            _ => panic!("expected Hello"),
        }
        let welcome = encode_frame(&EaOutboundMsg::Welcome {
            protocol: BRIDGE_PROTOCOL_VERSION.into(), server_version: "1.0.0".into(), auth_token: Some("abc123".into()),
        }).expect("encode welcome");
        assert!(welcome.contains(r#""auth_token":"abc123""#));

        let ping = encode_frame(&EaOutboundMsg::Ping { seq: 42 }).expect("encode ping");
        assert!(ping.ends_with('\n') && ping.contains(r#""seq":42"#));

        let hist_latest = encode_frame(&EaOutboundMsg::HistoryReq {
            req_id: "h1".into(), symbol: "GOLD".into(), timeframe: "5m".into(), count: 1500, before_time: None,
        }).expect("encode latest history_req");
        assert!(!hist_latest.contains("before_time"));
        let hist_page = encode_frame(&EaOutboundMsg::HistoryReq {
            req_id: "h2".into(), symbol: "GOLD".into(), timeframe: "5m".into(), count: 1500, before_time: Some(1_764_800_000),
        }).expect("encode paged history_req");
        assert!(hist_page.contains(r#""before_time":1764800000"#));

        let mod_ord = encode_frame(&EaOutboundMsg::OrderModify {
            req_id: "mo-1".into(), ticket: "501".into(), price: 3605.5, sl: 3595.0, tp: 3630.0,
        }).expect("encode order_modify");
        assert!(mod_ord.contains(r#""type":"order_modify""#) && mod_ord.contains(r#""price":3605.5"#));

        let rules_frame = encode_frame(&EaOutboundMsg::SetTradeRules {
            req_id: "rul-1".into(), ticket: "9001".into(),
            auto_be_trigger: 3610.0, auto_be_offset_pts: 5.0,
            tp1_price: 3620.0, tp1_close_pct: 50.0, tp1_move_be: true,
            tp2_price: 3640.0, tp2_close_pct: 25.0,
        }).expect("encode set_trade_rules");
        assert!(rules_frame.contains(r#""type":"set_trade_rules""#) && rules_frame.contains(r#""tp1_move_be":true"#));

        let fired_raw = r#"{"type":"trade_rule_fired","ticket":"9001","symbol":"GOLD","rule":"tp1","price":3620.1,"closed_lots":0.15,"new_sl":3600.05}"#;
        match decode_inbound_frame(fired_raw).expect("valid trade_rule_fired") {
            EaInboundMsg::TradeRuleFired { ticket, rule, closed_lots, new_sl, .. } => {
                assert_eq!(ticket, "9001");
                assert_eq!(rule, "tp1");
                assert_eq!(closed_lots, 0.15);
                assert_eq!(new_sl, 3600.05);
            }
            _ => panic!("expected TradeRuleFired"),
        }

        let orders_raw = r#"{"type":"orders_snapshot","orders":[{"id":"501","symbol":"XAUUSD","side":"LONG","orderType":"LIMIT","lots":0.10,"price":3610.5,"sl":3600.0,"tp":3640.0,"createdAtUtc":"2026-12-04T09:30:00Z"}]}"#;
        assert!(matches!(decode_inbound_frame(orders_raw).expect("orders"), EaInboundMsg::OrdersSnapshot { orders } if orders.len() == 1));
        let deals_raw = r#"{"type":"deals_snapshot","deals":[{"id":"mt5-deal-88","symbol":"XAUUSD","side":"LONG","lots":0.10,"entry":3620.0,"exit":3635.0,"realizedPnl":150.0,"rMultiple":1.5,"openedAtUtc":"2026-12-04T09:15:00Z","closedAtUtc":"2026-12-04T09:45:00Z","note":"TP hit"}]}"#;
        assert!(matches!(decode_inbound_frame(deals_raw).expect("deals"), EaInboundMsg::DealsSnapshot { deals } if deals[0].realized_pnl == 150.0 && deals[0].opened_at_utc.as_deref() == Some("2026-12-04T09:15:00Z")));
        let syms_raw = r#"{"type":"symbols_snapshot","server":"XMGlobal-MT5 5","total":1240,"aliases":{"XAUUSD":"GOLD"},"symbols":[{"name":"GOLD","description":"Gold vs US Dollar","path":"Metals\\GOLD","digits":2,"point":0.01,"tickSize":0.01,"tickValue":1.0,"contractSize":100,"volMin":0.01,"volMax":50,"volStep":0.01,"selected":true}]}"#;
        match decode_inbound_frame(syms_raw).expect("valid symbols_snapshot") {
            EaInboundMsg::SymbolsSnapshot { server, total, aliases, symbols } => {
                assert_eq!(server, "XMGlobal-MT5 5");
                assert_eq!(total, 1240);
                assert_eq!(aliases.get("XAUUSD").map(String::as_str), Some("GOLD"));
                assert_eq!(symbols[0].name, "GOLD");
            }
            _ => panic!("expected SymbolsSnapshot"),
        }
    }
}

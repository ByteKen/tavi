use std::time::Duration;
use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};
use crate::adapters::mt5::bridge::OrderReply;
use crate::domain::bridge_protocol::EaOutboundMsg;
use crate::domain::market::{ApiError, OrderIntent, OrderSide, PendingOrder, Position};
use crate::domain::workspace::TradeHistoryRecord;
use crate::handlers::terminal_handler::AppState;
use crate::use_cases::risk::{validate_order_against_guards, validate_ticket_id};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedBlotterDto {
    pub orders: Vec<PendingOrder>,
    pub deals: Vec<TradeHistoryRecord>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeRulesInput {
    pub ticket: String,
    #[serde(default)]
    pub auto_be_trigger: f64,
    #[serde(default)]
    pub auto_be_offset_pts: f64,
    #[serde(default)]
    pub tp1_price: f64,
    #[serde(default)]
    pub tp1_close_pct: f64,
    #[serde(default)]
    pub tp1_move_be: bool,
    #[serde(default)]
    pub tp2_price: f64,
    #[serde(default)]
    pub tp2_close_pct: f64,
}

pub fn validate_trade_rules_input(input: &TradeRulesInput) -> Result<String, ApiError> {
    let ticket = validate_ticket_id(&input.ticket)?;
    let nums = [
        input.auto_be_trigger, input.auto_be_offset_pts,
        input.tp1_price, input.tp1_close_pct, input.tp2_price, input.tp2_close_pct,
    ];
    if nums.iter().any(|v| !v.is_finite()) {
        return Err(ApiError::new("INVALID_RULE_PARAMS", "Trade rule values must be finite numbers."));
    }
    if input.auto_be_trigger < 0.0 || input.tp1_price < 0.0 || input.tp2_price < 0.0 {
        return Err(ApiError::new("INVALID_RULE_PARAMS", "Rule trigger prices cannot be negative."));
    }
    if input.auto_be_offset_pts.abs() > 5_000.0 {
        return Err(ApiError::new("INVALID_RULE_PARAMS", "Auto-BE offset points must stay within ±5000 pts."));
    }
    if !(0.0..=95.0).contains(&input.tp1_close_pct) || !(0.0..=95.0).contains(&input.tp2_close_pct) {
        return Err(ApiError::new("INVALID_RULE_PARAMS", "Partial TP close percentages must be between 0% and 95%."));
    }
    let has_be = input.auto_be_trigger > 0.0;
    let has_tp1 = input.tp1_price > 0.0 && input.tp1_close_pct > 0.0;
    let has_tp2 = input.tp2_price > 0.0 && input.tp2_close_pct > 0.0;
    if !has_be && !has_tp1 && !has_tp2 {
        return Err(ApiError::new("EMPTY_TRADE_RULES", "Enable at least one rule (Auto-BE, TP1, or TP2)."));
    }
    Ok(ticket)
}

fn require_trading_window(window: &WebviewWindow) -> Result<(), ApiError> {
    let lbl = window.label();
    if lbl == "main" || lbl.starts_with("chart-popout-") { Ok(()) }
    else { Err(ApiError::new("FORBIDDEN_WINDOW", "Broker execution is only permitted from Tavi terminal windows.")) }
}

#[tauri::command]
pub async fn submit_broker_order(
    window: WebviewWindow,
    state: State<'_, AppState>,
    intent: OrderIntent,
    spread_pips: f64,
    daily_dd_used_pct: f64,
) -> Result<Position, ApiError> {
    require_trading_window(&window)?;
    let order_type = intent.order_type.trim().to_ascii_uppercase();
    if !matches!(order_type.as_str(), "MARKET" | "LIMIT" | "STOP") {
        return Err(ApiError::new("INVALID_ORDER_TYPE", "Order type must be MARKET, LIMIT, or STOP."));
    }
    let eff_spread = if spread_pips.is_finite() {
        state.agent_hub.latest_spread_pips(&intent.symbol).map(|live| spread_pips.max(live)).unwrap_or(spread_pips)
    } else {
        spread_pips
    };
    let eff_dd = if daily_dd_used_pct.is_finite() {
        state.agent_hub.floating_drawdown_pct().map(|live| daily_dd_used_pct.max(live)).unwrap_or(daily_dd_used_pct)
    } else {
        daily_dd_used_pct
    };
    let guards = state.risk_guards.lock().map(|g| g.clone()).unwrap_or_default();
    validate_order_against_guards(&intent, eff_spread, eff_dd, &guards)?;

    let req_id = state.bridge.next_req_id("ord");
    let side_str = if intent.side == OrderSide::Long { "LONG" } else { "SHORT" };
    let msg = EaOutboundMsg::OrderSend {
        req_id: req_id.clone(), symbol: intent.symbol.clone(), side: side_str.into(),
        order_type, lots: intent.lots, price: intent.entry, sl: intent.stop_loss,
        tp: intent.take_profit, comment: "Tavi".into(),
    };

    match state.bridge.send_order_and_wait(req_id, msg, Duration::from_secs(5)).await? {
        OrderReply::Ack { ticket, price, lots } => Ok(Position {
            id: ticket, symbol: intent.symbol, side: intent.side, lots,
            entry: if price > 0.0 { price } else { intent.entry },
            stop_loss: intent.stop_loss, take_profit: intent.take_profit, profit: 0.0,
            opened_at_utc: None,
        }),
        OrderReply::Err { retcode, message } => Err(ApiError::new(format!("MT5_RET_{retcode}"), message)),
    }
}

#[tauri::command]
pub async fn modify_broker_position(window: WebviewWindow, state: State<'_, AppState>, ticket: String, sl: f64, tp: f64) -> Result<(), ApiError> {
    require_trading_window(&window)?;
    let ticket = validate_ticket_id(&ticket)?;
    if !sl.is_finite() || !tp.is_finite() || sl < 0.0 || tp < 0.0 {
        return Err(ApiError::new("INVALID_ORDER_PARAMS", "SL and TP must be finite non-negative prices."));
    }
    let req_id = state.bridge.next_req_id("mod");
    let msg = EaOutboundMsg::PositionModify { req_id: req_id.clone(), ticket, sl, tp };
    match state.bridge.send_order_and_wait(req_id, msg, Duration::from_secs(5)).await? {
        OrderReply::Ack { .. } => Ok(()),
        OrderReply::Err { retcode, message } => Err(ApiError::new(format!("MT5_RET_{retcode}"), message)),
    }
}

#[tauri::command]
pub async fn close_broker_position(window: WebviewWindow, state: State<'_, AppState>, ticket: String, lots: f64) -> Result<(), ApiError> {
    require_trading_window(&window)?;
    let ticket = validate_ticket_id(&ticket)?;
    if !lots.is_finite() || lots < 0.0 {
        return Err(ApiError::new("INVALID_ORDER_PARAMS", "Close volume must be a finite non-negative number."));
    }
    let req_id = state.bridge.next_req_id("cls");
    let msg = EaOutboundMsg::PositionClose { req_id: req_id.clone(), ticket, lots };
    match state.bridge.send_order_and_wait(req_id, msg, Duration::from_secs(5)).await? {
        OrderReply::Ack { .. } => Ok(()),
        OrderReply::Err { retcode, message } => Err(ApiError::new(format!("MT5_RET_{retcode}"), message)),
    }
}

#[tauri::command]
pub async fn modify_broker_order(
    window: WebviewWindow, state: State<'_, AppState>, ticket: String, price: f64, sl: f64, tp: f64,
) -> Result<(), ApiError> {
    require_trading_window(&window)?;
    let ticket = validate_ticket_id(&ticket)?;
    if !price.is_finite() || price <= 0.0 || !sl.is_finite() || !tp.is_finite() || sl < 0.0 || tp < 0.0 {
        return Err(ApiError::new("INVALID_ORDER_PARAMS", "Trigger price must be positive and SL/TP must be finite non-negative numbers."));
    }
    let req_id = state.bridge.next_req_id("omo");
    let msg = EaOutboundMsg::OrderModify { req_id: req_id.clone(), ticket, price, sl, tp };
    match state.bridge.send_order_and_wait(req_id, msg, Duration::from_secs(5)).await? {
        OrderReply::Ack { .. } => Ok(()),
        OrderReply::Err { retcode, message } => Err(ApiError::new(format!("MT5_RET_{retcode}"), message)),
    }
}

#[tauri::command]
pub async fn cancel_broker_order(window: WebviewWindow, state: State<'_, AppState>, ticket: String) -> Result<(), ApiError> {
    require_trading_window(&window)?;
    let ticket = validate_ticket_id(&ticket)?;
    let req_id = state.bridge.next_req_id("cxl");
    let msg = EaOutboundMsg::OrderCancel { req_id: req_id.clone(), ticket };
    match state.bridge.send_order_and_wait(req_id, msg, Duration::from_secs(5)).await? {
        OrderReply::Ack { .. } => Ok(()),
        OrderReply::Err { retcode, message } => Err(ApiError::new(format!("MT5_RET_{retcode}"), message)),
    }
}

/// Strictly manual UI command (never exposed to MCP/AI tools): arms per-ticket rules on TaviBridge EA v1.50+.
#[tauri::command]
pub async fn set_broker_trade_rules(window: WebviewWindow, state: State<'_, AppState>, input: TradeRulesInput) -> Result<(), ApiError> {
    require_trading_window(&window)?;
    let ticket = validate_trade_rules_input(&input)?;
    let req_id = state.bridge.next_req_id("rul");
    let msg = EaOutboundMsg::SetTradeRules {
        req_id: req_id.clone(),
        ticket,
        auto_be_trigger: input.auto_be_trigger,
        auto_be_offset_pts: input.auto_be_offset_pts,
        tp1_price: input.tp1_price,
        tp1_close_pct: input.tp1_close_pct,
        tp1_move_be: input.tp1_move_be,
        tp2_price: input.tp2_price,
        tp2_close_pct: input.tp2_close_pct,
    };
    match state.bridge.send_order_and_wait(req_id, msg, Duration::from_secs(5)).await? {
        OrderReply::Ack { .. } => Ok(()),
        OrderReply::Err { retcode, message } => Err(ApiError::new(format!("MT5_RET_{retcode}"), message)),
    }
}

/// Strictly manual UI command (never exposed to MCP/AI tools): disarms rules for a ticket on TaviBridge EA.
#[tauri::command]
pub async fn clear_broker_trade_rules(window: WebviewWindow, state: State<'_, AppState>, ticket: String) -> Result<(), ApiError> {
    require_trading_window(&window)?;
    let ticket = validate_ticket_id(&ticket)?;
    let req_id = state.bridge.next_req_id("clr");
    let msg = EaOutboundMsg::ClearTradeRules { req_id: req_id.clone(), ticket };
    match state.bridge.send_order_and_wait(req_id, msg, Duration::from_secs(5)).await? {
        OrderReply::Ack { .. } => Ok(()),
        OrderReply::Err { retcode, message } => Err(ApiError::new(format!("MT5_RET_{retcode}"), message)),
    }
}

#[tauri::command]
pub fn sync_mt5_deals(state: State<'_, AppState>, days: Option<u32>) -> Result<CachedBlotterDto, ApiError> {
    let clamped = days.unwrap_or(90).clamp(1, 1825);
    let _ = state.bridge.send_raw(&EaOutboundMsg::DealsReq { days: clamped });
    Ok(CachedBlotterDto { orders: state.bridge.cached_orders(), deals: state.bridge.cached_deals() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::adapters::mcp::tools::tool_definitions;

    #[test]
    fn validates_trade_rules_and_keeps_mcp_strictly_isolated() {
        let valid = TradeRulesInput {
            ticket: "44821".into(), auto_be_trigger: 3610.0, auto_be_offset_pts: 2.0,
            tp1_price: 3620.0, tp1_close_pct: 50.0, tp1_move_be: true, tp2_price: 0.0, tp2_close_pct: 0.0,
        };
        assert_eq!(validate_trade_rules_input(&valid).expect("valid"), "44821");

        let empty = TradeRulesInput { ticket: "44821".into(), auto_be_trigger: 0.0, auto_be_offset_pts: 0.0, tp1_price: 0.0, tp1_close_pct: 0.0, tp1_move_be: false, tp2_price: 0.0, tp2_close_pct: 0.0 };
        assert_eq!(validate_trade_rules_input(&empty).unwrap_err().code, "EMPTY_TRADE_RULES");

        let bad_pct = TradeRulesInput { tp1_close_pct: 99.0, ..valid };
        assert_eq!(validate_trade_rules_input(&bad_pct).unwrap_err().code, "INVALID_RULE_PARAMS");

        // Human-in-the-loop safety: MCP tool registry MUST NEVER expose execution or trade-rule commands
        let tools = tool_definitions();
        let names: Vec<&str> = tools.as_array().expect("tool array").iter().filter_map(|t| t["name"].as_str()).collect();
        for forbidden in ["set_broker_trade_rules", "clear_broker_trade_rules", "set_trade_rules", "submit_broker_order", "close_broker_position", "modify_broker_position", "modify_broker_order"] {
            assert!(!names.contains(&forbidden), "MCP must never expose {forbidden}");
        }
    }
}

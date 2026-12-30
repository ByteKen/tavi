use std::time::Duration;
use serde_json::{json, Value};
use crate::adapters::agent::hub_context::now_utc_secs;
use crate::adapters::mcp::server::McpDeps;
use crate::domain::trade_analytics::TradeAnalyticsQuery;
use crate::use_cases::market_context::structure_indicators::normalize_timeframe;
use crate::use_cases::analytics::trade_history_analytics::compute_trade_history_analytics;

const VALIDATE_TIMEOUT: Duration = Duration::from_secs(25);

pub fn wave_a_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "get_trade_history_analytics",
            "description": "Read-only: audits the trader's persisted MT5 deal ledger and Trade Journal from local SQLite. Returns win rate, profit factor, expectancy, avg R, streaks, max drawdown, breakdowns by symbol/side/session/weekday, post-win vs post-loss behavioral tilt metrics, journal setup tag stats, and compact recent trades/journal lessons.",
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false },
            "inputSchema": {
                "type": "object",
                "properties": {
                    "symbol": { "type": "string", "description": "Optional symbol filter (e.g. 'GOLD', 'EURUSD'). Omit for all symbols." },
                    "side": { "type": "string", "enum": ["LONG", "SHORT"], "description": "Optional direction filter." },
                    "days": { "type": "integer", "description": "Lookback window in days (1-365, default 90)." },
                    "recent_limit": { "type": "integer", "description": "Number of most recent closed trades to return (0-25, default 10)." },
                    "journal_limit": { "type": "integer", "description": "Number of recent Trade Journal entries to include (0-15, default 8)." }
                }
            }
        }),
        json!({
            "name": "validate_pine_script",
            "description": "Read-only: compiles, validates, and deep-backtests a Pine Script v5 indicator or strategy inside Tavi's local Pine runtime using synced SQLite warehouse bars (up to 200k) and active Backtest Settings (Lots, Risk%, or Units). Returns exact line errors, warnings, Strategy Tester metrics, optional chronological In-Sample / Out-of-Sample split (`oos_pct`), and optional Rust Monte Carlo prop-firm stress test (`run_stress_test`). Always call this before presenting Pine Script code to the user.",
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false },
            "inputSchema": {
                "type": "object",
                "required": ["code"],
                "properties": {
                    "code": { "type": "string", "description": "Full Pine Script v5 source code to compile and validate." },
                    "symbol": { "type": "string", "description": "Optional symbol code (defaults to active chart symbol)." },
                    "timeframe": { "type": "string", "description": "Optional timeframe (defaults to active chart timeframe)." },
                    "run_backtest": { "type": "boolean", "description": "When true and script declares `strategy(...)`, run Tavi's Strategy Tester and return metrics (default true)." },
                    "max_bars": { "type": "integer", "minimum": 200, "maximum": 200000, "description": "Optional max historical bars from SQLite warehouse / live feed (defaults to active Backtest toolbar cap or up to 20,000 synced bars)." },
                    "sizing_mode": { "type": "string", "enum": ["lots", "risk", "units"], "description": "Optional position-sizing mode override (defaults to user's active Backtest Settings)." },
                    "risk_pct": { "type": "number", "minimum": 0.05, "maximum": 20, "description": "Optional % equity risk per trade when sizing_mode is 'risk' (defaults to Backtest Settings)." },
                    "spread_pips": { "type": "number", "minimum": 0, "maximum": 50, "description": "Optional spread friction in pips (defaults to Backtest Settings)." },
                    "oos_pct": { "type": "integer", "minimum": 10, "maximum": 50, "description": "Optional chronological Never-Seen Out-of-Sample holdout % (e.g. 20) to return both In-Sample and OOS metrics." },
                    "run_stress_test": { "type": "boolean", "description": "When true on a strategy with >= 5 trades, run Tavi's Rust Monte Carlo stress test against the selected prop-firm rule (default false)." }
                }
            }
        }),
    ]
}

pub async fn handle_wave_a_tool_call(deps: &McpDeps, name: &str, args: &Value) -> Option<Value> {
    match name {
        "get_trade_history_analytics" => Some(run_trade_analytics_tool(deps, args)),
        "validate_pine_script" => Some(run_validate_pine_tool(deps, args).await),
        _ => None,
    }
}

fn run_trade_analytics_tool(deps: &McpDeps, args: &Value) -> Value {
    let snap = match deps.repo.load_snapshot() {
        Ok(s) => s,
        Err(e) => return json!({ "isError": true, "content": [{ "type": "text", "text": e.message }] }),
    };
    let symbol = args.get("symbol").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let side = args.get("side").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let days = args.get("days").and_then(Value::as_u64).unwrap_or(90).clamp(1, 365) as u32;
    let recent_limit = args.get("recent_limit").or_else(|| args.get("recentLimit")).and_then(Value::as_u64).unwrap_or(10).min(25) as usize;
    let journal_limit = args.get("journal_limit").or_else(|| args.get("journalLimit")).and_then(Value::as_u64).unwrap_or(8).min(15) as usize;

    let report = compute_trade_history_analytics(
        &snap.history,
        &snap.journal,
        &TradeAnalyticsQuery {
            symbol,
            side,
            days,
            recent_limit,
            journal_limit,
            now_utc_sec: now_utc_secs(),
        },
    );
    json!({ "content": [{ "type": "text", "text": serde_json::to_string(&report).unwrap_or_default() }] })
}

async fn run_validate_pine_tool(deps: &McpDeps, args: &Value) -> Value {
    let code = args.get("code").and_then(Value::as_str).unwrap_or("").to_string();
    if code.trim().is_empty() {
        return json!({ "isError": true, "content": [{ "type": "text", "text": "Missing required `code` string." }] });
    }
    let (active_sym, active_tf) = deps.hub.active_stream();
    let sym = args.get("symbol").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&active_sym).to_string();
    let tf = normalize_timeframe(args.get("timeframe").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&active_tf)).to_string();
    let run_backtest = args.get("run_backtest").or_else(|| args.get("runBacktest")).and_then(Value::as_bool).unwrap_or(true);
    let max_bars = args.get("max_bars").or_else(|| args.get("maxBars")).and_then(Value::as_u64).map(|n| n.clamp(200, 200_000));
    let sizing_mode = args.get("sizing_mode").or_else(|| args.get("sizingMode")).and_then(Value::as_str)
        .filter(|m| matches!(*m, "lots" | "risk" | "units")).map(str::to_string);
    let risk_pct = args.get("risk_pct").or_else(|| args.get("riskPct")).and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v >= 0.05 && *v <= 20.0);
    let spread_pips = args.get("spread_pips").or_else(|| args.get("spreadPips")).and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v >= 0.0 && *v <= 50.0);
    let oos_pct = args.get("oos_pct").or_else(|| args.get("oosPct")).and_then(Value::as_u64).map(|n| n.clamp(10, 50));
    let run_stress_test = args.get("run_stress_test").or_else(|| args.get("runStressTest")).and_then(Value::as_bool).unwrap_or(false);

    let payload = json!({
        "code": code,
        "symbol": sym,
        "timeframe": tf,
        "runBacktest": run_backtest,
        "maxBars": max_bars,
        "sizingMode": sizing_mode,
        "riskPct": risk_pct,
        "spreadPips": spread_pips,
        "oosPct": oos_pct,
        "runStressTest": run_stress_test,
    });
    let res = deps.hub.request_script_validation(payload, VALIDATE_TIMEOUT).await;
    json!({ "content": [{ "type": "text", "text": serde_json::to_string(&res).unwrap_or_default() }] })
}

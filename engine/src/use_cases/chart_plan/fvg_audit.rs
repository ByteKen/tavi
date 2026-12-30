use std::collections::HashMap;
use crate::domain::ai_chart_plan::{AiChartPlan, AiPriceZone};
use crate::domain::market::Bar;
use crate::use_cases::market_context::structure_indicators::{compute_atr14_series, normalize_timeframe};

#[derive(Debug, Clone, Copy)]
struct RealGapHit {
    side: &'static str,
    low: f64,
    high: f64,
    status: &'static str,
}

fn has_word(upper: &str, word: &str) -> bool {
    upper.split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w == word)
}

/// Identifies zones intended as Fair Value Gaps, including when a smaller LLM accidentally
/// passes `kind: "demand"`/`"supply"` with a pure-FVG label (while leaving OB+FVG confluences untouched).
pub(crate) fn is_fvg_zone(zone: &AiPriceZone) -> bool {
    if zone.kind == "fvg" { return true; }
    let u = zone.label.to_ascii_uppercase();
    let names_fvg = has_word(&u, "FVG") || has_word(&u, "IFVG") || has_word(&u, "BISI")
        || has_word(&u, "SIBI") || u.contains("FAIR VALUE GAP");
    if !names_fvg { return false; }
    let names_non_fvg = has_word(&u, "OB") || u.contains("ORDER BLOCK")
        || has_word(&u, "BREAKER") || has_word(&u, "SUPPLY")
        || has_word(&u, "DEMAND") || has_word(&u, "POI");
    !names_non_fvg
}

pub(crate) fn fvg_side_hint(zone: &AiPriceZone) -> Option<&'static str> {
    let u = zone.label.to_ascii_uppercase();
    if has_word(&u, "IFVG") || u.contains("INVERT") { return None; }
    let bull = u.contains("BULL") || has_word(&u, "BISI");
    let bear = u.contains("BEAR") || has_word(&u, "SIBI");
    if bull && !bear { return Some("BULLISH"); }
    if bear && !bull { return Some("BEARISH"); }
    match zone.kind.as_str() {
        "demand" => Some("BULLISH"),
        "supply" => Some("BEARISH"),
        _ => None,
    }
}

fn bar_gap_at(bars: &[Bar], i: usize) -> Option<(&'static str, f64, f64)> {
    if i == 0 || i + 1 >= bars.len() { return None; }
    if bars[i + 1].low > bars[i - 1].high {
        return Some(("BULLISH", bars[i - 1].high, bars[i + 1].low));
    }
    if bars[i - 1].low > bars[i + 1].high {
        return Some(("BEARISH", bars[i + 1].high, bars[i - 1].low));
    }
    None
}

pub(crate) fn fvg_matches_at(
    bars: &[Bar], i: usize, low: f64, high: f64, tol: f64, side_hint: Option<&str>, allow_subslice: bool,
) -> bool {
    let Some((side, g_lo, g_hi)) = bar_gap_at(bars, i) else { return false };
    if side_hint.is_some_and(|want| want != side) { return false; }
    let exact = (g_lo - low).abs() <= tol && (g_hi - high).abs() <= tol;
    if exact { return true; }
    if !allow_subslice { return false; }
    let tight = tol * 0.5;
    low >= g_lo - tight && high <= g_hi + tight && (high - low) > 0.0
}

pub(crate) fn find_fvg_origin_time(bars: &[Bar], zone: &AiPriceZone, tol: f64) -> Option<i64> {
    if bars.len() < 3 { return None; }
    let side = fvg_side_hint(zone);
    let passes: &[(Option<&str>, bool)] = if side.is_some() {
        &[(side, false), (side, true), (None, false), (None, true)]
    } else {
        &[(None, false), (None, true)]
    };
    for &(want_side, subslice) in passes {
        for i in (1..(bars.len() - 1)).rev() {
            if fvg_matches_at(bars, i, zone.low, zone.high, tol, want_side, subslice) {
                return Some(bars[i].time);
            }
        }
    }
    None
}

fn classify_gap_status(bars: &[Bar], i: usize, side: &'static str, low: f64, high: f64) -> &'static str {
    let gap = (high - low).max(1e-9);
    let mut deepest = if side == "BULLISH" { high } else { low };
    for b in &bars[(i + 2)..] {
        if side == "BULLISH" {
            if b.close < low { return "INVERTED"; }
            deepest = deepest.min(b.low);
        } else {
            if b.close > high { return "INVERTED"; }
            deepest = deepest.max(b.high);
        }
    }
    let filled = if side == "BULLISH" { (high - deepest) / gap } else { (deepest - low) / gap };
    if filled >= 0.95 { "FILLED" } else if filled > 0.01 { "PARTIAL" } else { "UNMITIGATED" }
}

/// Checks pure objective 3-candle OHLC geometry (ZERO ATR threshold) so frontier models
/// can freely plot micro-FVGs, remaining-gap sub-zones, or HTF FVGs without obstruction.
fn find_matching_gap(bars: &[Bar], low: f64, high: f64, tol: f64, side_hint: Option<&str>) -> Option<RealGapHit> {
    if bars.len() < 3 { return None; }
    let mut fallback: Option<RealGapHit> = None;
    for i in (1..(bars.len() - 1)).rev() {
        let Some((side, g_lo, g_hi)) = bar_gap_at(bars, i) else { continue };
        if !fvg_matches_at(bars, i, low, high, tol, None, true) { continue; }
        let hit = RealGapHit { side, low: g_lo, high: g_hi, status: classify_gap_status(bars, i, side, g_lo, g_hi) };
        if side_hint.is_none_or(|want| want == side) { return Some(hit); }
        if fallback.is_none() { fallback = Some(hit); }
    }
    fallback
}

fn find_nearest_real_gap(bars: &[Bar], mid_price: f64) -> Option<RealGapHit> {
    if bars.len() < 3 { return None; }
    let mut best: Option<(f64, RealGapHit)> = None;
    for i in (1..(bars.len() - 1)).rev() {
        let Some((side, g_lo, g_hi)) = bar_gap_at(bars, i) else { continue };
        let status = classify_gap_status(bars, i, side, g_lo, g_hi);
        if status == "FILLED" { continue; }
        let dist = if mid_price < g_lo { g_lo - mid_price } else if mid_price > g_hi { mid_price - g_hi } else { 0.0 };
        if best.is_none_or(|(bd, _)| dist < bd) {
            best = Some((dist, RealGapHit { side, low: g_lo, high: g_hi, status }));
        }
    }
    best.map(|(_, hit)| hit)
}

fn find_gap_across_timeframes(
    zone: &AiPriceZone,
    plan_tf: &str,
    primary_bars: &[Bar],
    htf_bars: &HashMap<String, Vec<Bar>>,
    tol: f64,
) -> Option<RealGapHit> {
    let side = fvg_side_hint(zone);
    if let Some(raw_tf) = zone.timeframe.as_deref() {
        let norm = normalize_timeframe(raw_tf);
        if norm != normalize_timeframe(plan_tf) {
            if let Some(bars) = htf_bars.get(norm).filter(|b| b.len() >= 3) {
                if let Some(hit) = find_matching_gap(bars, zone.low, zone.high, tol, side) { return Some(hit); }
            }
        }
    }
    if let Some(hit) = find_matching_gap(primary_bars, zone.low, zone.high, tol, side) {
        return Some(hit);
    }
    for bars in htf_bars.values() {
        if bars.len() >= 3 {
            if let Some(hit) = find_matching_gap(bars, zone.low, zone.high, tol, side) { return Some(hit); }
        }
    }
    None
}

/// Freedom-preserving FVG fact-check:
/// - Never touches non-FVG zones (`supply`, `demand`, `poi`), levels, trade boxes, or shapes.
/// - Allows ANY genuine 3-candle OHLC gap (including micro-FVGs & HTF FVGs with no ATR gate).
/// - Drops ONLY hallucinated FVG boxes where candles objectively overlap on all timeframes,
///   returning actionable `grounding_warnings` so small models can self-correct.
pub fn audit_plan_fvg_zones(
    plan: &mut AiChartPlan,
    primary_bars: &[Bar],
    htf_bars: &HashMap<String, Vec<Bar>>,
) -> Vec<String> {
    if primary_bars.len() < 3 || plan.zones.is_empty() { return Vec::new(); }
    let atr = compute_atr14_series(primary_bars).last().copied().unwrap_or(0.0);
    let mut warnings = Vec::new();
    let mut kept = Vec::with_capacity(plan.zones.len());

    for zone in plan.zones.drain(..) {
        if !is_fvg_zone(&zone) {
            kept.push(zone);
            continue;
        }
        let tol = (atr * 0.25).max((zone.high - zone.low) * 0.12).max(zone.high * 0.00025);
        if let Some(hit) = find_gap_across_timeframes(&zone, &plan.timeframe, primary_bars, htf_bars, tol) {
            let lbl_upper = zone.label.to_ascii_uppercase();
            if lbl_upper.contains("UNMITIGATED") && matches!(hit.status, "INVERTED" | "FILLED") {
                warnings.push(format!(
                    "Note: FVG '{}' ({:.2}-{:.2}) was already {} on subsequent candles (kept on chart; avoid calling it UNMITIGATED).",
                    zone.label, hit.low, hit.high, hit.status
                ));
            }
            kept.push(zone);
            continue;
        }

        let mid = (zone.low + zone.high) * 0.5;
        let hint = find_nearest_real_gap(primary_bars, mid)
            .map(|h| format!(" Nearest real {} FVG: {} {:.2}-{:.2} ({}).", plan.timeframe, h.side, h.low, h.high, h.status))
            .unwrap_or_default();
        warnings.push(format!(
            "Dropped ungrounded FVG '{}' ({:.2}-{:.2}): no 3-candle candle gap exists at those prices (candles overlap).{} Use exact FVG bounds or kind:'supply'/'demand'/'poi' for non-FVG zones.",
            zone.label, zone.low, zone.high, hint
        ));
    }

    plan.zones = kept;
    warnings
}

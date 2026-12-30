use std::collections::HashMap;
use serde_json::json;
use crate::domain::market::Bar;
use crate::use_cases::chart_plan::anchor::anchor_chart_plan_to_bars;
use crate::use_cases::chart_plan::fvg_audit::audit_plan_fvg_zones;
use crate::use_cases::chart_plan::parse::parse_and_validate_chart_plan;

fn mk(t: i64, o: f64, h: f64, l: f64, c: f64) -> Bar {
    Bar { time: t, open: o, high: h, low: l, close: c, volume: 100 }
}

fn sample_bars() -> Vec<Bar> {
    let base = 1_765_000_000_i64;
    let step = 900_i64;
    (0..40).map(|i| {
        let t = base + i * step;
        match i {
            6 => mk(t, 3648.0, 3660.20, 3647.0, 3655.0),
            14 => mk(t, 3654.20, 3660.60, 3654.00, 3659.80),
            15 => mk(t, 3659.80, 3660.00, 3646.00, 3647.00),
            16 => mk(t, 3647.00, 3648.00, 3638.00, 3640.00),
            21 => mk(t, 3618.0, 3622.0, 3617.0, 3621.0),
            22 => mk(t, 3621.0, 3631.0, 3620.5, 3630.0),
            23 => mk(t, 3630.0, 3634.0, 3628.0, 3633.0),
            _ => mk(t, 3629.0, 3632.0, 3627.5, 3630.5),
        }
    }).collect()
}

#[test]
fn anchors_zones_levels_and_shapes_to_origin_candles_instead_of_viewport() {
    let bars = sample_bars();
    let (base, step, last_t) = (bars[0].time, 900_i64, bars.last().unwrap().time);

    let mut plan = parse_and_validate_chart_plan(
        "plan-anchor-1".into(),
        &json!({
            "symbol": "GOLD", "timeframe": "15m", "title": "Candle Grounding Test",
            "bias": "BEARISH", "verdict": "WAIT",
            "levels": [{ "price": 3660.20, "label": "EQH BSL", "kind": "liquidity" }],
            "zones": [
                { "low": 3654.00, "high": 3660.60, "label": "Bearish OB", "kind": "supply" },
                { "start_time": last_t - step * 2, "low": 3622.0, "high": 3628.0, "label": "Bull FVG", "kind": "fvg" }
            ],
            "drawings": [
                { "kind": "arrow-mark-down", "p1": { "time": last_t, "price": 3660.60 }, "label": "Sweep" },
                { "kind": "callout", "p1": { "time": last_t + step * 5, "price": 3655.0 }, "label": "Future note" }
            ]
        }),
        "GOLD", "15m", last_t, step, "2026-12-25T00:00:00Z".into(),
    ).unwrap();

    anchor_chart_plan_to_bars(&mut plan, &bars, &HashMap::new(), step);

    assert_eq!(plan.levels[0].start_time, Some(base + 6 * step));
    assert_eq!(plan.zones[0].start_time, base + 14 * step);
    assert!(plan.zones[0].end_time > last_t);
    assert_eq!(plan.zones[1].start_time, base + 22 * step);
    assert_eq!(plan.drawings[0].p1.time, base + 14 * step);
    assert_eq!(plan.drawings[1].p1.time, last_t + step * 5);
}

#[test]
fn preserves_explicit_grounded_zone_start_time() {
    let bars = sample_bars();
    let (step, last_t, grounded_t) = (900_i64, bars.last().unwrap().time, bars[30].time);

    let mut plan = parse_and_validate_chart_plan(
        "plan-anchor-2".into(),
        &json!({
            "symbol": "GOLD", "timeframe": "15m", "title": "Grounded Zone",
            "bias": "NEUTRAL", "verdict": "WAIT",
            "zones": [{ "start_time": grounded_t, "end_time": last_t, "low": 3628.0, "high": 3631.0, "label": "Local Range", "kind": "poi" }]
        }),
        "GOLD", "15m", last_t, step, "2026-12-25T00:00:00Z".into(),
    ).unwrap();

    anchor_chart_plan_to_bars(&mut plan, &bars, &HashMap::new(), step);
    assert_eq!(plan.zones[0].start_time, grounded_t);
    assert_eq!(plan.zones[0].end_time, last_t);
}

#[test]
fn fvg_audit_drops_hallucinated_overlap_but_preserves_micro_fvgs_and_non_fvg_zones() {
    let mut bars = sample_bars();
    // Inject a tiny micro-FVG (< 0.25 * ATR) at bars 34..36 to verify frontier models are never constrained by ATR cutoff
    bars[34] = mk(bars[34].time, 3630.0, 3631.0, 3629.5, 3630.8);
    bars[35] = mk(bars[35].time, 3630.8, 3632.0, 3630.7, 3631.9);
    bars[36] = mk(bars[36].time, 3631.9, 3632.5, 3631.3, 3632.2); // 0.30-point micro bull gap: 3631.0 -> 3631.3
    let (step, last_t) = (900_i64, bars.last().unwrap().time);

    let mut plan = parse_and_validate_chart_plan(
        "plan-audit-1".into(),
        &json!({
            "symbol": "GOLD", "timeframe": "15m", "title": "FVG Audit Test",
            "bias": "BEARISH", "verdict": "WAIT",
            "zones": [
                { "low": 3631.0, "high": 3631.3, "label": "Micro Bull FVG", "kind": "fvg" },
                { "low": 3656.0, "high": 3662.0, "label": "Hallucinated Bear FVG UNMITIGATED", "kind": "fvg" },
                { "low": 3654.0, "high": 3660.6, "label": "Custom Supply Zone", "kind": "supply" }
            ]
        }),
        "GOLD", "15m", last_t, step, "2026-12-25T00:00:00Z".into(),
    ).unwrap();

    let warnings = audit_plan_fvg_zones(&mut plan, &bars, &HashMap::new());
    // Micro-FVG and custom supply zone kept; hallucinated FVG on overlapping candles dropped with nearest real FVG hint
    assert_eq!(plan.zones.len(), 2);
    assert_eq!(plan.zones[0].label, "Micro Bull FVG");
    assert_eq!(plan.zones[1].label, "Custom Supply Zone");
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("Dropped ungrounded FVG"));
    assert!(warnings[0].contains("Nearest real 15m FVG"));
}

#[test]
fn fvg_labeled_demand_or_supply_anchors_to_directional_gap_and_audits_hallucinations() {
    // Reproduces live GOLD 15m geometry with overlapping Bearish FVG (9:00) + Bullish FVG (9:30)
    // and earlier decoy red/green candles matching Order-Block heuristics.
    let step = 900_i64;
    let bars = vec![
        mk(1798592400, 3545.40, 3547.95, 3542.18, 3542.94), // decoy red OB candle at 7:00
        mk(1798596900, 3540.11, 3546.12, 3539.72, 3544.29),
        mk(1798597800, 3544.28, 3545.88, 3542.47, 3544.81), // decoy green OB candle at 8:30
        mk(1798598700, 3544.80, 3551.29, 3544.71, 3548.59), // C1 Bearish FVG (low = 3544.71)
        mk(1798599600, 3548.60, 3548.80, 3530.42, 3537.94), // C2 Bearish FVG (9:00)
        mk(1798600500, 3538.11, 3542.28, 3534.40, 3539.40), // C3 Bearish / C1 Bullish (high = 3542.28)
        mk(1798601400, 3539.27, 3552.89, 3539.00, 3548.88), // C2 Bullish FVG (9:30)
        mk(1798602300, 3548.89, 3556.22, 3548.04, 3550.99), // C3 Bullish FVG (low = 3548.04)
        mk(1798603200, 3550.87, 3551.63, 3545.02, 3549.21), // 52.4% fill wick
    ];
    let last_t = bars.last().unwrap().time;

    let mut plan = parse_and_validate_chart_plan(
        "plan-audit-2".into(),
        &json!({
            "symbol": "GOLD", "timeframe": "15m", "title": "Mislabeled FVG Test",
            "bias": "BEARISH", "verdict": "WAIT",
            "zones": [
                { "low": 3542.28, "high": 3545.16, "label": "Bullish FVG", "kind": "demand" },
                { "low": 3542.28, "high": 3544.71, "label": "Bearish FVG", "kind": "supply" },
                { "low": 3560.00, "high": 3563.00, "label": "Bullish FVG", "kind": "demand" },
                { "low": 3542.47, "high": 3545.88, "label": "Bearish OB + FVG", "kind": "supply" }
            ]
        }),
        "GOLD", "15m", last_t, step, "2026-12-30T04:47:00Z".into(),
    ).unwrap();

    anchor_chart_plan_to_bars(&mut plan, &bars, &HashMap::new(), step);
    let warnings = audit_plan_fvg_zones(&mut plan, &bars, &HashMap::new());

    // Bullish FVG sub-slice anchors to 9:30 (not 7:00 decoy or 9:00 bearish FVG),
    // Bearish FVG anchors to 9:00 (not 8:30 decoy), hallucinated FVG dropped, OB+FVG confluence kept.
    assert_eq!(plan.zones.len(), 3);
    assert_eq!(plan.zones[0].start_time, 1798601400);
    assert_eq!(plan.zones[1].start_time, 1798599600);
    assert_eq!(plan.zones[2].label, "Bearish OB + FVG");
    assert_eq!(plan.zones[2].start_time, 1798597800);
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("Dropped ungrounded FVG"));
}

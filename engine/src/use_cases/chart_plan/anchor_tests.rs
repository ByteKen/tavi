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

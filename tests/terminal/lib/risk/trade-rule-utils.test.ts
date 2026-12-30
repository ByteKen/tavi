import { describe, expect, it } from 'vitest';
import {
  computeAutoBePresetPrice,
  computePartialLotPlan,
  countActiveRuleLegs,
  isEaTradeRulesSupported,
  validateTradeRule,
} from '@/lib/risk/trade-rule-utils';

const GOLD_SPEC = { precision: 2, pipSize: 0.1 };

describe('trade-rule-utils (Phase 5 Trader-Armed Position Rules)', () => {
  it('gates EA rule support cleanly at TaviBridge v1.50+', () => {
    expect(isEaTradeRulesSupported(null)).toBe(false);
    expect(isEaTradeRulesSupported('1.49')).toBe(false);
    expect(isEaTradeRulesSupported('1.50')).toBe(true);
    expect(isEaTradeRulesSupported('v1.51')).toBe(true);
    expect(isEaTradeRulesSupported('2.0')).toBe(true);
  });

  it('computes broker-step partial lot plans and rejects unsplittable minimum lots', () => {
    expect(computePartialLotPlan(0.01, 50, 0.01, 0.01).feasible).toBe(false);
    expect(computePartialLotPlan(0.2, 50, 0.01, 0.01)).toEqual({
      closeLots: 0.1,
      remainingLots: 0.1,
      feasible: true,
      reason: null,
    });
    // Keeps at least volMin remaining even when rounding 75% of 0.02 lots
    expect(computePartialLotPlan(0.02, 75, 0.01, 0.01)).toEqual({
      closeLots: 0.01,
      remainingLots: 0.01,
      feasible: true,
      reason: null,
    });
  });

  it('computes +R Auto-BE presets for LONG and SHORT positions with and without SL', () => {
    expect(computeAutoBePresetPrice({ side: 'LONG', entry: 3600, sl: 3590 }, 1, GOLD_SPEC)).toBe(3610);
    expect(computeAutoBePresetPrice({ side: 'SHORT', entry: 3600, sl: 3612 }, 1.5, GOLD_SPEC)).toBe(3582);
    // Fallback when SL is 0 -> 20 pips * rMultiple
    expect(computeAutoBePresetPrice({ side: 'LONG', entry: 3600, sl: 0 }, 1, GOLD_SPEC)).toBe(3602);
  });

  it('enforces LONG/SHORT profit-side trigger directions, TP2 ordering, and sequential lot feasibility', () => {
    const longPos = { side: 'LONG' as const, entry: 3600, lots: 0.2 };
    const shortPos = { side: 'SHORT' as const, entry: 3600, lots: 0.2 };
    const quote = { bid: 3602, ask: 3602.4 };

    // Valid LONG combo (Auto-BE + TP1 50% + TP2 50% of remainder)
    expect(validateTradeRule(longPos, {
      autoBeTrigger: 3610, autoBeOffsetPts: 5, tp1Price: 3615, tp1ClosePct: 50, tp2Price: 3630, tp2ClosePct: 50,
    }, quote)).toBeNull();

    // Rejects BUY Auto-BE below entry or already crossed live Bid
    expect(validateTradeRule(longPos, {
      autoBeTrigger: 3595, autoBeOffsetPts: 0, tp1Price: 0, tp1ClosePct: 0, tp2Price: 0, tp2ClosePct: 0,
    }, quote)).toMatch(/above entry/i);
    expect(validateTradeRule(longPos, {
      autoBeTrigger: 3601, autoBeOffsetPts: 0, tp1Price: 0, tp1ClosePct: 0, tp2Price: 0, tp2ClosePct: 0,
    }, quote)).toMatch(/already below current Bid/i);

    // Rejects BUY TP2 <= TP1
    expect(validateTradeRule(longPos, {
      autoBeTrigger: 0, autoBeOffsetPts: 0, tp1Price: 3620, tp1ClosePct: 50, tp2Price: 3618, tp2ClosePct: 50,
    }, quote)).toMatch(/TP2 must be above TP1/i);

    // Rejects SELL TP1 above entry
    expect(validateTradeRule(shortPos, {
      autoBeTrigger: 0, autoBeOffsetPts: 0, tp1Price: 3610, tp1ClosePct: 50, tp2Price: 0, tp2ClosePct: 0,
    }, { bid: 3598, ask: 3598.4 })).toMatch(/below entry/i);

    // Rejects TP2 when TP1 leaves only 0.01 lot remaining
    expect(validateTradeRule({ side: 'LONG', entry: 3600, lots: 0.02 }, {
      autoBeTrigger: 0, autoBeOffsetPts: 0, tp1Price: 3615, tp1ClosePct: 50, tp2Price: 3630, tp2ClosePct: 50,
    }, quote)).toMatch(/TP2 after TP1/i);

    expect(countActiveRuleLegs({
      ticket: '1', symbol: 'GOLD', autoBeTrigger: 3610, autoBeOffsetPts: 0, autoBeFired: true,
      tp1Price: 3620, tp1ClosePct: 50, tp1MoveBe: true, tp1Fired: false,
      tp2Price: 3635, tp2ClosePct: 50, tp2Fired: false,
    })).toBe(2);
  });
});

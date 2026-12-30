import { describe, expect, it } from 'vitest';
import {
  buildNewsEventKey,
  computePropChallengeProgress,
  DEFAULT_PROP_SHIELD_CONFIG,
  evaluateNewsBlackout,
  evaluateTiltGuard,
  formatCountdownClock,
} from '@/lib/risk/prop-shield-utils';
import type { EconomicCalendarEvent } from '@/lib/bridge/mt5-mappers';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';

function makeEvent(overrides: Partial<EconomicCalendarEvent> = {}): EconomicCalendarEvent {
  return {
    title: 'CPI m/m',
    country: 'USD',
    date: '2026-12-29T13:30:00Z',
    impact: 'High',
    forecast: '0.3%',
    previous: '0.2%',
    ...overrides,
  };
}

function makeDeal(id: string, realizedPnl: number, closedAtUtc: string): TradeHistoryRecord {
  return {
    id,
    symbol: 'GOLD',
    side: 'LONG',
    lots: 1,
    entry: 3600,
    exit: realizedPnl >= 0 ? 3610 : 3590,
    realizedPnl,
    rMultiple: realizedPnl >= 0 ? 1 : -1,
    closedAtUtc,
  };
}

describe('evaluateNewsBlackout', () => {
  const baseMs = Date.parse('2026-12-29T13:27:00Z'); // 3 min before 13:30 UTC

  it('defaults to OFF and clear when disabled', () => {
    expect(DEFAULT_PROP_SHIELD_CONFIG.newsGuardEnabled).toBe(false);
    expect(DEFAULT_PROP_SHIELD_CONFIG.newsBlockMode).toBe('warn');
    const res = evaluateNewsBlackout({
      events: [makeEvent()],
      symbol: 'GOLD',
      nowMs: baseMs,
      config: DEFAULT_PROP_SHIELD_CONFIG,
      overriddenEventKeys: [],
    });
    expect(res.state).toBe('clear');
    expect(res.blocked).toBe(false);
  });

  it('warns without blocking in warn mode and blocks in block mode for matching symbol currencies', () => {
    const ev = makeEvent();
    const warn = evaluateNewsBlackout({
      events: [ev],
      symbol: 'XAUUSD',
      nowMs: baseMs,
      config: { newsGuardEnabled: true, newsWindowMin: 5, newsBlockMode: 'warn' },
      overriddenEventKeys: [],
    });
    expect(warn.state).toBe('warn');
    expect(warn.blocked).toBe(false);
    expect(warn.deltaSec).toBe(180);

    const block = evaluateNewsBlackout({
      events: [ev],
      symbol: 'XAUUSD',
      nowMs: baseMs,
      config: { newsGuardEnabled: true, newsWindowMin: 5, newsBlockMode: 'block' },
      overriddenEventKeys: [],
    });
    expect(block.state).toBe('blocked');
    expect(block.blocked).toBe(true);
    expect(block.reason).toContain('CPI m/m');
  });

  it('ignores non-matching currencies, medium impact, and events outside ±windowMin', () => {
    const res = evaluateNewsBlackout({
      events: [
        makeEvent({ country: 'JPY' }),
        makeEvent({ country: 'USD', impact: 'Medium' }),
        makeEvent({ country: 'USD', date: '2026-12-29T13:45:00Z' }),
      ],
      symbol: 'GOLD',
      nowMs: baseMs,
      config: { newsGuardEnabled: true, newsWindowMin: 5, newsBlockMode: 'block' },
      overriddenEventKeys: [],
    });
    expect(res.state).toBe('clear');
  });

  it('respects per-event explicit override without unlocking unrelated events', () => {
    const ev = makeEvent();
    const key = buildNewsEventKey(ev);
    const res = evaluateNewsBlackout({
      events: [ev],
      symbol: 'GOLD',
      nowMs: baseMs,
      config: { newsGuardEnabled: true, newsWindowMin: 5, newsBlockMode: 'block' },
      overriddenEventKeys: [key],
    });
    expect(res.state).toBe('overridden');
    expect(res.blocked).toBe(false);
  });
});

describe('evaluateTiltGuard', () => {
  const utcDay = '2026-12-29';

  it('blocks when daily max trades reached and unlocks when overridden for today', () => {
    const deals = [
      makeDeal('1', 120, '2026-12-29T09:00:00Z'),
      makeDeal('2', -50, '2026-12-29T10:00:00Z'),
      makeDeal('3', 80, '2026-12-29T11:00:00Z'),
      makeDeal('old', -100, '2026-12-28T22:00:00Z'),
    ];
    const cfg = {
      maxTradesEnabled: true,
      maxTradesPerDay: 3,
      lossStreakEnabled: false,
      lossStreakLimit: 2,
      cooldownMin: 15,
    };
    const nowMs = Date.parse('2026-12-29T11:05:00Z');
    const blocked = evaluateTiltGuard({
      history: deals, nowMs, utcDay, config: cfg, overrideUtcDay: null, cooldownOverriddenUntilMs: 0,
    });
    expect(blocked.blocked).toBe(true);
    expect(blocked.kind).toBe('max-trades');
    expect(blocked.tradesToday).toBe(3);

    const unlocked = evaluateTiltGuard({
      history: deals, nowMs, utcDay, config: cfg, overrideUtcDay: utcDay, cooldownOverriddenUntilMs: 0,
    });
    expect(unlocked.blocked).toBe(false);
    expect(unlocked.overridden).toBe(true);
  });

  it('triggers loss-streak cooldown after N straight losses, expires naturally, and allows override', () => {
    const deals = [
      makeDeal('1', 200, '2026-12-29T08:00:00Z'),
      makeDeal('2', -100, '2026-12-29T09:00:00Z'),
      makeDeal('3', -120, '2026-12-29T10:00:00Z'),
    ];
    const cfg = {
      maxTradesEnabled: false,
      maxTradesPerDay: 5,
      lossStreakEnabled: true,
      lossStreakLimit: 2,
      cooldownMin: 15,
    };
    const duringMs = Date.parse('2026-12-29T10:05:00Z');
    const active = evaluateTiltGuard({
      history: deals, nowMs: duringMs, utcDay, config: cfg, overrideUtcDay: null, cooldownOverriddenUntilMs: 0,
    });
    expect(active.blocked).toBe(true);
    expect(active.kind).toBe('cooldown');
    expect(active.lossStreak).toBe(2);
    expect(active.cooldownRemainingSec).toBe(600);

    const overridden = evaluateTiltGuard({
      history: deals,
      nowMs: duringMs,
      utcDay,
      config: cfg,
      overrideUtcDay: null,
      cooldownOverriddenUntilMs: active.cooldownEndMs!,
    });
    expect(overridden.blocked).toBe(false);
    expect(overridden.overridden).toBe(true);

    const expired = evaluateTiltGuard({
      history: deals,
      nowMs: Date.parse('2026-12-29T10:16:00Z'),
      utcDay,
      config: cfg,
      overrideUtcDay: null,
      cooldownOverriddenUntilMs: 0,
    });
    expect(expired.blocked).toBe(false);
  });
});

describe('computePropChallengeProgress & formatCountdownClock', () => {
  it('calculates static vs trailing max drawdown and profit target accurately', () => {
    const baseCfg = {
      ...DEFAULT_PROP_SHIELD_CONFIG.challenge,
      enabled: true,
      accountSize: 100_000,
      dailyDdPct: 5,
      maxDdPct: 10,
      profitTargetPct: 10,
      highWaterMark: 104_000,
    };

    const staticRes = computePropChallengeProgress({
      balance: 102_000,
      equity: 101_000,
      realizedDayPnl: -1_000,
      floatingPnl: -1_000,
      config: { ...baseCfg, maxDdType: 'static' },
    });
    expect(staticRes.liveEquity).toBe(101_000);
    expect(staticRes.maxDdUsedPct).toBe(0);
    expect(staticRes.maxDdRemainingUsd).toBe(10_000);
    expect(staticRes.profitPct).toBeCloseTo(1.0, 2);

    const trailingRes = computePropChallengeProgress({
      balance: 102_000,
      equity: 101_000,
      realizedDayPnl: -1_000,
      floatingPnl: -1_000,
      config: { ...baseCfg, maxDdType: 'trailing' },
    });
    // High water mark 104,000 - liveEquity 101,000 = 3,000 trailing drawdown (3%)
    expect(trailingRes.maxDdUsedPct).toBeCloseTo(3.0, 2);
    expect(trailingRes.maxDdRemainingUsd).toBeCloseTo(7_000, 1);
  });

  it('formats countdown clocks cleanly', () => {
    expect(formatCountdownClock(45)).toBe('45s');
    expect(formatCountdownClock(125)).toBe('2m 05s');
    expect(formatCountdownClock(3660)).toBe('1h 1m');
  });

  it('starts with an empty unbranded firm name and all guards disabled by default', () => {
    expect(DEFAULT_PROP_SHIELD_CONFIG.challenge.firmName).toBe('');
    expect(DEFAULT_PROP_SHIELD_CONFIG.challenge.enabled).toBe(false);
    expect(DEFAULT_PROP_SHIELD_CONFIG.maxTradesEnabled).toBe(false);
    expect(DEFAULT_PROP_SHIELD_CONFIG.lossStreakEnabled).toBe(false);
  });
});

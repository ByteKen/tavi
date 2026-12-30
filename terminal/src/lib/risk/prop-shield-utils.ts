import { normalizeImpact, parseEventTimeMs, symbolCurrencies } from '@/lib/history/economic-calendar-utils';
import { parseTradeDate } from '@/lib/history/performance-calendar-utils';
import type { EconomicCalendarEvent } from '@/lib/bridge/mt5-mappers';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import {
  DEFAULT_PROP_SHIELD_CONFIG,
  NEWS_WINDOW_OPTIONS,
  PROP_ACCOUNT_SIZES,
} from './prop-shield.types';
import type {
  NewsBlackoutEval,
  PropChallengeConfig,
  PropChallengeProgress,
  PropShieldConfig,
  TiltGuardEval,
} from './prop-shield.types';

export {
  DEFAULT_PROP_SHIELD_CONFIG,
  NEWS_WINDOW_OPTIONS,
  PROP_ACCOUNT_SIZES,
};
export type {
  NewsBlackoutEval,
  NewsBlockMode,
  PropChallengeConfig,
  PropChallengeProgress,
  PropDrawdownType,
  PropShieldConfig,
  TiltGuardEval,
} from './prop-shield.types';

export function buildNewsEventKey(ev: Pick<EconomicCalendarEvent, 'country' | 'title' | 'date'>): string {
  return `${ev.country.trim().toUpperCase()}|${ev.title.trim()}|${ev.date.trim()}`;
}

export function formatCountdownClock(totalSec: number): string {
  const clamped = Math.max(0, Math.ceil(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
}

/** Evaluates whether `symbol` is inside a ±windowMin high-impact news window for its relevant currencies. */
export function evaluateNewsBlackout(params: {
  events: readonly EconomicCalendarEvent[];
  symbol: string;
  nowMs: number;
  config: Pick<PropShieldConfig, 'newsGuardEnabled' | 'newsWindowMin' | 'newsBlockMode'>;
  overriddenEventKeys: readonly string[];
}): NewsBlackoutEval {
  const { events, symbol, nowMs, config, overriddenEventKeys } = params;
  if (!config.newsGuardEnabled || events.length === 0) {
    return { state: 'clear', blocked: false, event: null, eventKey: null, deltaSec: null, reason: null };
  }
  const currencies = new Set(symbolCurrencies(symbol));
  if (currencies.size === 0) {
    return { state: 'clear', blocked: false, event: null, eventKey: null, deltaSec: null, reason: null };
  }

  const windowMs = Math.max(1, config.newsWindowMin) * 60_000;
  let closest: { ev: EconomicCalendarEvent; deltaMs: number; absMs: number } | null = null;
  for (const ev of events) {
    if (normalizeImpact(ev.impact) !== 'high') continue;
    if (!currencies.has(ev.country.trim().toUpperCase())) continue;
    const evMs = parseEventTimeMs(ev.date);
    if (evMs === null) continue;
    const deltaMs = evMs - nowMs;
    const absMs = Math.abs(deltaMs);
    if (absMs <= windowMs && (!closest || absMs < closest.absMs)) {
      closest = { ev, deltaMs, absMs };
    }
  }
  if (!closest) {
    return { state: 'clear', blocked: false, event: null, eventKey: null, deltaSec: null, reason: null };
  }

  const eventKey = buildNewsEventKey(closest.ev);
  const deltaSec = Math.round(closest.deltaMs / 1000);
  const timing = deltaSec >= 0
    ? `in ${formatCountdownClock(deltaSec)}`
    : `${formatCountdownClock(-deltaSec)} ago`;
  const summary = `${closest.ev.country} ${closest.ev.title} (${timing})`;

  if (overriddenEventKeys.includes(eventKey)) {
    return { state: 'overridden', blocked: false, event: closest.ev, eventKey, deltaSec, reason: null };
  }
  if (config.newsBlockMode === 'block') {
    return {
      state: 'blocked',
      blocked: true,
      event: closest.ev,
      eventKey,
      deltaSec,
      reason: `News Blackout (±${config.newsWindowMin}m): ${summary}. Override in Execution ticket to trade anyway.`,
    };
  }
  return {
    state: 'warn',
    blocked: false,
    event: closest.ev,
    eventKey,
    deltaSec,
    reason: `High-impact news (±${config.newsWindowMin}m): ${summary}.`,
  };
}

/** Evaluates daily trade-count cap and consecutive-loss cooldown against today's UTC closed deals. */
export function evaluateTiltGuard(params: {
  history: readonly TradeHistoryRecord[];
  nowMs: number;
  utcDay: string;
  config: Pick<PropShieldConfig, 'maxTradesEnabled' | 'maxTradesPerDay' | 'lossStreakEnabled' | 'lossStreakLimit' | 'cooldownMin'>;
  overrideUtcDay: string | null;
  cooldownOverriddenUntilMs: number;
}): TiltGuardEval {
  const { history, nowMs, utcDay, config, overrideUtcDay, cooldownOverriddenUntilMs } = params;
  const todayDeals: Array<{ rec: TradeHistoryRecord; ms: number }> = [];
  for (const rec of history) {
    const dt = parseTradeDate(rec.closedAtUtc);
    if (!dt || dt.toISOString().slice(0, 10) !== utcDay) continue;
    todayDeals.push({ rec, ms: dt.getTime() });
  }
  todayDeals.sort((a, b) => b.ms - a.ms);

  const tradesToday = todayDeals.length;
  let lossStreak = 0;
  for (const item of todayDeals) {
    if (item.rec.realizedPnl < -0.004) lossStreak += 1;
    else break;
  }

  const latestLossMs = lossStreak > 0 ? todayDeals[0].ms : null;
  const cooldownMs = Math.max(1, config.cooldownMin) * 60_000;
  const cooldownEndMs = config.lossStreakEnabled && lossStreak >= Math.max(1, config.lossStreakLimit) && latestLossMs !== null
    ? latestLossMs + cooldownMs
    : null;
  const cooldownRemainingSec = cooldownEndMs !== null ? Math.max(0, Math.ceil((cooldownEndMs - nowMs) / 1000)) : 0;

  const maxTradesHit = config.maxTradesEnabled && config.maxTradesPerDay > 0 && tradesToday >= config.maxTradesPerDay;
  const cooldownHit = cooldownEndMs !== null && cooldownRemainingSec > 0;

  if (overrideUtcDay === utcDay && (maxTradesHit || cooldownHit)) {
    return { blocked: false, overridden: true, kind: maxTradesHit ? 'max-trades' : 'cooldown', tradesToday, lossStreak, cooldownRemainingSec, cooldownEndMs, reason: null };
  }
  if (cooldownHit && cooldownEndMs !== null && cooldownOverriddenUntilMs >= cooldownEndMs && !maxTradesHit) {
    return { blocked: false, overridden: true, kind: 'cooldown', tradesToday, lossStreak, cooldownRemainingSec, cooldownEndMs, reason: null };
  }

  if (maxTradesHit) {
    return {
      blocked: true,
      overridden: false,
      kind: 'max-trades',
      tradesToday,
      lossStreak,
      cooldownRemainingSec,
      cooldownEndMs,
      reason: `Max Trades/Day reached (${tradesToday}/${config.maxTradesPerDay}). Override in Execution ticket or wait until 00:00 UTC.`,
    };
  }
  if (cooldownHit && cooldownEndMs !== null) {
    return {
      blocked: true,
      overridden: false,
      kind: 'cooldown',
      tradesToday,
      lossStreak,
      cooldownRemainingSec,
      cooldownEndMs,
      reason: `Loss-Streak Cooldown (${lossStreak} straight losses · ${formatCountdownClock(cooldownRemainingSec)} left). Override in Execution ticket to continue.`,
    };
  }
  return { blocked: false, overridden: false, kind: null, tradesToday, lossStreak, cooldownRemainingSec: 0, cooldownEndMs: null, reason: null };
}

/** Computes live Daily DD, Static/Trailing Max DD, and Profit Target progress for the Prop Challenge HUD. */
export function computePropChallengeProgress(params: {
  balance: number;
  equity: number | null;
  realizedDayPnl: number;
  floatingPnl: number;
  config: PropChallengeConfig;
}): PropChallengeProgress {
  const { balance, realizedDayPnl, floatingPnl, config } = params;
  const accountSize = config.accountSize > 0 ? config.accountSize : Math.max(balance, 1);
  const balanceReady = Number.isFinite(balance) && balance > 0;
  const liveEquity = balanceReady ? balance + floatingPnl : accountSize;
  const highWaterMark = Math.max(config.highWaterMark, accountSize, liveEquity);

  const dayStart = balanceReady ? balance - realizedDayPnl : accountSize;
  const dayBase = dayStart > 0 ? dayStart : accountSize;
  const dayNet = balanceReady ? realizedDayPnl + floatingPnl : 0;
  const dailyLossUsd = dayNet < 0 ? Math.abs(dayNet) : 0;
  const dailyLimitUsd = (dayBase * Math.max(0.1, config.dailyDdPct)) / 100;
  const dailyDdUsedPct = dayBase > 0 ? (dailyLossUsd / dayBase) * 100 : 0;
  const dailyDdRemainingUsd = Math.max(0, dailyLimitUsd - dailyLossUsd);
  const dailyDdRatio = dailyLimitUsd > 0 ? Math.min(1.5, dailyLossUsd / dailyLimitUsd) : 0;

  const maxDdBase = config.maxDdType === 'trailing' ? highWaterMark : accountSize;
  const maxLossUsd = Math.max(0, maxDdBase - liveEquity);
  const maxLimitUsd = (accountSize * Math.max(0.1, config.maxDdPct)) / 100;
  const maxDdUsedPct = accountSize > 0 ? (maxLossUsd / accountSize) * 100 : 0;
  const maxDdRemainingUsd = Math.max(0, maxLimitUsd - maxLossUsd);
  const maxDdRatio = maxLimitUsd > 0 ? Math.min(1.5, maxLossUsd / maxLimitUsd) : 0;

  const profitUsd = liveEquity - accountSize;
  const profitPct = accountSize > 0 ? (profitUsd / accountSize) * 100 : 0;
  const profitTargetUsd = (accountSize * Math.max(0.1, config.profitTargetPct)) / 100;
  const targetRatio = profitTargetUsd > 0 ? Math.max(0, Math.min(1, profitUsd / profitTargetUsd)) : 0;

  return {
    liveEquity,
    highWaterMark,
    dailyDdUsedPct,
    dailyDdRemainingUsd,
    dailyDdRatio,
    maxDdUsedPct,
    maxDdRemainingUsd,
    maxDdRatio,
    profitUsd,
    profitPct,
    profitTargetUsd,
    targetRatio,
  };
}

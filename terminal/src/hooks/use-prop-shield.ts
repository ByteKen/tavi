import { useEffect, useMemo, useState } from 'react';
import { tickBus } from '@/lib/market/tick-bus';
import {
  computePropChallengeProgress,
  evaluateNewsBlackout,
  evaluateTiltGuard,
} from '@/lib/risk/prop-shield-utils';
import { computeFloatingPnlFromTicks, utcDayKey } from '@/stores/dd-lockout-state';
import { useEconomicCalendarStore } from '@/stores/economic-calendar-state';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { usePropShieldStore } from '@/stores/prop-shield-state';
import { useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type {
  NewsBlackoutEval,
  PropChallengeProgress,
  PropShieldConfig,
  TiltGuardEval,
} from '@/lib/risk/prop-shield-utils';

export interface LivePropShieldSnapshot {
  config: PropShieldConfig;
  news: NewsBlackoutEval;
  tilt: TiltGuardEval;
  challengeProgress: PropChallengeProgress | null;
  blocked: boolean;
  blockedReason: string | null;
  activeGuardCount: number;
  paperMode: boolean;
  replayActive: boolean;
}

const CLEAR_NEWS: NewsBlackoutEval = {
  state: 'clear',
  blocked: false,
  event: null,
  eventKey: null,
  deltaSec: null,
  reason: null,
};

const CLEAR_TILT: TiltGuardEval = {
  blocked: false,
  overridden: false,
  kind: null,
  tradesToday: 0,
  lossStreak: 0,
  cooldownRemainingSec: 0,
  cooldownEndMs: null,
  reason: null,
};

/** Reactive Prop Shield snapshot supporting Live MT5 and Paper challenge tracking with zero idle polling. */
export function usePropShield(): LivePropShieldSnapshot {
  const symbol = useWorkspaceStore((s) => s.symbol);
  const wsHistory = useWorkspaceStore((s) => s.history);
  const wsBalance = useWorkspaceStore((s) => s.balance);
  const wsEquity = useWorkspaceStore((s) => s.equity);
  const wsRealizedDay = useWorkspaceStore((s) => s.realizedDayPnl);
  const wsPositions = useWorkspaceStore((s) => s.positions);
  const connected = useWorkspaceStore((s) => s.bridge.connected);

  const paperMode = useIsPaperMode();
  const paperBalance = usePaperTradingStore((s) => s.account.balance);
  const paperPositions = usePaperTradingStore((s) => s.account.positions);
  const paperHistory = usePaperTradingStore((s) => s.account.history);
  const paperRealizedDay = usePaperTradingStore((s) => s.realizedDayPnl);
  const replayActive = useReplayStore((s) => s.status === 'active');

  const config = usePropShieldStore((s) => s.config);
  const overrideUtcDay = usePropShieldStore((s) => s.overrideUtcDay);
  const cooldownOverriddenUntilMs = usePropShieldStore((s) => s.cooldownOverriddenUntilMs);
  const overriddenNewsKeys = usePropShieldStore((s) => s.overriddenNewsKeys);
  const syncHighWaterMark = usePropShieldStore((s) => s.syncHighWaterMark);

  const thisEvents = useEconomicCalendarStore((s) => s.weeks.this.events);
  const nextEvents = useEconomicCalendarStore((s) => s.weeks.next.events);
  const ensureWeek = useEconomicCalendarStore((s) => s.ensureWeek);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tickPulse, setTickPulse] = useState(0);

  useEffect(() => {
    if (!config.newsGuardEnabled || paperMode || replayActive || !connected) return;
    void ensureWeek('this');
  }, [config.newsGuardEnabled, paperMode, replayActive, connected, ensureWeek]);

  const events = useMemo(
    () => (nextEvents.length > 0 ? [...thisEvents, ...nextEvents] : thisEvents),
    [thisEvents, nextEvents],
  );
  const history = paperMode ? paperHistory : wsHistory;
  const activePositions = paperMode ? paperPositions : wsPositions;
  const activeBalance = paperMode ? paperBalance : wsBalance;
  const activeEquity = paperMode ? null : wsEquity;
  const activeRealizedDay = paperMode ? paperRealizedDay : wsRealizedDay;
  const challengeActive = config.challenge.enabled && config.challenge.firmName.trim().length > 0;

  const posKey = activePositions.map((p) => p.symbol).sort().join(',');
  useEffect(() => {
    if (replayActive || !challengeActive || activePositions.length === 0) return;
    let lastMs = 0;
    const unsubs = [...new Set(activePositions.map((p) => p.symbol))].map((sym) =>
      tickBus.subscribe(sym, () => {
        const now = Date.now();
        if (now - lastMs < 500) return;
        lastMs = now;
        setTickPulse((n) => (n + 1) % 100_000);
      }),
    );
    return () => { for (const u of unsubs) u(); };
  }, [replayActive, challengeActive, posKey, activePositions.length]);

  const news = useMemo(() => {
    if (replayActive || paperMode) return CLEAR_NEWS;
    return evaluateNewsBlackout({
      events,
      symbol,
      nowMs,
      config,
      overriddenEventKeys: overriddenNewsKeys,
    });
  }, [replayActive, paperMode, events, symbol, nowMs, config, overriddenNewsKeys]);

  const tilt = useMemo(() => {
    if (replayActive) return CLEAR_TILT;
    return evaluateTiltGuard({
      history,
      nowMs,
      utcDay: utcDayKey(nowMs),
      config,
      overrideUtcDay,
      cooldownOverriddenUntilMs,
    });
  }, [replayActive, history, nowMs, config, overrideUtcDay, cooldownOverriddenUntilMs]);

  const needsFastTick = !replayActive && (
    (news.state !== 'clear' && !paperMode) ||
    (tilt.kind === 'cooldown' && tilt.cooldownRemainingSec > 0)
  );
  const needsSlowTick = !replayActive && !needsFastTick && (
    (config.newsGuardEnabled && !paperMode && events.length > 0) ||
    config.lossStreakEnabled ||
    config.maxTradesEnabled
  );

  useEffect(() => {
    if (!needsFastTick && !needsSlowTick) return;
    const ms = needsFastTick ? 1000 : 15_000;
    const id = window.setInterval(() => setNowMs(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [needsFastTick, needsSlowTick]);

  const challengeProgress = useMemo(() => {
    void tickPulse;
    if (replayActive || !challengeActive) return null;
    const floatingPnl = computeFloatingPnlFromTicks(activeBalance, activeEquity, activePositions);
    return computePropChallengeProgress({
      balance: activeBalance,
      equity: activeEquity,
      realizedDayPnl: activeRealizedDay,
      floatingPnl,
      config: config.challenge,
    });
  }, [tickPulse, replayActive, challengeActive, config.challenge, activeBalance, activeEquity, activeRealizedDay, activePositions]);

  useEffect(() => {
    if (!challengeProgress || !(connected || paperMode)) return;
    syncHighWaterMark(challengeProgress.liveEquity);
  }, [challengeProgress, connected, paperMode, syncHighWaterMark]);

  const blocked = tilt.blocked || news.blocked;
  const blockedReason = tilt.blocked ? tilt.reason : news.blocked ? news.reason : null;
  const activeGuardCount =
    (config.newsGuardEnabled && !paperMode ? 1 : 0) +
    (config.maxTradesEnabled ? 1 : 0) +
    (config.lossStreakEnabled ? 1 : 0) +
    (challengeActive ? 1 : 0);

  return {
    config,
    news,
    tilt,
    challengeProgress,
    blocked,
    blockedReason,
    activeGuardCount,
    paperMode,
    replayActive,
  };
}

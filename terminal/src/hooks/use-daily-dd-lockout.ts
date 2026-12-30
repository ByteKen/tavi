import { useEffect, useState } from 'react';
import { tickBus } from '@/lib/market/tick-bus';
import {
  computeFloatingPnlFromTicks,
  computeLiveDailyDdPct,
  evaluateDailyDdLockout,
  useDdLockoutStore,
  utcDayKey,
} from '@/stores/dd-lockout-state';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { DailyDdLockoutEval, DdLockoutScope } from '@/stores/dd-lockout-state';

export interface LiveDdLockoutSnapshot extends DailyDdLockoutEval {
  scope: DdLockoutScope;
  liveDdPct: number;
  maxDailyDrawdownPct: number;
  hardLockEnabled: boolean;
}

/** Reactive hook for OrderTicketCard and TradeGuardsCard that auto-latches when live DD hits the daily cap. */
export function useDailyDdLockout(): LiveDdLockoutSnapshot {
  const wsBalance = useWorkspaceStore((s) => s.balance);
  const wsEquity = useWorkspaceStore((s) => s.equity);
  const wsRealizedDayPnl = useWorkspaceStore((s) => s.realizedDayPnl);
  const wsPositions = useWorkspaceStore((s) => s.positions);
  const maxDailyDrawdownPct = useWorkspaceStore((s) => s.riskGuards.maxDailyDrawdownPct);
  const connected = useWorkspaceStore((s) => s.bridge.connected);
  const replayActive = useReplayStore((s) => s.status === 'active');
  const paperMode = useIsPaperMode();
  const paperBalance = usePaperTradingStore((s) => s.account.balance);
  const paperPositions = usePaperTradingStore((s) => s.account.positions);
  const paperRealizedDayPnl = usePaperTradingStore((s) => s.realizedDayPnl);
  const balance = paperMode ? paperBalance : wsBalance;
  const equity = paperMode ? null : wsEquity;
  const realizedDayPnl = paperMode ? paperRealizedDayPnl : wsRealizedDayPnl;
  const positions = paperMode ? paperPositions : wsPositions;

  const scope: DdLockoutScope = paperMode ? 'paper' : 'mt5';
  const hardLockEnabled = useDdLockoutStore((s) => s.hardLockEnabled);
  const scopeState = useDdLockoutStore((s) => s.byScope[scope]);
  const latchLockout = useDdLockoutStore((s) => s.latchLockout);

  const [, setTickPulse] = useState(0);
  const posKey = positions.map((p) => p.symbol).sort().join(',');

  useEffect(() => {
    if (positions.length === 0) return;
    let lastMs = 0;
    const unsubs = [...new Set(positions.map((p) => p.symbol))].map((sym) =>
      tickBus.subscribe(sym, () => {
        const now = Date.now();
        if (now - lastMs < 500) return;
        lastMs = now;
        setTickPulse((n) => (n + 1) % 100_000);
      }),
    );
    return () => { for (const u of unsubs) u(); };
  }, [posKey, positions.length]);

  const floatingPnl = computeFloatingPnlFromTicks(balance, equity, positions);
  const liveDdPct = computeLiveDailyDdPct({ balance, equity, realizedDayPnl, floatingPnl });
  const today = utcDayKey();
  const evaluated = evaluateDailyDdLockout({
    hardLockEnabled, maxDailyDrawdownPct, ddUsedPct: liveDdPct,
    lockedUtcDay: scopeState.lockedUtcDay, lockedAtPct: scopeState.lockedAtPct, overrideUtcDay: scopeState.overrideUtcDay, utcDay: today,
  });

  useEffect(() => {
    if ((connected || paperMode) && !replayActive && balance > 0 && evaluated.shouldLatch) {
      latchLockout(scope, today, evaluated.effectiveDdPct);
    }
  }, [connected, paperMode, replayActive, balance, scope, evaluated.shouldLatch, evaluated.effectiveDdPct, today, latchLockout]);

  return { ...evaluated, scope, liveDdPct, maxDailyDrawdownPct, hardLockEnabled };
}

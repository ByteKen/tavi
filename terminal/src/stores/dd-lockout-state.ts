import { create } from 'zustand';
import { getSymbolSpec } from '@/constants/symbols';
import { tickBus } from '@/lib/market/tick-bus';
import { calculatePositionPnl } from '@/lib/risk/risk-utils';
import type { Position } from '@/lib/market/market.types';

const LS_KEY_V2 = 'tavi.dd-lockout.v2';
const LS_KEY_V1 = 'tavi.dd-lockout.v1';

export type DdLockoutScope = 'mt5' | 'paper';

export interface ScopedDdLockout {
  lockedUtcDay: string | null;
  lockedAtPct: number | null;
  overrideUtcDay: string | null;
}

interface PersistedDdLockout {
  hardLockEnabled: boolean;
  byScope: Record<DdLockoutScope, ScopedDdLockout>;
}

export interface DailyDdLockoutEval {
  locked: boolean;
  overridden: boolean;
  shouldLatch: boolean;
  effectiveDdPct: number;
  reason: string | null;
}

const EMPTY_SCOPE: ScopedDdLockout = { lockedUtcDay: null, lockedAtPct: null, overrideUtcDay: null };

export function utcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Computes live daily drawdown % from realized day P&L plus live floating P&L against day-start equity.
 * Returns 0 when account balance is not yet loaded (`<= 0`) to avoid false 100% DD spikes before syncLiveAccount arrives.
 */
export function computeLiveDailyDdPct(params: {
  balance: number;
  equity: number | null;
  realizedDayPnl: number;
  floatingPnl?: number;
}): number {
  const { balance, equity, realizedDayPnl } = params;
  if (!Number.isFinite(balance) || balance <= 0) return 0;
  const floating = params.floatingPnl ?? (equity !== null ? equity - balance : 0);
  const dayStartBalance = balance - realizedDayPnl;
  const base = dayStartBalance > 0 ? dayStartBalance : balance;
  if (base <= 0) return 0;
  const totalDayPnl = realizedDayPnl + floating;
  return totalDayPnl < 0 ? (Math.abs(totalDayPnl) / base) * 100 : 0;
}

/** Pure evaluation for hard prop-firm daily DD lockout with UTC-day latching and explicit same-day override. */
export function evaluateDailyDdLockout(params: {
  hardLockEnabled: boolean;
  maxDailyDrawdownPct: number;
  ddUsedPct: number;
  lockedUtcDay: string | null;
  lockedAtPct: number | null;
  overrideUtcDay: string | null;
  utcDay: string;
}): DailyDdLockoutEval {
  const { hardLockEnabled, maxDailyDrawdownPct, ddUsedPct, lockedUtcDay, lockedAtPct, overrideUtcDay, utcDay } = params;
  if (!hardLockEnabled || maxDailyDrawdownPct <= 0) {
    return { locked: false, overridden: false, shouldLatch: false, effectiveDdPct: ddUsedPct, reason: null };
  }
  if (overrideUtcDay === utcDay) {
    return { locked: false, overridden: true, shouldLatch: false, effectiveDdPct: ddUsedPct, reason: null };
  }
  const alreadyLatched = lockedUtcDay === utcDay;
  const breachedNow = ddUsedPct >= maxDailyDrawdownPct;
  if (alreadyLatched || breachedNow) {
    const peakPct = Math.max(ddUsedPct, alreadyLatched && lockedAtPct !== null ? lockedAtPct : 0);
    const shouldLatch = !alreadyLatched || lockedAtPct === null || ddUsedPct > lockedAtPct + 0.05;
    return {
      locked: true,
      overridden: false,
      shouldLatch,
      effectiveDdPct: peakPct,
      reason: `Hard Daily DD Lockout active (${peakPct.toFixed(1)}% / ${maxDailyDrawdownPct.toFixed(1)}%). Execution locked until 00:00 UTC.`,
    };
  }
  return { locked: false, overridden: false, shouldLatch: false, effectiveDdPct: ddUsedPct, reason: null };
}

function parseScope(raw: unknown): ScopedDdLockout {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_SCOPE };
  const s = raw as Partial<ScopedDdLockout>;
  return {
    lockedUtcDay: typeof s.lockedUtcDay === 'string' ? s.lockedUtcDay : null,
    lockedAtPct: typeof s.lockedAtPct === 'number' && Number.isFinite(s.lockedAtPct) ? s.lockedAtPct : null,
    overrideUtcDay: typeof s.overrideUtcDay === 'string' ? s.overrideUtcDay : null,
  };
}

function loadPersisted(): PersistedDdLockout {
  const fallback: PersistedDdLockout = {
    hardLockEnabled: true,
    byScope: { mt5: { ...EMPTY_SCOPE }, paper: { ...EMPTY_SCOPE } },
  };
  try {
    const rawV2 = globalThis.localStorage?.getItem(LS_KEY_V2);
    if (rawV2) {
      const p = JSON.parse(rawV2) as Partial<PersistedDdLockout>;
      return {
        hardLockEnabled: p.hardLockEnabled !== false,
        byScope: {
          mt5: parseScope(p.byScope?.mt5),
          paper: parseScope(p.byScope?.paper),
        },
      };
    }
    // Migrate only the toggle preference from v1 so stale cross-mode / pre-balance 100% latches reset cleanly.
    const rawV1 = globalThis.localStorage?.getItem(LS_KEY_V1);
    if (rawV1) {
      const p = JSON.parse(rawV1) as { hardLockEnabled?: unknown };
      return { ...fallback, hardLockEnabled: p.hardLockEnabled !== false };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function savePersisted(next: PersistedDdLockout): void {
  try {
    globalThis.localStorage?.setItem(LS_KEY_V2, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

interface DdLockoutStore extends PersistedDdLockout {
  setHardLockEnabled: (enabled: boolean) => void;
  latchLockout: (scope: DdLockoutScope, utcDay: string, ddPct: number) => void;
  overrideForToday: (scope: DdLockoutScope, utcDay?: string) => void;
  relockToday: (scope: DdLockoutScope) => void;
  resetDailyState: (scope?: DdLockoutScope) => void;
}

export const useDdLockoutStore = create<DdLockoutStore>((set, get) => {
  const persist = (next: PersistedDdLockout) => {
    set(next);
    savePersisted(next);
  };
  const patchScope = (scope: DdLockoutScope, patch: Partial<ScopedDdLockout>) => {
    const cur = get();
    persist({
      hardLockEnabled: cur.hardLockEnabled,
      byScope: { ...cur.byScope, [scope]: { ...cur.byScope[scope], ...patch } },
    });
  };

  return {
    ...loadPersisted(),
    setHardLockEnabled: (hardLockEnabled) => persist({ hardLockEnabled, byScope: get().byScope }),
    latchLockout: (scope, lockedUtcDay, ddPct) => patchScope(scope, { lockedUtcDay, lockedAtPct: Number(ddPct.toFixed(2)) }),
    overrideForToday: (scope, day) => patchScope(scope, { overrideUtcDay: day ?? utcDayKey() }),
    relockToday: (scope) => patchScope(scope, { overrideUtcDay: null }),
    resetDailyState: (scope) => {
      const cur = get();
      if (scope) { patchScope(scope, { ...EMPTY_SCOPE }); return; }
      persist({ hardLockEnabled: cur.hardLockEnabled, byScope: { mt5: { ...EMPTY_SCOPE }, paper: { ...EMPTY_SCOPE } } });
    },
  };
});

/** Computes live unrealized P&L across open positions using latest tickBus marks (falling back to equity - balance). */
export function computeFloatingPnlFromTicks(
  balance: number,
  equity: number | null,
  positions: readonly Position[],
): number {
  if (positions.length === 0) return equity !== null && balance > 0 ? equity - balance : 0;
  let total = 0;
  let pricedAny = false;
  for (const pos of positions) {
    const q = tickBus.getLatest(pos.symbol);
    if (!q) continue;
    const mark = pos.side === 'LONG' ? q.bid : q.ask;
    if (mark <= 0) continue;
    total += calculatePositionPnl(pos, mark, getSymbolSpec(pos.symbol));
    pricedAny = true;
  }
  if (pricedAny) return total;
  return equity !== null && balance > 0 ? equity - balance : 0;
}

/** Guard invoked synchronously inside order submission (isolated per `mt5` vs `paper` scope). */
export function checkDailyDdLockoutGuard(
  balance: number,
  equity: number | null,
  realizedDayPnl: number,
  positions: readonly Position[],
  maxDailyDrawdownPct: number,
  scope: DdLockoutScope = 'mt5',
): { reason: string | null; ddPct: number; overridden: boolean } {
  const floatingPnl = computeFloatingPnlFromTicks(balance, equity, positions);
  const ddPct = computeLiveDailyDdPct({ balance, equity, realizedDayPnl, floatingPnl });
  const st = useDdLockoutStore.getState();
  const sc = st.byScope[scope];
  const today = utcDayKey();
  const res = evaluateDailyDdLockout({
    hardLockEnabled: st.hardLockEnabled,
    maxDailyDrawdownPct,
    ddUsedPct: ddPct,
    lockedUtcDay: sc.lockedUtcDay,
    lockedAtPct: sc.lockedAtPct,
    overrideUtcDay: sc.overrideUtcDay,
    utcDay: today,
  });
  if (balance > 0 && res.shouldLatch) st.latchLockout(scope, today, res.effectiveDdPct);
  return { reason: res.reason, ddPct, overridden: res.overridden };
}

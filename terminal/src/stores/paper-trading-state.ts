import { create } from 'zustand';
import { getSymbolSpec } from '@/constants/symbols';
import { tickBus } from '@/lib/market/tick-bus';
import {
  cancelLivePaperOrder,
  closeLivePaperPosition,
  computePaperFloatingPnl,
  createLivePaperAccount,
  DEFAULT_PAPER_CAPITAL,
  evaluateLivePaperTick,
  modifyLivePaperPosition,
  placeLivePaperOrder,
} from '@/lib/paper/live-paper-broker';
import { checkRiskGuards, formatSignedMoney } from '@/lib/risk/risk-utils';
import { useDataSourceStore } from './data-source-state';
import { checkDailyDdLockoutGuard, useDdLockoutStore } from './dd-lockout-state';
import { checkPropShieldOrderGuard } from './prop-shield-state';
import { useReplayStore } from './replay-state';
import { checkPreTradeChecklistGuard, resetChecklistAfterOrder } from './trade-checklist-state';
import { computeTodayRealizedPnl, utcIsoTimestamp } from './workspace-actions-utils';
import { useWorkspaceStore } from './workspace-state';
import type { Quote } from '@/lib/market/market.types';
import type { LivePaperAccount } from '@/lib/paper/live-paper-broker';
import type { OrderOpenParams } from './workspace-actions-utils';

const STORAGE_KEY = 'tavi.paper-account.v1';

export function loadPersistedPaperAccount(): LivePaperAccount {
  if (typeof window === 'undefined' || !window.localStorage) return createLivePaperAccount(DEFAULT_PAPER_CAPITAL);
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createLivePaperAccount(DEFAULT_PAPER_CAPITAL);
    const parsed = JSON.parse(raw) as Partial<LivePaperAccount>;
    const initialCapital = typeof parsed.initialCapital === 'number' && Number.isFinite(parsed.initialCapital) && parsed.initialCapital >= 100
      ? parsed.initialCapital : DEFAULT_PAPER_CAPITAL;
    const balance = typeof parsed.balance === 'number' && Number.isFinite(parsed.balance) ? parsed.balance : initialCapital;
    const nextSeq = typeof parsed.nextSeq === 'number' && Number.isInteger(parsed.nextSeq) && parsed.nextSeq >= 1 ? parsed.nextSeq : 1;
    return {
      initialCapital,
      balance,
      nextSeq,
      positions: Array.isArray(parsed.positions) ? parsed.positions : [],
      pendingOrders: Array.isArray(parsed.pendingOrders) ? parsed.pendingOrders : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return createLivePaperAccount(DEFAULT_PAPER_CAPITAL);
  }
}

function savePersistedPaperAccount(account: LivePaperAccount): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(account)); } catch { /* ignore quota */ }
}

export function isLivePaperModeActive(): boolean {
  return useDataSourceStore.getState().config.activeSource !== 'mt5'
    && useReplayStore.getState().status !== 'active';
}

export function useIsPaperMode(): boolean {
  const activeSource = useDataSourceStore((s) => s.config.activeSource);
  const replayActive = useReplayStore((s) => s.status === 'active');
  return activeSource !== 'mt5' && !replayActive;
}

interface PaperTradingStore {
  account: LivePaperAccount;
  realizedDayPnl: number;
  notice: string | null;
  error: string | null;
  placeOrder: (params: OrderOpenParams) => void;
  previewProtection: (id: string, field: 'sl' | 'tp', price: number) => void;
  commitProtection: (id: string, sl: number, tp: number) => void;
  moveToBreakeven: (id: string) => void;
  closePosition: (id: string, markPrice?: number, fraction?: number) => void;
  cancelPendingOrder: (id: string) => void;
  processTick: (tick: Quote) => void;
  applyAccountBatch: (account: LivePaperAccount, notice: string | null) => void;
  resetAccount: (initialCapital?: number) => void;
  clearMessages: () => void;
}

const initialAccount = loadPersistedPaperAccount();

export const usePaperTradingStore = create<PaperTradingStore>((set, get) => ({
  account: initialAccount,
  realizedDayPnl: computeTodayRealizedPnl(initialAccount.history),
  notice: null,
  error: null,

  placeOrder: (params) => {
    const s = get();
    const ws = useWorkspaceStore.getState();
    const spec = getSymbolSpec(params.symbol);
    const live = tickBus.getLatest(params.symbol);
    const spread = live?.spreadPips ?? 0;
    const floating = computePaperFloatingPnl(s.account.positions, (sym) => tickBus.getLatest(sym), getSymbolSpec);
    const liveEq = s.account.balance + floating;
    const ddCheck = checkDailyDdLockoutGuard(
      s.account.balance, liveEq, s.realizedDayPnl, s.account.positions, ws.riskGuards.maxDailyDrawdownPct, 'paper',
    );
    const effectiveDdPct = ddCheck.overridden ? 0 : ddCheck.ddPct;
    const shieldBlocked = checkPropShieldOrderGuard({ symbol: params.symbol, history: s.account.history, isPaper: true }).blockedReason;
    const blocked = ddCheck.reason ?? shieldBlocked ?? checkPreTradeChecklistGuard() ?? checkRiskGuards(params.lots, spread, effectiveDdPct, ws.riskGuards);
    if (blocked) {
      set({ error: blocked, notice: null });
      ws.appendBridgeLog('WARN', `Paper risk guard blocked order: ${blocked}`);
      return;
    }

    const orderType = params.orderType ?? 'MARKET';
    const res = placeLivePaperOrder(
      s.account,
      { symbol: params.symbol, side: params.side, orderType, lots: params.lots, entry: params.entry, sl: params.sl ?? 0, tp: params.tp ?? 0 },
      live ? { bid: live.bid, ask: live.ask, mid: live.mid } : null,
      spec,
      utcIsoTimestamp(),
    );
    if (res.error) { set({ error: res.error, notice: null }); return; }

    resetChecklistAfterOrder();
    savePersistedPaperAccount(res.account);
    const notice = res.filled
      ? `PAPER Filled ${res.filled.side} ${res.filled.lots.toFixed(2)} ${res.filled.symbol} @ ${res.filled.entry.toFixed(spec.precision)}`
      : res.pending
        ? `PAPER Placed ${res.pending.side} ${res.pending.orderType} @ ${res.pending.price.toFixed(spec.precision)}`
        : null;
    set({ account: res.account, notice, error: null });
    if (notice) ws.appendBridgeLog(res.filled ? 'FILL' : 'INFO', notice);
  },

  previewProtection: (id, field, price) =>
    set((s) => ({
      account: {
        ...s.account,
        positions: s.account.positions.map((p) => (p.id === id ? { ...p, [field]: price } : p)),
      },
    })),

  commitProtection: (id, sl, tp) => {
    const s = get();
    const pos = s.account.positions.find((p) => p.id === id);
    if (!pos) return;
    const spec = getSymbolSpec(pos.symbol);
    const next = modifyLivePaperPosition(s.account, id, sl, tp, spec);
    savePersistedPaperAccount(next);
    const slTxt = sl > 0 ? sl.toFixed(spec.precision) : 'OFF';
    const tpTxt = tp > 0 ? tp.toFixed(spec.precision) : 'OFF';
    set({ account: next, notice: `PAPER Updated ${pos.symbol} SL ${slTxt} · TP ${tpTxt}`, error: null });
    useWorkspaceStore.getState().appendBridgeLog('INFO', `PAPER modified ${pos.symbol} #${id} · SL ${slTxt} · TP ${tpTxt}`);
  },

  moveToBreakeven: (id) => {
    const pos = get().account.positions.find((p) => p.id === id);
    if (pos) get().commitProtection(id, pos.entry, pos.tp);
  },

  closePosition: (id, markPrice, fraction = 1) => {
    const s = get();
    const pos = s.account.positions.find((p) => p.id === id);
    if (!pos) return;
    const spec = getSymbolSpec(pos.symbol);
    const live = tickBus.getLatest(pos.symbol);
    const exitPx = live
      ? (pos.side === 'LONG' ? live.bid : live.ask)
      : (markPrice && markPrice > 0 ? markPrice : pos.entry);
    const res = closeLivePaperPosition(s.account, id, exitPx, fraction, spec, utcIsoTimestamp());
    if (!res.closedRecord) return;
    savePersistedPaperAccount(res.account);
    const msg = `PAPER Closed ${res.closedRecord.lots.toFixed(2)} ${pos.symbol} (${formatSignedMoney(res.closedRecord.realizedPnl)})`;
    set({ account: res.account, realizedDayPnl: computeTodayRealizedPnl(res.account.history), notice: msg, error: null });
    useWorkspaceStore.getState().appendBridgeLog('FILL', msg);
  },

  cancelPendingOrder: (id) => {
    const s = get();
    const target = s.account.pendingOrders.find((o) => o.id === id);
    if (!target) return;
    const next = cancelLivePaperOrder(s.account, id);
    savePersistedPaperAccount(next);
    set({ account: next, notice: `PAPER Cancelled ${target.symbol} ${target.orderType}`, error: null });
    useWorkspaceStore.getState().appendBridgeLog('INFO', `PAPER cancelled pending order #${id} (${target.symbol})`);
  },

  processTick: (tick) => {
    const s = get();
    const spec = getSymbolSpec(tick.symbol);
    const res = evaluateLivePaperTick(s.account, tick.symbol, tick.bid, tick.ask, spec, utcIsoTimestamp());
    if (!res.changed) return;
    savePersistedPaperAccount(res.account);
    const last = res.events[res.events.length - 1];
    const notice = last
      ? last.kind === 'pending-fill'
        ? `PAPER Triggered ${last.side} ${last.lots.toFixed(2)} ${last.symbol} @ ${last.price.toFixed(spec.precision)}`
        : `PAPER ${last.kind === 'tp-hit' ? 'TP' : 'SL'} hit on ${last.symbol} (${formatSignedMoney(last.pnl ?? 0)})`
      : s.notice;
    set({ account: res.account, realizedDayPnl: computeTodayRealizedPnl(res.account.history), notice, error: null });
    const ws = useWorkspaceStore.getState();
    for (const ev of res.events) {
      const txt = ev.kind === 'pending-fill'
        ? `PAPER triggered ${ev.side} ${ev.lots.toFixed(2)} ${ev.symbol} @ ${ev.price.toFixed(spec.precision)}`
        : `PAPER ${ev.kind === 'tp-hit' ? 'TP' : 'SL'} hit ${ev.symbol} @ ${ev.price.toFixed(spec.precision)} (${formatSignedMoney(ev.pnl ?? 0)})`;
      ws.appendBridgeLog('FILL', txt);
    }
  },

  applyAccountBatch: (account, notice) => {
    savePersistedPaperAccount(account);
    set({
      account,
      realizedDayPnl: computeTodayRealizedPnl(account.history),
      notice,
      error: null,
    });
  },

  resetAccount: (initialCapital) => {
    const nextCap = initialCapital ?? get().account.initialCapital;
    const fresh = createLivePaperAccount(nextCap);
    savePersistedPaperAccount(fresh);
    useDdLockoutStore.getState().resetDailyState('paper');
    set({ account: fresh, realizedDayPnl: 0, notice: `Paper account reset to $${fresh.initialCapital.toLocaleString()}`, error: null });
    useWorkspaceStore.getState().appendBridgeLog('INFO', `PAPER account reset ($${fresh.initialCapital.toLocaleString()})`);
  },

  clearMessages: () => set({ notice: null, error: null }),
}));

if (import.meta.hot) import.meta.hot.dispose(() => window.location.reload());

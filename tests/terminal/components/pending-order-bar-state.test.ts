import { beforeEach, describe, expect, it } from 'vitest';
import { getSymbolSpec } from '@/constants/symbols';
import {
  computePendingOrderRr,
  computePendingSpawnPrice,
  usePendingOrderBarStore,
  validatePendingOrderDraft,
} from '@/components/features/chart/pending-order-bar-state';
import { modifyPaperOrder } from '@/lib/backtest/replay-broker-engine';
type PaperAccountState = Parameters<typeof modifyPaperOrder>[0];

const GOLD = getSymbolSpec('GOLD');
const QUOTE = { bid: 3600.0, ask: 3600.4 };

describe('pending-order-bar-state validation, spawn math, and store', () => {
  beforeEach(() => {
    usePendingOrderBarStore.getState().clear();
  });

  it('validates BUY/SELL LIMIT & STOP trigger prices against live Bid/Ask', () => {
    expect(validatePendingOrderDraft({ side: 'LONG', orderType: 'LIMIT' }, 3590, 3580, 3620, QUOTE)).toBeNull();
    expect(validatePendingOrderDraft({ side: 'LONG', orderType: 'LIMIT' }, 3601, 3580, 3620, QUOTE)).toMatch(/below Ask/i);

    expect(validatePendingOrderDraft({ side: 'SHORT', orderType: 'LIMIT' }, 3610, 3620, 3585, QUOTE)).toBeNull();
    expect(validatePendingOrderDraft({ side: 'SHORT', orderType: 'LIMIT' }, 3599, 3620, 3585, QUOTE)).toMatch(/above Bid/i);

    expect(validatePendingOrderDraft({ side: 'LONG', orderType: 'STOP' }, 3610, 3600, 3630, QUOTE)).toBeNull();
    expect(validatePendingOrderDraft({ side: 'LONG', orderType: 'STOP' }, 3600, 3590, 3630, QUOTE)).toMatch(/above Ask/i);

    expect(validatePendingOrderDraft({ side: 'SHORT', orderType: 'STOP' }, 3590, 3600, 3570, QUOTE)).toBeNull();
    expect(validatePendingOrderDraft({ side: 'SHORT', orderType: 'STOP' }, 3601, 3610, 3570, QUOTE)).toMatch(/below Bid/i);
  });

  it('validates SL and TP strictly relative to the pending trigger price', () => {
    expect(validatePendingOrderDraft({ side: 'LONG', orderType: 'LIMIT' }, 3590, 3592, 0, QUOTE)).toMatch(/SL must stay below trigger/i);
    expect(validatePendingOrderDraft({ side: 'LONG', orderType: 'LIMIT' }, 3590, 0, 3588, QUOTE)).toMatch(/TP must stay above trigger/i);
    expect(validatePendingOrderDraft({ side: 'SHORT', orderType: 'LIMIT' }, 3610, 3608, 0, QUOTE)).toMatch(/SL must stay above trigger/i);
    expect(validatePendingOrderDraft({ side: 'SHORT', orderType: 'LIMIT' }, 3610, 0, 3612, QUOTE)).toMatch(/TP must stay below trigger/i);
  });

  it('spawns visible valid SL/TP anchored around the staged trigger price and computes R:R', () => {
    const visible = { from: 3560, to: 3640 };
    const slLong = computePendingSpawnPrice({ side: 'LONG' }, 3590, 'sl', visible, GOLD);
    const tpLong = computePendingSpawnPrice({ side: 'LONG' }, 3590, 'tp', visible, GOLD);
    expect(slLong).toBeLessThan(3590);
    expect(tpLong).toBeGreaterThan(3590);
    expect(slLong).toBeGreaterThan(visible.from);
    expect(tpLong).toBeLessThan(visible.to);

    const rr = computePendingOrderRr('LONG', 3590, 3580, 3615);
    expect(rr).toBeCloseTo(2.5, 4);
    expect(computePendingOrderRr('LONG', 3590, 3595, 3615)).toBeNull();
  });

  it('tracks draft price/SL/TP edits and resets cleanly on reselect or resetDraft', () => {
    const store = usePendingOrderBarStore.getState();
    store.select('ord-1');
    store.setDraftField('price', 3588.5);
    store.setDraftField('sl', 3578.0);
    store.setDraftField('tp', 3618.0);
    expect(usePendingOrderBarStore.getState().draftPrice).toBe(3588.5);
    expect(usePendingOrderBarStore.getState().draftSl).toBe(3578.0);
    expect(usePendingOrderBarStore.getState().draftTp).toBe(3618.0);

    usePendingOrderBarStore.getState().resetDraft();
    expect(usePendingOrderBarStore.getState().draftPrice).toBeNull();
    expect(usePendingOrderBarStore.getState().selectedId).toBe('ord-1');

    usePendingOrderBarStore.getState().select('ord-2');
    expect(usePendingOrderBarStore.getState().selectedId).toBe('ord-2');
  });

  it('modifies Replay pending order price, SL, and TP cleanly', () => {
    const acc: PaperAccountState = {
      initialCapital: 10_000, balance: 10_000, equity: 10_000, realizedPnl: 0,
      totalCommission: 0, peakEquity: 10_000, nextSeq: 2, positions: [], closedTrades: [], equityCurve: [],
      pendingOrders: [{
        id: 'sim-ord-1', symbol: 'GOLD', side: 'LONG', orderType: 'LIMIT', lots: 0.2,
        price: 3590, sl: 0, tp: 0, createdAtUtc: '2026-12-29T12:00:00Z',
      }],
    };
    const next = modifyPaperOrder(acc, 'sim-ord-1', 3585.25, 3575.5, 3615.75, GOLD);
    expect(next.pendingOrders[0].price).toBe(3585.25);
    expect(next.pendingOrders[0].sl).toBe(3575.5);
    expect(next.pendingOrders[0].tp).toBe(3615.75);
  });
});

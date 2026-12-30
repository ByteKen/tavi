import { beforeEach, describe, expect, it } from 'vitest';
import { isStageOrderTicketShortcut } from '@/components/features/terminal/terminal-shortcuts-utils';
import { getSymbolSpec } from '@/constants/symbols';
import {
  buildChartPriceOrderPreset,
  formatDirectChartOrderLabel,
  resolveChartOrderOptions,
} from '@/lib/risk/chart-order-level-utils';
import {
  getLatestChartCrosshairPrice,
  publishChartCrosshairPrice,
  subscribeChartCrosshairPrice,
  useChartOrderStageStore,
} from '@/stores/chart-order-stage-state';
import { executeChartPendingOrder } from '@/stores/chart-quick-order-action';
import { useDataSourceStore } from '@/stores/data-source-state';
import { usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

const GOLD = getSymbolSpec('GOLD');

describe('chart-order-level-utils & TradingView flow', () => {
  beforeEach(() => {
    useReplayStore.getState().exitReplay();
    useDataSourceStore.setState((s) => ({ config: { ...s.config, activeSource: 'oanda' } }));
    useWorkspaceStore.setState((s) => ({ riskGuards: { ...s.riskGuards, requireConfirmation: false } }));
    usePaperTradingStore.getState().resetAccount(10_000);
  });

  it('resolves Buy Limit and Sell Stop below Bid with TradingView-style labels', () => {
    const res = resolveChartOrderOptions(3611.284, 3617.5, 3617.8, GOLD);
    expect(res.relation).toBe('below');
    expect(res.canPlaceDirect).toBe(true);
    expect(res.price).toBe(3611.28);
    expect(res.options.map((o) => `${o.side}:${o.orderType}`)).toEqual(['LONG:LIMIT', 'SHORT:STOP']);
    expect(formatDirectChartOrderLabel(res.options[0], 0.27, 'GOLD', res.priceText)).toBe('Buy 0.27 GOLD @ 3,611.28 limit');
    expect(formatDirectChartOrderLabel(res.options[1], 1, 'GOLD', res.priceText)).toBe('Sell 1 GOLD @ 3,611.28 stop');
  });

  it('resolves Sell Limit and Buy Stop above Ask', () => {
    const res = resolveChartOrderOptions(3624.65, 3617.5, 3617.8, GOLD);
    expect(res.relation).toBe('above');
    expect(res.canPlaceDirect).toBe(true);
    expect(res.options.map((o) => `${o.side}:${o.orderType}`)).toEqual(['SHORT:LIMIT', 'LONG:STOP']);
    expect(formatDirectChartOrderLabel(res.options[0], 1, 'GOLD', res.priceText)).toBe('Sell 1 GOLD @ 3,624.65 limit');
    expect(formatDirectChartOrderLabel(res.options[1], 1, 'GOLD', res.priceText)).toBe('Buy 1 GOLD @ 3,624.65 stop');
  });

  it('disables direct placement inside the spread while keeping ticket preset staging', () => {
    const spread = resolveChartOrderOptions(3617.65, 3617.5, 3617.8, GOLD);
    expect(spread.relation).toBe('spread');
    expect(spread.canPlaceDirect).toBe(false);

    const preset = buildChartPriceOrderPreset({
      symbol: 'GOLD', price: 3611.284, side: 'LONG', orderType: 'LIMIT', lots: 1, precision: GOLD.precision,
    });
    expect(preset).toEqual({
      symbol: 'GOLD', side: 'LONG', orderType: 'LIMIT', entry: 3611.28, sl: 0, tp: 0, lots: 1, riskPct: null,
    });
  });

  it('matches Shift+T exclusively for auto-filling the Execution ticket from chart', () => {
    expect(isStageOrderTicketShortcut({ code: 'KeyT', shiftKey: true, altKey: false, ctrlKey: false, metaKey: false })).toBe(true);
    expect(isStageOrderTicketShortcut({ code: 'KeyT', shiftKey: false, altKey: true, ctrlKey: false, metaKey: false })).toBe(false);
    expect(isStageOrderTicketShortcut({ code: 'KeyT', shiftKey: true, altKey: false, ctrlKey: true, metaKey: false })).toBe(false);
  });

  it('places direct pending orders in Paper mode and commits crosshair price picks cleanly', () => {
    const received: number[] = [];
    const unsub = subscribeChartCrosshairPrice((snap) => { if (snap) received.push(snap.price); });
    publishChartCrosshairPrice({ symbol: 'GOLD', price: 3613.33, y: 140, paneHeight: 500, axisWidth: 64 });
    expect(getLatestChartCrosshairPrice()?.price).toBe(3613.33);
    expect(received).toEqual([3613.33]);
    unsub();
    publishChartCrosshairPrice(null);

    const st = useChartOrderStageStore.getState();
    st.startPickPrice('GOLD', 'LIMIT');
    expect(useChartOrderStageStore.getState().pickTarget).toEqual({ symbol: 'GOLD', orderType: 'LIMIT' });
    useChartOrderStageStore.getState().commitPickedPrice('GOLD', 3609.75);
    expect(useChartOrderStageStore.getState().pickTarget).toBeNull();
    expect(useChartOrderStageStore.getState().pickedPrice?.price).toBe(3609.75);
    useChartOrderStageStore.getState().clearPickedPrice();

    executeChartPendingOrder({ symbol: 'GOLD', side: 'SHORT', orderType: 'LIMIT', price: 3624.65, lots: 0.27, precision: 2 });
    const pending = usePaperTradingStore.getState().account.pendingOrders;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ symbol: 'GOLD', side: 'SHORT', orderType: 'LIMIT', price: 3624.65, lots: 0.27 });
  });
});

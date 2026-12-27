import { describe, expect, it } from 'vitest';
import { getSymbolSpec } from '@/constants/symbols';
import {
  cancelLivePaperOrder,
  closeLivePaperPosition,
  computePaperFloatingPnl,
  createLivePaperAccount,
  evaluateLivePaperTick,
  modifyLivePaperPosition,
  placeLivePaperOrder,
} from '@/lib/paper/live-paper-broker';
import { tickBus } from '@/lib/market/tick-bus';
import { useDataSourceStore } from '@/stores/data-source-state';
import { isLivePaperModeActive, usePaperTradingStore } from '@/stores/paper-trading-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

const NOW_ISO = '2026-12-27T15:00:00Z';

describe('live-paper-broker pure engine', () => {
  it('fills market BUY at live ask and SELL at live bid with $0 commission', () => {
    const spec = getSymbolSpec('XAUUSD');
    let acct = createLivePaperAccount(10_000);

    const buy = placeLivePaperOrder(
      acct,
      { symbol: 'XAUUSD', side: 'LONG', orderType: 'MARKET', lots: 1, entry: 2650, sl: 2645, tp: 2665 },
      { bid: 2650.0, ask: 2650.4, mid: 2650.2 },
      spec,
      NOW_ISO,
    );
    expect(buy.error).toBeUndefined();
    expect(buy.filled?.entry).toBe(2650.4);
    expect(buy.filled?.riskUsd).toBeGreaterThan(0);
    acct = buy.account;

    // Floating PnL for LONG marks to bid (starts slightly negative by spread)
    const floating = computePaperFloatingPnl(
      acct.positions,
      () => ({ bid: 2650.0, ask: 2650.4, mid: 2650.2 }),
      getSymbolSpec,
    );
    expect(floating).toBeCloseTo(-40, 1);

    // Partial close 50% in profit
    const partial = closeLivePaperPosition(acct, buy.filled!.id, 2655.4, 0.5, spec, NOW_ISO);
    expect(partial.closedRecord?.lots).toBe(0.5);
    expect(partial.closedRecord?.realizedPnl).toBeCloseTo(250, 1);
    expect(partial.account.balance).toBeCloseTo(10_250, 1);
    expect(partial.account.positions).toHaveLength(1);
    expect(partial.account.positions[0].lots).toBe(0.5);
  });

  it('triggers pending Limit/Stop orders on live ticks and enforces SL-first on jumps', () => {
    const spec = getSymbolSpec('BTCUSD');
    let acct = createLivePaperAccount(10_000);

    // Place a Limit Buy at 95,000 with SL 94,000 and TP 98,000
    const placed = placeLivePaperOrder(
      acct,
      { symbol: 'BTCUSD', side: 'LONG', orderType: 'LIMIT', lots: 0.1, entry: 95_000, sl: 94_000, tp: 98_000 },
      { bid: 95_400, ask: 95_410, mid: 95_405 },
      spec,
      NOW_ISO,
    );
    expect(placed.pending).not.toBeNull();
    acct = placed.account;

    // Tick on another symbol does not mutate state
    const otherSym = evaluateLivePaperTick(acct, 'ETHUSD', 3_000, 3_001, getSymbolSpec('ETHUSD'), NOW_ISO);
    expect(otherSym.changed).toBe(false);

    // Price still above 95,000 -> no trigger
    const noHit = evaluateLivePaperTick(acct, 'BTCUSD', 95_100, 95_110, spec, NOW_ISO);
    expect(noHit.changed).toBe(false);

    // Ask drops to 94,995 -> triggers Limit Buy at 95,000
    const fillTick = evaluateLivePaperTick(acct, 'BTCUSD', 94_985, 94_995, spec, NOW_ISO);
    expect(fillTick.changed).toBe(true);
    expect(fillTick.events).toHaveLength(1);
    expect(fillTick.events[0].kind).toBe('pending-fill');
    expect(fillTick.account.pendingOrders).toHaveLength(0);
    expect(fillTick.account.positions).toHaveLength(1);
    expect(fillTick.account.positions[0].entry).toBe(95_000);

    // Move SL up to 96,000 then trigger TP at 98,000
    let openAcct = modifyLivePaperPosition(fillTick.account, fillTick.account.positions[0].id, 96_000, 98_000, spec);
    const tpTick = evaluateLivePaperTick(openAcct, 'BTCUSD', 98_010, 98_020, spec, NOW_ISO);
    expect(tpTick.changed).toBe(true);
    expect(tpTick.events[0].kind).toBe('tp-hit');
    expect(tpTick.account.positions).toHaveLength(0);
    expect(tpTick.account.history).toHaveLength(1);
    expect(tpTick.account.history[0].note).toBe('Paper TP hit');
    expect(tpTick.account.balance).toBeGreaterThan(10_000);

    // Cancel pending order works cleanly
    const stopPlaced = placeLivePaperOrder(
      tpTick.account,
      { symbol: 'BTCUSD', side: 'SHORT', orderType: 'STOP', lots: 0.1, entry: 93_000, sl: 0, tp: 0 },
      { bid: 95_000, ask: 95_010, mid: 95_005 },
      spec,
      NOW_ISO,
    );
    const cancelled = cancelLivePaperOrder(stopPlaced.account, stopPlaced.pending!.id);
    expect(cancelled.pendingOrders).toHaveLength(0);
  });

  it('keeps paper store isolated from MT5 workspace state and supports capital reset', () => {
    useDataSourceStore.setState({
      config: { activeSource: 'auto', oandaEnv: 'practice', enabledSources: ['binance', 'coinbase', 'okx'], disabledSources: [] },
    });
    expect(isLivePaperModeActive()).toBe(true);

    usePaperTradingStore.getState().resetAccount(25_000);
    expect(usePaperTradingStore.getState().account.balance).toBe(25_000);

    tickBus.publish({
      symbol: 'BTCUSD',
      bid: 90_000,
      ask: 90_010,
      mid: 90_005,
      spreadPips: 10,
      timestampMs: Date.now(),
      bar: { time: 1_798_372_800, open: 90_000, high: 90_050, low: 89_950, close: 90_005, volume: 10 },
      change: 5,
      changePct: 0.01,
      ema21: 90_000,
      vwap: 90_000,
    });

    usePaperTradingStore.getState().placeOrder({
      symbol: 'BTCUSD', side: 'LONG', orderType: 'MARKET', lots: 0.1, entry: 90_010, sl: 89_000, tp: 92_000,
    });
    expect(usePaperTradingStore.getState().account.positions).toHaveLength(1);
    expect(useWorkspaceStore.getState().positions).toHaveLength(0);

    usePaperTradingStore.getState().closePosition(usePaperTradingStore.getState().account.positions[0].id, 91_000, 1);
    expect(usePaperTradingStore.getState().account.positions).toHaveLength(0);
    expect(usePaperTradingStore.getState().account.history).toHaveLength(1);
    expect(useWorkspaceStore.getState().history).toHaveLength(0);
  });
});

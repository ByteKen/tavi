import { describe, expect, it } from 'vitest';
import {
  CLEAN_EXECUTION_TAG,
  coalesceClosedDealsForPrompt,
  computeJournalEdgeSummary,
  filterJournalEntriesForScope,
  toggleExecutionTag,
} from '@/lib/history/journal-edge-utils';
import type { JournalEntry, TradeHistoryRecord } from '@/lib/drawings/drawing.types';

const TRADE_1: TradeHistoryRecord = {
  id: 'mt5-101', symbol: 'XAUUSD', side: 'LONG', lots: 0.5, entry: 3600, exit: 3612,
  realizedPnl: 600, rMultiple: 2.0, closedAtUtc: '2026-12-28T13:30:00Z',
};
const TRADE_2: TradeHistoryRecord = {
  id: 'mt5-102', symbol: 'XAUUSD', side: 'SHORT', lots: 0.5, entry: 3620, exit: 3625,
  realizedPnl: -250, rMultiple: -1.0, closedAtUtc: '2026-12-28T15:00:00Z',
};
const TRADE_3: TradeHistoryRecord = {
  id: 'mt5-103', symbol: 'XAUUSD', side: 'LONG', lots: 0.5, entry: 3610, exit: 3606,
  realizedPnl: -200, rMultiple: -0.8, closedAtUtc: '2026-12-28T16:00:00Z',
};

function mkEntry(partial: Partial<JournalEntry>): JournalEntry {
  return {
    id: `jrn-${Math.random()}`,
    symbol: 'XAUUSD',
    timeframe: '15m',
    tag: 'OB Retest',
    grade: 'A',
    bias: 'BULLISH',
    note: 'Executed plan',
    pinnedDrawings: 1,
    createdAtUtc: '2026-12-28T13:35:00Z',
    ...partial,
  };
}

describe('journal-edge-utils', () => {
  it('toggles Clean Execution exclusively against mistake tags', () => {
    expect(toggleExecutionTag([], CLEAN_EXECUTION_TAG)).toEqual([CLEAN_EXECUTION_TAG]);
    expect(toggleExecutionTag([CLEAN_EXECUTION_TAG], 'FOMO')).toEqual(['FOMO']);
    expect(toggleExecutionTag(['FOMO'], 'Moved SL')).toEqual(['FOMO', 'Moved SL']);
    expect(toggleExecutionTag(['FOMO', 'Moved SL'], CLEAN_EXECUTION_TAG)).toEqual([CLEAN_EXECUTION_TAG]);
    expect(toggleExecutionTag([CLEAN_EXECUTION_TAG], CLEAN_EXECUTION_TAG)).toEqual([]);
  });

  it('aggregates setup expectancy and mistake cost without double-counting multi-mistake trades', () => {
    const entries: JournalEntry[] = [
      mkEntry({ id: 'j1', tradeId: 'mt5-101', setupTag: 'OB Retest', mistakeTags: [CLEAN_EXECUTION_TAG] }),
      mkEntry({ id: 'j2', tradeId: 'mt5-102', setupTag: 'Breakout', mistakeTags: ['FOMO', 'Moved SL'] }),
      mkEntry({ id: 'j3', tradeId: 'mt5-103', setupTag: 'OB Retest', mistakeTags: ['FOMO'] }),
    ];

    const report = computeJournalEdgeSummary(entries, [TRADE_1, TRADE_2, TRADE_3]);
    expect(report.taggedCount).toBe(3);
    expect(report.linkedPnlCount).toBe(3);

    expect(report.clean.count).toBe(1);
    expect(report.clean.netPnl).toBe(600);
    expect(report.clean.winRatePct).toBe(100);
    expect(report.clean.avgR).toBe(2);

    // Total mistake trades = 2 (-250 and -200 = -450), NOT double-counted for j2 having 2 mistake tags
    expect(report.mistakeTrades.count).toBe(2);
    expect(report.mistakeTrades.netPnl).toBe(-450);
    expect(report.mistakeTrades.avoidableLossUsd).toBe(450);

    // Setup breakdown sorted by net P&L desc
    expect(report.setups[0].tag).toBe('OB Retest');
    expect(report.setups[0].netPnl).toBe(400);
    expect(report.setups[0].winRatePct).toBe(50);
    expect(report.setups[1].tag).toBe('Breakout');
    expect(report.setups[1].netPnl).toBe(-250);

    // Mistake breakdown sorted by worst net P&L first
    expect(report.mistakes[0].tag).toBe('FOMO');
    expect(report.mistakes[0].count).toBe(2);
    expect(report.mistakes[0].netPnl).toBe(-450);
    expect(report.mistakes[1].tag).toBe('Moved SL');
    expect(report.mistakes[1].netPnl).toBe(-250);
  });

  it('handles unlinked legacy journal entries and snapshot realizedPnl fallbacks cleanly', () => {
    const legacy = mkEntry({ id: 'legacy-1', tag: 'FVG Fill', outcome: 'WIN' });
    const archived = mkEntry({
      id: 'arch-1', tradeId: 'old-deal', setupTag: 'FVG Fill',
      mistakeTags: ['Early Exit'], realizedPnl: -85, rMultiple: -0.5,
    });

    const report = computeJournalEdgeSummary([legacy, archived], []);
    expect(report.taggedCount).toBe(2);
    expect(report.linkedPnlCount).toBe(1);
    expect(report.setups[0].tag).toBe('FVG Fill');
    expect(report.setups[0].wins).toBe(1);
    expect(report.setups[0].losses).toBe(1);
    expect(report.setups[0].netPnl).toBe(-85);
    expect(report.setups[0].expectancy).toBe(-85);
    expect(report.mistakes[0].tag).toBe('Early Exit');
    expect(report.mistakes[0].lossTotalUsd).toBe(85);
  });

  it('scopes journal entries by symbol and calendar month and coalesces burst layer closes', () => {
    const entries = [
      mkEntry({ id: 'a', symbol: 'XAUUSD', createdAtUtc: '2026-12-15T10:00:00Z' }),
      mkEntry({ id: 'b', symbol: 'EURUSD', createdAtUtc: '2026-12-15T10:00:00Z' }),
      mkEntry({ id: 'c', symbol: 'XAUUSD', createdAtUtc: '2026-11-20T10:00:00Z' }),
    ];
    expect(filterJournalEntriesForScope(entries, { symbolFilter: 'XAUUSD', scope: 'month', year: 2026, monthIndex: 11 }).map((e) => e.id)).toEqual(['a']);
    expect(filterJournalEntriesForScope(entries, { symbolFilter: 'ALL', scope: 'all', year: 2026, monthIndex: 11 }).length).toBe(3);

    const grouped = coalesceClosedDealsForPrompt([
      { ...TRADE_1, entry: 3600, exit: 3612, openedAtUtc: '2026-12-28T13:10:00Z' },
      { ...TRADE_1, id: 'mt5-101b', lots: 0.25, entry: 3603, exit: 3615, realizedPnl: 300, rMultiple: 2.0, openedAtUtc: '2026-12-28T13:15:00Z', closedAtUtc: '2026-12-28T13:32:00Z' },
      TRADE_2,
    ]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].layerCount).toBe(2);
    expect(grouped[0].totalLots).toBeCloseTo(0.75);
    expect(grouped[0].totalPnl).toBe(900);
    expect(grouped[0].plotDeal.realizedPnl).toBe(900);
    expect(grouped[0].plotDeal.entry).toBeCloseTo(3601, 2);
    expect(grouped[0].plotDeal.exit).toBeCloseTo(3613, 2);
    expect(grouped[0].plotDeal.openedAtUtc).toBe('2026-12-28T13:10:00Z');
    expect(grouped[0].plotDeal.closedAtUtc).toBe('2026-12-28T13:32:00Z');
  });
});

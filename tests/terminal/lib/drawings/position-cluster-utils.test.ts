import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSymbolSpec } from '@/constants/symbols';
import { mt5Client } from '@/lib/bridge/mt5-client';
import {
  capVisiblePillsForViewport,
  clusterPositionsForChart,
} from '@/lib/drawings/position-cluster-utils';
import { buildPositionBadgeInputs } from '@/lib/drawings/position-line-badge-utils';
import { computeClusterLineMetrics, groupBlotterPositions } from '@/lib/risk/position-group-utils';
import { calculatePositionPnl } from '@/lib/risk/risk-utils';
import { useDataSourceStore } from '@/stores/data-source-state';
import { usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { executeClusterClose, executeClusterModifyProtection } from '@/stores/workspace-cluster-actions';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { Position } from '@/lib/market/market.types';

const GOLD = getSymbolSpec('GOLD');

function makeGoldLayers(): Position[] {
  const list: Position[] = [];
  // 28 tightly layered SELLs around 3606.50 - 3608.50 (reproducing the 37-layer GOLD chart)
  for (let i = 0; i < 28; i++) {
    list.push({
      id: `s-top-${i}`,
      symbol: 'GOLD',
      side: 'SHORT',
      lots: 1.0,
      entry: Number((3606.5 + (i % 5) * 0.4).toFixed(2)),
      sl: 0,
      tp: i % 2 === 0 ? 3580 : 0,
      riskUsd: 0,
      openedAtUtc: '2026-12-29T07:00:00Z',
    });
  }
  // 9 earlier SELL layers down around 3585 - 3588
  for (let i = 0; i < 9; i++) {
    list.push({
      id: `s-low-${i}`,
      symbol: 'GOLD',
      side: 'SHORT',
      lots: 1.0,
      entry: Number((3585.5 + (i % 3) * 0.8).toFixed(2)),
      sl: 0,
      tp: 0,
      riskUsd: 0,
      openedAtUtc: '2026-12-29T06:00:00Z',
    });
  }
  return list;
}

describe('position-cluster-utils & blotter grouping', () => {
  it('collapses 37 tightly layered GOLD trades into 2 proximity clusters with exact aggregate PnL', () => {
    const layers = makeGoldLayers();
    const inputs = buildPositionBadgeInputs(layers, 'GOLD', null, null, null, null);
    // 10px per $1 -> top cluster spans ~16px, bottom cluster spans ~16px, gap ~180px
    const priceToY = (p: number) => (3620 - p) * 10;

    const clusters = clusterPositionsForChart(inputs, priceToY, 'auto', {
      selectedIds: [],
      hoveredIds: [],
      draftSl: null,
      draftTp: null,
    });

    expect(clusters).toHaveLength(2);
    expect(clusters.map((c) => c.count).sort((a, b) => a - b)).toEqual([9, 28]);

    // Verify O(1) cluster aggregate PnL matches exact sum of all 37 individual layers
    const mark = 3608.55;
    const exactSum = layers.reduce((acc, p) => acc + calculatePositionPnl(p, mark, GOLD), 0);
    const clusterSum = clusters.reduce((acc, c) => acc + computeClusterLineMetrics(c, mark, GOLD).pnlUsd, 0);
    expect(clusterSum).toBeCloseTo(exactSum, 4);
  });

  it('auto-promotes wide grids (> maxClusters) to Net-by-Side (at most 1 BUY + 1 SELL)', () => {
    const grid: Position[] = [];
    for (let i = 0; i < 10; i++) {
      grid.push({
        id: `g-${i}`,
        symbol: 'GOLD',
        side: i < 8 ? 'SHORT' : 'LONG',
        lots: 0.5,
        entry: 3500 + i * 10,
        sl: 0,
        tp: 0,
        riskUsd: 0,
        openedAtUtc: '2026-12-29T07:00:00Z',
      });
    }
    const inputs = buildPositionBadgeInputs(grid, 'GOLD', null, null, null, null);
    const priceToY = (p: number) => (3620 - p) * 5; // 50px apart (> 28px mergePx), 10 distinct levels > 6

    const clusters = clusterPositionsForChart(inputs, priceToY, 'auto', {
      selectedIds: [], hoveredIds: [], draftSl: null, draftTp: null,
    });

    expect(clusters).toHaveLength(2);
    expect(clusters.find((c) => c.side === 'SHORT')?.count).toBe(8);
    expect(clusters.find((c) => c.side === 'LONG')?.count).toBe(2);
  });

  it('isolates a single drilled-in ticket while keeping remaining layers clustered', () => {
    const layers = makeGoldLayers();
    const inputs = buildPositionBadgeInputs(layers, 'GOLD', null, null, null, null);
    const priceToY = (p: number) => (3620 - p) * 1; // zoomed out -> normally 1 net cluster

    const clusters = clusterPositionsForChart(inputs, priceToY, 'auto', {
      selectedIds: ['s-top-3'],
      hoveredIds: [],
      draftSl: 3615,
      draftTp: null,
    });

    expect(clusters).toHaveLength(2);
    const focused = clusters.find((c) => c.clusterId === 's-top-3')!;
    const rest = clusters.find((c) => c.clusterId !== 's-top-3')!;
    expect(focused.count).toBe(1);
    expect(focused.selected).toBe(true);
    expect(focused.slStaged).toBe(true);
    expect(focused.effectiveSl).toBe(3615);
    expect(rest.count).toBe(36);
    expect(rest.selected).toBe(false);
  });

  it('caps visible pills to viewport height and prioritizes selected pills without clipping', () => {
    const pills = Array.from({ length: 37 }, (_, i) => ({
      id: `p-${i}`,
      rawY: 20 + i * 10,
      priority: i === 35 ? 3 : 1,
    }));
    // Height 260px, spacing 27px -> fits 10 slots -> keeps 9 + reserves 1 slot for overflow badge
    const res = capVisiblePillsForViewport(pills, 24, 14, 274, 3);
    expect(res.visible).toHaveLength(9);
    expect(res.overflowCount).toBe(28);
    expect(res.visible.some((p) => p.id === 'p-35')).toBe(true);
  });

  it('groups >= 3 same-symbol/side blotter rows into collapsible summaries while leaving small stacks flat', () => {
    const layers = [
      ...makeGoldLayers().slice(0, 5),
      { id: 'b-1', symbol: 'GOLD', side: 'LONG' as const, lots: 0.5, entry: 3600, sl: 3590, tp: 3620, riskUsd: 50, openedAtUtc: '2026-12-29T07:00:00Z' },
      { id: 'b-2', symbol: 'GOLD', side: 'LONG' as const, lots: 0.5, entry: 3602, sl: 3590, tp: 3625, riskUsd: 60, openedAtUtc: '2026-12-29T07:01:00Z' },
    ];
    const groups = groupBlotterPositions(layers);
    expect(groups).toHaveLength(2);
    expect(groups[0].collapsible).toBe(true);
    expect(groups[0].count).toBe(5);
    expect(groups[0].totalLots).toBe(5);
    expect(groups[1].collapsible).toBe(false);
    expect(groups[1].sharedSl).toBe(3590);
    expect(groups[1].sharedTp).toBe(0);
    expect(groups[1].tpCount).toBe(2);
  });
});

describe('workspace-cluster-actions (Paper & Live MT5 batch operations)', () => {
  beforeEach(() => {
    useReplayStore.getState().exitReplay();
    useDataSourceStore.setState((s) => ({ config: { ...s.config, activeSource: 'oanda' } }));
    usePaperTradingStore.getState().resetAccount(10_000);
  });
  afterEach(() => vi.restoreAllMocks());

  it('modifies unified SL across all paper layers while preserving each layer existing TP', async () => {
    const layers = makeGoldLayers().slice(0, 6);
    usePaperTradingStore.getState().applyAccountBatch({
      initialCapital: 10_000, balance: 10_000, nextSeq: 10, positions: layers, pendingOrders: [], history: [],
    }, null);

    const ids = layers.map((p) => p.id);
    const res = await executeClusterModifyProtection(ids, { sl: 3618.5 });
    expect(res).toEqual({ attempted: 6, updated: 6, failed: 0, firstError: null });

    const after = usePaperTradingStore.getState().account.positions;
    expect(after.every((p) => p.sl === 3618.5)).toBe(true);
    expect(after[0].tp).toBe(3580);
    expect(after[1].tp).toBe(0);
  });

  it('closes 50% across paper layers in one atomic batch', async () => {
    const layers = makeGoldLayers().slice(0, 4);
    usePaperTradingStore.getState().applyAccountBatch({
      initialCapital: 10_000, balance: 10_000, nextSeq: 10, positions: layers, pendingOrders: [], history: [],
    }, null);

    const res = await executeClusterClose(layers.map((p) => p.id), { fraction: 0.5 });
    expect(res).toEqual({ attempted: 4, closed: 4, failed: 0, firstError: null });
    expect(usePaperTradingStore.getState().account.positions.every((p) => p.lots === 0.5)).toBe(true);
    expect(usePaperTradingStore.getState().account.history).toHaveLength(4);
  });

  it('modifies native MT5 layers sequentially and continues past single-ticket rejection', async () => {
    useDataSourceStore.setState((s) => ({ config: { ...s.config, activeSource: 'mt5' } }));
    const layers = makeGoldLayers().slice(0, 3);
    useWorkspaceStore.setState({
      bridge: { ...useWorkspaceStore.getState().bridge, connected: true },
      positions: layers,
    });
    vi.spyOn(mt5Client, 'isNative').mockReturnValue(true);
    vi.spyOn(mt5Client, 'modifyPosition').mockImplementation(async (id) => {
      if (id === 's-top-1') throw new Error('Invalid stops');
    });

    const res = await executeClusterModifyProtection(layers.map((p) => p.id), { sl: 3620, tp: 3570 });
    expect(res).toEqual({ attempted: 3, updated: 2, failed: 1, firstError: 'Invalid stops' });
    const after = useWorkspaceStore.getState().positions;
    expect(after.find((p) => p.id === 's-top-0')?.sl).toBe(3620);
    expect(after.find((p) => p.id === 's-top-1')?.sl).toBe(0);
    expect(after.find((p) => p.id === 's-top-2')?.tp).toBe(3570);
  });
});

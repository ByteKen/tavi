import { summarizePositionSet } from '@/lib/risk/position-group-utils';
import type { OrderSide, SymbolCode } from '@/lib/market/market.types';
import type { PillLayoutInput, PositionBadgeInput } from './position-line-badge-utils';

export type PositionDisplayMode = 'auto' | 'net' | 'layers';

export const POSITION_DISPLAY_MODES: readonly { id: PositionDisplayMode; label: string; shortLabel: string }[] = [
  { id: 'auto', label: 'Auto Stack', shortLabel: 'Auto' },
  { id: 'net', label: 'Netted (Avg)', shortLabel: 'Net' },
  { id: 'layers', label: 'All Layers', shortLabel: 'All' },
];

export function isValidPositionDisplayMode(value: unknown): value is PositionDisplayMode {
  return value === 'auto' || value === 'net' || value === 'layers';
}

export interface PositionCluster {
  clusterId: string;
  symbol: SymbolCode;
  side: OrderSide;
  positionIds: string[];
  count: number;
  totalLots: number;
  avgEntry: number;
  minEntry: number;
  maxEntry: number;
  entries: number[];
  sharedSl: number;
  sharedTp: number;
  slCount: number;
  tpCount: number;
  effectiveSl: number;
  effectiveTp: number;
  selected: boolean;
  hovered: boolean;
  slStaged: boolean;
  tpStaged: boolean;
  rawY: number;
}

export interface ClusterSelectionContext {
  selectedIds: readonly string[];
  hoveredIds: readonly string[];
  draftSl: number | null;
  draftTp: number | null;
  priceTol?: number;
}

export interface ClusterOptions {
  mergePx?: number;
  maxClusters?: number;
}

export interface CappedPillsResult<T extends PillLayoutInput> {
  visible: T[];
  overflowCount: number;
  overflowIds: string[];
}

function makeCluster(
  members: readonly PositionBadgeInput[],
  clusterId: string,
  priceToY: (price: number) => number | null,
  ctx: ClusterSelectionContext,
): PositionCluster {
  const tol = ctx.priceTol ?? 1e-6;
  const summary = summarizePositionSet(
    members.map((m) => ({ symbol: m.symbol, side: m.side, lots: m.lots, entry: m.entry, sl: m.sl, tp: m.tp, riskUsd: 0 })),
    tol,
  )!;

  const selSet = new Set(ctx.selectedIds);
  const hovSet = new Set(ctx.hoveredIds);
  let selectedCount = 0;
  let hoveredCount = 0;
  const entries: number[] = [];
  const positionIds: string[] = [];

  for (const m of members) {
    entries.push(m.entry);
    positionIds.push(m.id);
    if (selSet.has(m.id)) selectedCount++;
    if (hovSet.has(m.id)) hoveredCount++;
  }
  entries.sort((a, b) => a - b);

  // A cluster is selected when it matches the active selection (single focus or full cluster).
  const selected = selSet.size > 0 && selectedCount > 0
    && (members.length === 1 ? selectedCount === 1 && selSet.size === 1 : selectedCount === members.length || selectedCount === selSet.size);
  const hovered = hoveredCount > 0;

  const slStaged = selected && ctx.draftSl !== null
    && (ctx.draftSl > 0 ? Math.abs(ctx.draftSl - summary.sharedSl) > tol || summary.slCount < members.length : summary.slCount > 0);
  const tpStaged = selected && ctx.draftTp !== null
    && (ctx.draftTp > 0 ? Math.abs(ctx.draftTp - summary.sharedTp) > tol || summary.tpCount < members.length : summary.tpCount > 0);

  const effectiveSl = selected && ctx.draftSl !== null ? ctx.draftSl : summary.sharedSl;
  const effectiveTp = selected && ctx.draftTp !== null ? ctx.draftTp : summary.sharedTp;

  return {
    clusterId,
    symbol: summary.symbol,
    side: summary.side,
    positionIds,
    count: summary.count,
    totalLots: summary.totalLots,
    avgEntry: summary.avgEntry,
    minEntry: summary.minEntry,
    maxEntry: summary.maxEntry,
    entries,
    sharedSl: summary.sharedSl,
    sharedTp: summary.sharedTp,
    slCount: summary.slCount,
    tpCount: summary.tpCount,
    effectiveSl,
    effectiveTp,
    selected,
    hovered,
    slStaged,
    tpStaged,
    rawY: priceToY(summary.avgEntry) ?? 0,
  };
}

function clusterOneSideByProximity(
  sideItems: readonly PositionBadgeInput[],
  priceToY: (price: number) => number | null,
  mergePx: number,
  ctx: ClusterSelectionContext,
): PositionCluster[] {
  const withY = sideItems
    .map((item) => ({ item, y: priceToY(item.entry) }))
    .filter((entry): entry is { item: PositionBadgeInput; y: number } => entry.y !== null && Number.isFinite(entry.y))
    .sort((a, b) => a.y - b.y || a.item.id.localeCompare(b.item.id));

  if (withY.length === 0) return [];

  const groups: PositionBadgeInput[][] = [[withY[0].item]];
  let lastY = withY[0].y;
  for (let i = 1; i < withY.length; i++) {
    if (Math.abs(withY[i].y - lastY) <= mergePx) groups[groups.length - 1].push(withY[i].item);
    else groups.push([withY[i].item]);
    lastY = withY[i].y;
  }

  return groups.map((g) => {
    const id = g.length === 1 ? g[0].id : `cluster:${g[0].symbol}:${g[0].side}:${g[0].id}`;
    return makeCluster(g, id, priceToY, ctx);
  });
}

/**
 * Groups open positions on the active symbol into chart clusters according to the display mode.
 * - `layers`: 1 cluster per position (viewport cap handled separately).
 * - `net`: at most 1 BUY + 1 SELL weighted-average anchor.
 * - `auto`: merges colliding same-side layers within `mergePx`, auto-promoting to `net` if > `maxClusters`.
 */
export function clusterPositionsForChart(
  inputs: readonly PositionBadgeInput[],
  priceToY: (price: number) => number | null,
  mode: PositionDisplayMode,
  ctx: ClusterSelectionContext,
  opts: ClusterOptions = {},
): PositionCluster[] {
  if (inputs.length === 0) return [];

  const focusedSingleId = ctx.selectedIds.length === 1 ? ctx.selectedIds[0] : null;
  const focusedItem = focusedSingleId ? inputs.find((p) => p.id === focusedSingleId) ?? null : null;
  const rest = focusedItem && mode !== 'layers' ? inputs.filter((p) => p.id !== focusedItem.id) : inputs;

  if (mode === 'layers') {
    return inputs
      .filter((p) => { const y = priceToY(p.entry); return y !== null && Number.isFinite(y); })
      .map((p) => makeCluster([p], p.id, priceToY, ctx));
  }

  const longs = rest.filter((p) => p.side === 'LONG');
  const shorts = rest.filter((p) => p.side === 'SHORT');

  const buildNet = (): PositionCluster[] => {
    const out: PositionCluster[] = [];
    if (longs.length > 0) out.push(makeCluster(longs, longs.length === 1 ? longs[0].id : `net:${longs[0].symbol}:LONG`, priceToY, ctx));
    if (shorts.length > 0) out.push(makeCluster(shorts, shorts.length === 1 ? shorts[0].id : `net:${shorts[0].symbol}:SHORT`, priceToY, ctx));
    if (focusedItem) out.push(makeCluster([focusedItem], focusedItem.id, priceToY, ctx));
    return out;
  };

  if (mode === 'net') return buildNet();

  const mergePx = opts.mergePx ?? 28;
  const maxClusters = opts.maxClusters ?? 6;
  const prox = [
    ...clusterOneSideByProximity(longs, priceToY, mergePx, ctx),
    ...clusterOneSideByProximity(shorts, priceToY, mergePx, ctx),
  ];
  if (focusedItem) prox.push(makeCluster([focusedItem], focusedItem.id, priceToY, ctx));

  return prox.length > maxClusters ? buildNet() : prox;
}

/** Caps pills so stacked layers never overflow off the bottom of the chart pane. */
export function capVisiblePillsForViewport<T extends PillLayoutInput>(
  items: readonly T[],
  pillHeight: number,
  minY: number,
  maxY: number,
  gap = 3,
): CappedPillsResult<T> {
  const spacing = pillHeight + gap;
  const span = Math.max(0, maxY - minY);
  const maxFit = Math.max(1, Math.floor(span / spacing) + 1);
  if (items.length <= maxFit) {
    return { visible: [...items], overflowCount: 0, overflowIds: [] };
  }
  const keepCount = Math.max(1, maxFit - 1);
  const midY = (minY + maxY) / 2;
  const ranked = [...items].sort(
    (a, b) => b.priority - a.priority || Math.abs(a.rawY - midY) - Math.abs(b.rawY - midY),
  );
  return {
    visible: ranked.slice(0, keepCount),
    overflowCount: ranked.length - keepCount,
    overflowIds: ranked.slice(keepCount).map((it) => it.id),
  };
}

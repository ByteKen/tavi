import { computePositionLineMetrics } from '@/lib/drawings/position-line-badge-utils';
import type { OrderSide, Position, SymbolCode, SymbolSpec } from '@/lib/market/market.types';
import type { PositionLineMetrics } from '@/lib/drawings/position-line-badge-utils';

export interface PositionSetSummary {
  symbol: SymbolCode;
  side: OrderSide;
  count: number;
  totalLots: number;
  avgEntry: number;
  minEntry: number;
  maxEntry: number;
  sharedSl: number;
  sharedTp: number;
  slCount: number;
  tpCount: number;
  totalRiskUsd: number;
}

export interface BlotterPositionGroup extends PositionSetSummary {
  key: string;
  positions: Position[];
  /** True when >= `minGroupSize` same-symbol/side layers justify a collapsible summary header. */
  collapsible: boolean;
}

const DEFAULT_MIN_GROUP_SIZE = 3;

export function summarizePositionSet(
  positions: readonly Pick<Position, 'symbol' | 'side' | 'lots' | 'entry' | 'sl' | 'tp' | 'riskUsd'>[],
  priceTol = 1e-6,
): PositionSetSummary | null {
  if (positions.length === 0) return null;
  const first = positions[0];
  let lotSum = 0;
  let weightedEntry = 0;
  let minEntry = Infinity;
  let maxEntry = -Infinity;
  let slCount = 0;
  let minSl = Infinity;
  let maxSl = -Infinity;
  let tpCount = 0;
  let minTp = Infinity;
  let maxTp = -Infinity;
  let totalRiskUsd = 0;

  for (const p of positions) {
    const w = p.lots > 0 ? p.lots : 1;
    lotSum += p.lots;
    weightedEntry += p.entry * w;
    if (p.entry < minEntry) minEntry = p.entry;
    if (p.entry > maxEntry) maxEntry = p.entry;
    totalRiskUsd += p.riskUsd > 0 ? p.riskUsd : 0;
    if (p.sl > 0) { slCount++; if (p.sl < minSl) minSl = p.sl; if (p.sl > maxSl) maxSl = p.sl; }
    if (p.tp > 0) { tpCount++; if (p.tp < minTp) minTp = p.tp; if (p.tp > maxTp) maxTp = p.tp; }
  }

  return {
    symbol: first.symbol,
    side: first.side,
    count: positions.length,
    totalLots: Number(lotSum.toFixed(2)),
    avgEntry: weightedEntry / (lotSum > 0 ? lotSum : positions.length),
    minEntry,
    maxEntry,
    sharedSl: slCount === positions.length && slCount > 0 && maxSl - minSl <= priceTol ? minSl : 0,
    sharedTp: tpCount === positions.length && tpCount > 0 && maxTp - minTp <= priceTol ? minTp : 0,
    slCount,
    tpCount,
    totalRiskUsd,
  };
}

/**
 * Groups open positions by `(symbol, side)` for the blotter table while preserving insertion order.
 * Small stacks (`< minGroupSize`) remain flat (`collapsible: false`); larger stacks get a
 * collapsible weighted-average summary header.
 */
export function groupBlotterPositions(
  positions: readonly Position[],
  minGroupSize = DEFAULT_MIN_GROUP_SIZE,
  priceTol = 1e-6,
): BlotterPositionGroup[] {
  const map = new Map<string, Position[]>();
  for (const pos of positions) {
    const key = `${pos.symbol}:${pos.side}`;
    const list = map.get(key);
    if (list) list.push(pos);
    else map.set(key, [pos]);
  }

  const groups: BlotterPositionGroup[] = [];
  for (const [key, list] of map.entries()) {
    const summary = summarizePositionSet(list, priceTol);
    if (!summary) continue;
    groups.push({ ...summary, key, positions: list, collapsible: list.length >= minGroupSize });
  }
  return groups;
}

/** Computes aggregate PnL, pips/R, and unified SL/TP readouts for a position stack in O(1). */
export function computeClusterLineMetrics(
  cluster: { side: OrderSide; totalLots: number; avgEntry: number; effectiveSl: number; effectiveTp: number },
  markPrice: number,
  spec: SymbolSpec,
): PositionLineMetrics {
  return computePositionLineMetrics(
    {
      side: cluster.side,
      lots: cluster.totalLots,
      entry: cluster.avgEntry,
      sl: cluster.effectiveSl,
      tp: cluster.effectiveTp,
    },
    markPrice,
    spec,
  );
}

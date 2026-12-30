import { parseTradeDate } from './history-format-utils';
import type { JournalEntry, JournalOutcome, TradeHistoryRecord } from '@/lib/drawings/drawing.types';

export const CLEAN_EXECUTION_TAG = 'Clean Execution';

export const MISTAKE_TAG_PRESETS = [
  CLEAN_EXECUTION_TAG,
  'Early Exit',
  'FOMO',
  'Moved SL',
  'Revenge',
  'Oversized',
  'News Chase',
] as const;

export interface SetupEdgeRow {
  tag: string; count: number; wins: number; losses: number; winRatePct: number;
  netPnl: number; pnlCount: number; expectancy: number | null; avgR: number | null;
}

export interface MistakeCostRow {
  tag: string; count: number; wins: number; losses: number; winRatePct: number;
  netPnl: number; lossTotalUsd: number; pnlCount: number; avgPnl: number | null;
}

export interface DisciplineBucket {
  count: number; wins: number; losses: number; winRatePct: number;
  netPnl: number; pnlCount: number; avgR: number | null;
}

export interface JournalEdgeReport {
  taggedCount: number;
  linkedPnlCount: number;
  setups: SetupEdgeRow[];
  mistakes: MistakeCostRow[];
  clean: DisciplineBucket;
  mistakeTrades: DisciplineBucket & { avoidableLossUsd: number };
}

export interface CoalescedDealPrompt {
  primaryDeal: TradeHistoryRecord;
  plotDeal: TradeHistoryRecord;
  layerCount: number;
  totalLots: number;
  totalPnl: number;
  avgR: number;
}

interface BucketAcc {
  count: number; wins: number; losses: number;
  netPnl: number; lossTotalUsd: number; pnlCount: number; rSum: number; rCount: number;
}

function emptyAcc(): BucketAcc {
  return { count: 0, wins: 0, losses: 0, netPnl: 0, lossTotalUsd: 0, pnlCount: 0, rSum: 0, rCount: 0 };
}

function recordAcc(acc: BucketAcc, isWin: boolean, isLoss: boolean, pnl: number | null, r: number | null): void {
  acc.count += 1;
  if (isWin) acc.wins += 1;
  if (isLoss) acc.losses += 1;
  if (pnl !== null) {
    acc.netPnl += pnl;
    acc.pnlCount += 1;
    if (pnl < 0) acc.lossTotalUsd += Math.abs(pnl);
  }
  if (r !== null) { acc.rSum += r; acc.rCount += 1; }
}

function winRate(wins: number, losses: number): number {
  const decided = wins + losses;
  return decided > 0 ? (wins / decided) * 100 : 0;
}

function toDisciplineBucket(acc: BucketAcc): DisciplineBucket {
  return {
    count: acc.count, wins: acc.wins, losses: acc.losses, winRatePct: winRate(acc.wins, acc.losses),
    netPnl: acc.netPnl, pnlCount: acc.pnlCount, avgR: acc.rCount > 0 ? acc.rSum / acc.rCount : null,
  };
}

/** Mutually-exclusive chip toggle: Clean Execution clears mistakes; any mistake clears Clean Execution. */
export function toggleExecutionTag(current: readonly string[], tag: string): string[] {
  const has = current.includes(tag);
  if (tag === CLEAN_EXECUTION_TAG) return has ? [] : [CLEAN_EXECUTION_TAG];
  const withoutClean = current.filter((t) => t !== CLEAN_EXECUTION_TAG);
  return has ? withoutClean.filter((t) => t !== tag) : [...withoutClean, tag];
}

function resolveMetrics(
  entry: JournalEntry,
  tradesById: ReadonlyMap<string, TradeHistoryRecord>,
): { pnl: number | null; rMultiple: number | null; outcome: JournalOutcome } {
  const linked = entry.tradeId ? tradesById.get(entry.tradeId) : undefined;
  const pnl = linked
    ? linked.realizedPnl
    : (typeof entry.realizedPnl === 'number' && Number.isFinite(entry.realizedPnl) ? entry.realizedPnl : null);
  const rawR = linked
    ? linked.rMultiple
    : (typeof entry.rMultiple === 'number' && Number.isFinite(entry.rMultiple) ? entry.rMultiple : null);
  const rMultiple = rawR !== null && rawR !== 0 ? rawR : null;
  let outcome: JournalOutcome = entry.outcome ?? 'OPEN';
  if (pnl !== null) outcome = pnl > 0.004 ? 'WIN' : pnl < -0.004 ? 'LOSS' : 'BE';
  return { pnl, rMultiple, outcome };
}

/** Aggregates journal setup tags and execution mistakes into expectancy & mistake-cost rows without double-counting. */
export function computeJournalEdgeSummary(
  entries: readonly JournalEntry[],
  trades: readonly TradeHistoryRecord[],
): JournalEdgeReport {
  const tradesById = new Map<string, TradeHistoryRecord>();
  for (const t of trades) tradesById.set(t.id, t);

  const setupMap = new Map<string, BucketAcc>();
  const mistakeMap = new Map<string, BucketAcc>();
  const cleanAcc = emptyAcc();
  const mistakeAcc = emptyAcc();
  let taggedCount = 0;
  let linkedPnlCount = 0;

  for (const entry of entries) {
    const setup = (entry.setupTag ?? entry.tag ?? '').trim();
    const rawExec = Array.from(new Set((entry.mistakeTags ?? []).map((t) => t.trim()).filter(Boolean)));
    const mistakes = rawExec.filter((t) => t !== CLEAN_EXECUTION_TAG);
    const isClean = rawExec.includes(CLEAN_EXECUTION_TAG) && mistakes.length === 0;
    if (!setup && rawExec.length === 0) continue;

    taggedCount += 1;
    const { pnl, rMultiple, outcome } = resolveMetrics(entry, tradesById);
    const isWin = outcome === 'WIN';
    const isLoss = outcome === 'LOSS';
    if (pnl !== null) linkedPnlCount += 1;

    if (setup) {
      let row = setupMap.get(setup);
      if (!row) { row = emptyAcc(); setupMap.set(setup, row); }
      recordAcc(row, isWin, isLoss, pnl, rMultiple);
    }

    if (isClean) {
      recordAcc(cleanAcc, isWin, isLoss, pnl, rMultiple);
    } else if (mistakes.length > 0) {
      recordAcc(mistakeAcc, isWin, isLoss, pnl, rMultiple);
      for (const m of mistakes) {
        let row = mistakeMap.get(m);
        if (!row) { row = emptyAcc(); mistakeMap.set(m, row); }
        recordAcc(row, isWin, isLoss, pnl, rMultiple);
      }
    }
  }

  const setups: SetupEdgeRow[] = Array.from(setupMap.entries())
    .map(([tag, r]) => ({
      tag, count: r.count, wins: r.wins, losses: r.losses, winRatePct: winRate(r.wins, r.losses),
      netPnl: r.netPnl, pnlCount: r.pnlCount,
      expectancy: r.pnlCount > 0 ? r.netPnl / r.pnlCount : null,
      avgR: r.rCount > 0 ? r.rSum / r.rCount : null,
    }))
    .sort((a, b) => (b.pnlCount > 0 || a.pnlCount > 0 ? b.netPnl - a.netPnl : b.winRatePct - a.winRatePct) || b.count - a.count);

  const mistakes: MistakeCostRow[] = Array.from(mistakeMap.entries())
    .map(([tag, r]) => ({
      tag, count: r.count, wins: r.wins, losses: r.losses, winRatePct: winRate(r.wins, r.losses),
      netPnl: r.netPnl, lossTotalUsd: r.lossTotalUsd, pnlCount: r.pnlCount,
      avgPnl: r.pnlCount > 0 ? r.netPnl / r.pnlCount : null,
    }))
    .sort((a, b) => a.netPnl - b.netPnl || b.count - a.count);

  return {
    taggedCount,
    linkedPnlCount,
    setups,
    mistakes,
    clean: toDisciplineBucket(cleanAcc),
    mistakeTrades: { ...toDisciplineBucket(mistakeAcc), avoidableLossUsd: mistakeAcc.lossTotalUsd },
  };
}

/** Filters journal entries to match HistoryCalendarModal's active symbol & Month/All scope. */
export function filterJournalEntriesForScope(
  entries: readonly JournalEntry[],
  opts: { symbolFilter: string; scope: 'month' | 'all'; year: number; monthIndex: number },
): JournalEntry[] {
  return entries.filter((entry) => {
    if (opts.symbolFilter !== 'ALL' && entry.symbol !== opts.symbolFilter) return false;
    if (opts.scope === 'all') return true;
    const dt = parseTradeDate(entry.createdAtUtc);
    return dt ? dt.getFullYear() === opts.year && dt.getMonth() === opts.monthIndex : false;
  });
}

/** Merges two multi-layer trade snapshots into a single weighted plot deal for entry->exit rendering. */
export function mergePlotDeals(a: TradeHistoryRecord, b: TradeHistoryRecord): TradeHistoryRecord {
  const wA = Math.max(0, a.lots);
  const wB = Math.max(0, b.lots);
  const lots = wA + wB;
  const entry = lots > 0 ? (a.entry * wA + b.entry * wB) / lots : a.entry;
  const exit = lots > 0 ? (a.exit * wA + b.exit * wB) / lots : b.exit;
  const openA = a.openedAtUtc ? parseTradeDate(a.openedAtUtc)?.getTime() : undefined;
  const openB = b.openedAtUtc ? parseTradeDate(b.openedAtUtc)?.getTime() : undefined;
  const openedAtUtc = openA !== undefined && openB !== undefined
    ? (openA <= openB ? a.openedAtUtc : b.openedAtUtc)
    : (a.openedAtUtc ?? b.openedAtUtc);
  const closeA = parseTradeDate(a.closedAtUtc)?.getTime() ?? 0;
  const closeB = parseTradeDate(b.closedAtUtc)?.getTime() ?? 0;
  const closedAtUtc = closeB >= closeA ? b.closedAtUtc : a.closedAtUtc;
  const realizedPnl = Number((a.realizedPnl + b.realizedPnl).toFixed(2));
  const rMultiple = a.rMultiple !== 0 && b.rMultiple !== 0 ? (a.rMultiple + b.rMultiple) / 2 : (a.rMultiple || b.rMultiple);
  return { ...a, lots, entry, exit, realizedPnl, rMultiple, openedAtUtc, closedAtUtc };
}

/** Coalesces simultaneous multi-layer closes on the same symbol into a single quick-tag prompt. */
export function coalesceClosedDealsForPrompt(deals: readonly TradeHistoryRecord[]): CoalescedDealPrompt[] {
  if (deals.length === 0) return [];
  const buckets = new Map<string, TradeHistoryRecord[]>();
  for (const deal of deals) {
    const key = `${deal.symbol}:${deal.side}`;
    const list = buckets.get(key);
    if (list) list.push(deal);
    else buckets.set(key, [deal]);
  }
  return Array.from(buckets.values()).map((group) => {
    const totalLots = group.reduce((sum, d) => sum + d.lots, 0);
    const totalPnl = group.reduce((sum, d) => sum + d.realizedPnl, 0);
    const rList = group.filter((d) => d.rMultiple !== 0);
    const avgR = rList.length > 0 ? rList.reduce((s, d) => s + d.rMultiple, 0) / rList.length : 0;
    const merged = group.slice(1).reduce((acc, d) => mergePlotDeals(acc, d), group[0]);
    const plotDeal: TradeHistoryRecord = group.length === 1
      ? group[0]
      : { ...merged, lots: totalLots, realizedPnl: Number(totalPnl.toFixed(2)), rMultiple: avgR };
    return { primaryDeal: group[0], plotDeal, layerCount: group.length, totalLots, totalPnl, avgR };
  });
}

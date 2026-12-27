import { getSymbolSpec } from '@/constants/symbols';
import {
  calculatePositionPnl,
  calculateRMultiple,
  formatPrice,
  formatRMultiple,
  formatSignedMoney,
} from '@/lib/risk/risk-utils';
import { formatShareCardTimestamp } from './share-card-primitives';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar, OrderSide, Position, SymbolCode } from '@/lib/market/market.types';
import type { ChartTimezoneId } from '@/stores/chart-appearance-state';
import type { SharePrivacyMode } from '@/stores/share-state';
import type { CardAccentTone } from './share-card-primitives';

export { formatShareCardTimestamp } from './share-card-primitives';

export type ShareTradeKind = 'OPEN' | 'CLOSED';
export type TradeCardHeroMetric = 'account-pct' | 'price-pct' | 'r-multiple' | 'pnl';

export interface ShareTradeItem {
  id: string;
  kind: ShareTradeKind;
  symbol: SymbolCode;
  side: OrderSide;
  lots: number;
  entry: number;
  markOrExit: number;
  sl: number;
  tp: number;
  pnlUsd: number;
  rMultiple: number;
  timestampUtc: string;
  precision: number;
  note?: string;
}

export interface TradeCardSpecRow {
  label: string;
  value: string;
  tone?: CardAccentTone;
}

export interface TradeCardDisplayMetrics {
  effectiveMetric: TradeCardHeroMetric;
  tone: CardAccentTone;
  heroValue: string;
  heroLabel: string;
  priceMovePct: number;
  accountReturnPct: number | null;
  entryFormatted: string;
  lastOrExitFormatted: string;
  lastOrExitLabel: string;
  specRows: TradeCardSpecRow[];
  timestampLabel: string;
}

const NEUTRAL_EPSILON = 0.005;

export function classifyCalendarDayTone(netPnl: number): CardAccentTone {
  if (netPnl >= NEUTRAL_EPSILON) return 'bull';
  if (netPnl <= -NEUTRAL_EPSILON) return 'bear';
  return 'neutral';
}

/** Formats daily account % without producing contradictory red "-0.0%" labels. */
export function formatCalendarDayPct(netPnl: number, accountBalance: number): string | null {
  if (accountBalance <= 0) return null;
  const tone = classifyCalendarDayTone(netPnl);
  if (tone === 'neutral') return '0.0%';
  const pct = (netPnl / accountBalance) * 100;
  const abs = Math.abs(pct);
  const sign = pct > 0 ? '+' : '-';
  if (abs < 0.05) return `${sign}${Math.max(0.01, abs).toFixed(2)}%`;
  return `${sign}${abs.toFixed(1)}%`;
}

export function formatCompactSignedPct(value: number): string {
  if (Math.abs(value) < 0.005) return '0.00%';
  return `${value > 0 ? '+' : '-'}${Math.abs(value).toFixed(2)}%`;
}

export function buildShareTradeItems(
  positions: readonly Position[],
  history: readonly TradeHistoryRecord[],
  getMarkPrice: (symbol: SymbolCode) => number | undefined,
): ShareTradeItem[] {
  const openItems: ShareTradeItem[] = positions.map((pos) => {
    const spec = getSymbolSpec(pos.symbol);
    const liveMark = getMarkPrice(pos.symbol);
    const hasMark = typeof liveMark === 'number' && liveMark > 0;
    const mark = hasMark ? liveMark : pos.entry;
    const pnlUsd = hasMark ? calculatePositionPnl(pos, mark, spec) : (pos.profit ?? 0);
    return {
      id: pos.id, kind: 'OPEN', symbol: pos.symbol, side: pos.side, lots: pos.lots,
      entry: pos.entry, markOrExit: mark, sl: pos.sl, tp: pos.tp,
      pnlUsd, rMultiple: calculateRMultiple(pnlUsd, pos.riskUsd),
      timestampUtc: pos.openedAtUtc, precision: spec.precision,
    };
  });

  const closedItems: ShareTradeItem[] = history.map((rec) => {
    const spec = getSymbolSpec(rec.symbol);
    return {
      id: rec.id, kind: 'CLOSED', symbol: rec.symbol, side: rec.side, lots: rec.lots,
      entry: rec.entry, markOrExit: rec.exit, sl: 0, tp: 0,
      pnlUsd: rec.realizedPnl, rMultiple: rec.rMultiple,
      timestampUtc: rec.closedAtUtc, precision: spec.precision, note: rec.note,
    };
  });

  return [...openItems, ...closedItems];
}

export function computeTradeCardMetrics(
  item: ShareTradeItem,
  preferredMetric: TradeCardHeroMetric,
  privacyMode: SharePrivacyMode,
  accountBalance: number,
  tzId: ChartTimezoneId = 'local',
  brokerOffsetSec: number | null = null,
  nowMs = Date.now(),
): TradeCardDisplayMetrics {
  const dir = item.side === 'LONG' ? 1 : -1;
  const priceMovePct = item.entry > 0 ? ((item.markOrExit - item.entry) / item.entry) * 100 * dir : 0;
  const accountReturnPct = accountBalance > 0 ? (item.pnlUsd / accountBalance) * 100 : null;
  const hasR = Math.abs(item.rMultiple) >= NEUTRAL_EPSILON;

  let effectiveMetric: TradeCardHeroMetric = preferredMetric;
  if (privacyMode === 'r-pct' && effectiveMetric === 'pnl') {
    effectiveMetric = accountReturnPct !== null ? 'account-pct' : 'price-pct';
  }
  if (effectiveMetric === 'account-pct' && accountReturnPct === null) effectiveMetric = 'price-pct';
  if (effectiveMetric === 'r-multiple' && !hasR) {
    effectiveMetric = accountReturnPct !== null ? 'account-pct' : 'price-pct';
  }

  let heroValue: string;
  let heroLabel: string;
  let primaryNumeric: number;

  switch (effectiveMetric) {
    case 'pnl':
      primaryNumeric = item.pnlUsd;
      heroValue = Math.abs(item.pnlUsd) < NEUTRAL_EPSILON ? '$0.00' : formatSignedMoney(item.pnlUsd);
      heroLabel = item.kind === 'OPEN' ? 'Unrealized P&L' : 'Realized P&L';
      break;
    case 'r-multiple':
      primaryNumeric = item.rMultiple;
      heroValue = Math.abs(item.rMultiple) < NEUTRAL_EPSILON ? '0.00R' : formatRMultiple(item.rMultiple);
      heroLabel = 'Risk Multiple';
      break;
    case 'account-pct':
      primaryNumeric = accountReturnPct ?? priceMovePct;
      heroValue = formatCompactSignedPct(primaryNumeric);
      heroLabel = 'Account Return';
      break;
    case 'price-pct':
    default:
      primaryNumeric = priceMovePct;
      heroValue = formatCompactSignedPct(priceMovePct);
      heroLabel = 'Price Move';
      break;
  }

  const tone: CardAccentTone = primaryNumeric >= NEUTRAL_EPSILON
    ? 'bull'
    : primaryNumeric <= -NEUTRAL_EPSILON
      ? 'bear'
      : 'neutral';

  const entryFormatted = formatPrice(item.entry, item.precision);
  const lastOrExitFormatted = formatPrice(item.markOrExit, item.precision);
  const lastOrExitLabel = item.kind === 'OPEN' ? 'Last Price' : 'Exit Price';
  const moveTone: CardAccentTone = priceMovePct >= NEUTRAL_EPSILON ? 'bull' : priceMovePct <= -NEUTRAL_EPSILON ? 'bear' : 'neutral';

  const specRows: TradeCardSpecRow[] = [
    { label: 'Entry Price', value: entryFormatted },
    { label: lastOrExitLabel, value: lastOrExitFormatted },
  ];

  if (effectiveMetric === 'price-pct' && hasR) {
    specRows.push({ label: 'R-Multiple', value: formatRMultiple(item.rMultiple), tone });
  } else if (effectiveMetric === 'pnl' && accountReturnPct !== null) {
    specRows.push({ label: 'Account Return', value: formatCompactSignedPct(accountReturnPct), tone });
  } else {
    specRows.push({ label: 'Price Move', value: formatCompactSignedPct(priceMovePct), tone: moveTone });
  }

  if (privacyMode === 'full') {
    specRows.push({ label: 'Position Size', value: `${item.lots.toFixed(2)} Lots` });
  } else if (hasR && effectiveMetric !== 'r-multiple' && !specRows.some((r) => r.label === 'R-Multiple')) {
    specRows.push({ label: 'R-Multiple', value: formatRMultiple(item.rMultiple), tone });
  } else {
    specRows.push({ label: 'Status', value: item.kind === 'OPEN' ? 'Open Position' : 'Closed Trade' });
  }

  return {
    effectiveMetric, tone, heroValue, heroLabel, priceMovePct, accountReturnPct,
    entryFormatted, lastOrExitFormatted, lastOrExitLabel, specRows,
    timestampLabel: formatShareCardTimestamp(item.timestampUtc, item.kind, tzId, brokerOffsetSec, nowMs),
  };
}

/** Picks up to 34 recent bars whose price envelope reasonably relates to the trade levels. */
export function selectRelevantChartSliceBars(
  bars: readonly Bar[] | undefined,
  item: Pick<ShareTradeItem, 'entry' | 'markOrExit'>,
): Bar[] {
  if (!bars || bars.length < 6) return [];
  const slice = bars.slice(-34);
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of slice) {
    if (b.low < lo) lo = b.low;
    if (b.high > hi) hi = b.high;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [];
  const barSpan = hi - lo;
  const tradeLo = Math.min(item.entry, item.markOrExit);
  const tradeHi = Math.max(item.entry, item.markOrExit);
  // Only render bars if the trade prices fall within a sane visual band of the recent bars
  if (tradeHi < lo - barSpan * 1.4 || tradeLo > hi + barSpan * 1.4) return [];
  return slice;
}

export function formatShareTradeOptionLabel(
  item: ShareTradeItem,
  privacyMode: SharePrivacyMode,
  accountBalance: number,
): string {
  if (item.kind === 'OPEN') {
    return privacyMode === 'full'
      ? `OPEN · ${item.side} ${item.symbol} (${item.lots.toFixed(2)})`
      : `OPEN · ${item.side} ${item.symbol}`;
  }
  const pct = accountBalance > 0 ? (item.pnlUsd / accountBalance) * 100 : null;
  const tag = privacyMode === 'full'
    ? formatSignedMoney(item.pnlUsd)
    : pct !== null
      ? `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
      : 'Closed';
  return `${item.side} ${item.symbol} · ${tag}`;
}

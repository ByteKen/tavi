import { formatPrice } from '@/lib/risk/risk-utils';
import type {
  DealingZone,
  FvgPoiDto,
  LiquidityPoolPoiDto,
  OrderBlockPoiDto,
  PoisSnapshotDto,
  SessionsSnapshotDto,
  SweepPoiDto,
} from '@/lib/bridge/agent-context-v2.types';

export type StructureLevelTone = 'bull' | 'bear' | 'neutral';

export interface SessionLevelRow {
  id: string;
  tag: string;
  note: string;
  priceText: string;
  tone: StructureLevelTone;
}

export interface SortedPois {
  fvgs: FvgPoiDto[];
  orderBlocks: OrderBlockPoiDto[];
  liquidityPools: LiquidityPoolPoiDto[];
  recentSweeps: SweepPoiDto[];
}

export function clampPct(val: number): number {
  if (!Number.isFinite(val)) return 50;
  return Math.max(0, Math.min(100, val));
}

export function formatCompactZoneLabel(zone: DealingZone): string {
  switch (zone) {
    case 'EXTREME_DISCOUNT': return 'Extreme Disc';
    case 'DISCOUNT': return 'Discount';
    case 'EQUILIBRIUM': return 'Equilibrium';
    case 'PREMIUM': return 'Premium';
    case 'EXTREME_PREMIUM': return 'Extreme Prem';
  }
}

export function dealingZoneTone(zone: DealingZone): StructureLevelTone {
  if (zone === 'EXTREME_DISCOUNT' || zone === 'DISCOUNT') return 'bull';
  if (zone === 'EXTREME_PREMIUM' || zone === 'PREMIUM') return 'bear';
  return 'neutral';
}

export function formatRelativeBars(barsAgo: number): string {
  if (!Number.isFinite(barsAgo) || barsAgo <= 0) return 'now';
  return `${Math.round(barsAgo)}b ago`;
}

export function formatStatusTag(status: string): { label: string; active: boolean } {
  const s = status.toUpperCase();
  if (s === 'UNMITIGATED') return { label: 'UNMIT', active: true };
  if (s === 'INTACT') return { label: 'INTACT', active: true };
  if (s === 'PARTIAL') return { label: 'PARTIAL', active: true };
  if (s === 'BREAKER') return { label: 'BREAKER', active: false };
  if (s === 'INVERTED') return { label: 'INV', active: false };
  if (s === 'SWEPT_AND_BROKEN') return { label: 'BROKEN', active: false };
  if (s === 'SWEPT') return { label: 'SWEPT', active: false };
  return { label: s.replace(/_/g, ' '), active: false };
}

export function buildSessionLevelRows(
  sessions: SessionsSnapshotDto | undefined,
  precision: number,
): SessionLevelRow[] {
  if (!sessions) return [];
  const rows: SessionLevelRow[] = [];
  const add = (id: string, tag: string, note: string, price: number | undefined, tone: StructureLevelTone) => {
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
    rows.push({ id, tag, note, priceText: formatPrice(price, precision), tone });
  };

  add('dopen', 'DO', 'Daily Open', sessions.dailyOpen, 'neutral');
  add('wopen', 'WO', 'Weekly Open', sessions.weeklyOpen, 'neutral');
  add('pwh', 'PWH', 'Prev Week High', sessions.pwh, 'bull');
  add('pwl', 'PWL', 'Prev Week Low', sessions.pwl, 'bear');

  const sessList = [
    ['ny', 'NY', sessions.ny],
    ['lon', 'LON', sessions.london],
    ['asia', 'ASIA', sessions.asia],
  ] as const;

  for (const [key, label, range] of sessList) {
    if (!range) continue;
    add(`${key}-h`, `${label} H`, `${label} High · ${range.highStatus}`, range.high, 'bull');
    add(`${key}-l`, `${label} L`, `${label} Low · ${range.lowStatus}`, range.low, 'bear');
  }
  return rows;
}

const FVG_RANK: Record<FvgPoiDto['status'], number> = { UNMITIGATED: 0, PARTIAL: 1, INVERTED: 2 };
const OB_RANK: Record<OrderBlockPoiDto['status'], number> = { UNMITIGATED: 0, BREAKER: 1 };
const LIQ_RANK: Record<LiquidityPoolPoiDto['status'], number> = { INTACT: 0, SWEPT: 1, SWEPT_AND_BROKEN: 2 };

export function sortActivePois(pois: PoisSnapshotDto | undefined): SortedPois {
  if (!pois) return { fvgs: [], orderBlocks: [], liquidityPools: [], recentSweeps: [] };
  return {
    fvgs: [...pois.fvgs].sort((a, b) => (FVG_RANK[a.status] - FVG_RANK[b.status]) || (b.time - a.time)),
    orderBlocks: [...pois.orderBlocks].sort((a, b) => (OB_RANK[a.status] - OB_RANK[b.status]) || (b.time - a.time)),
    liquidityPools: [...pois.liquidityPools].sort(
      (a, b) => (LIQ_RANK[a.status] - LIQ_RANK[b.status]) || (b.touches - a.touches) || (b.lastTouchTime - a.lastTouchTime),
    ),
    recentSweeps: [...pois.recentSweeps].sort((a, b) => a.barsAgo - b.barsAgo),
  };
}

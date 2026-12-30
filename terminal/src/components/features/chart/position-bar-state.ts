import { create } from 'zustand';
import { summarizePositionSet } from '@/lib/risk/position-group-utils';
import { defaultProtectionLevels } from '@/lib/risk/risk-utils';
import type { ISeriesApi } from 'lightweight-charts';
import type { Position, SymbolSpec } from '@/lib/market/market.types';
import type { ActiveSlTpDrag } from './drawing-drag-utils';
import type { PositionBadgeHitBox } from './primitives/position-line-badges-renderer';

export interface PriceBounds { from: number; to: number; }
export interface LiveBidAsk { bid: number; ask: number; }

/** Picks a visible, valid initial price when spawning a draggable SL or TP line from the position bar. */
export function computeSpawnPrice(
  pos: Pick<Position, 'side' | 'entry'>,
  field: 'sl' | 'tp',
  visibleRange: PriceBounds | null,
  quote: LiveBidAsk | null,
  spec: SymbolSpec,
): number {
  const isLong = pos.side === 'LONG';
  const liveRef = quote
    ? (isLong ? (field === 'sl' ? quote.bid : quote.ask) : (field === 'sl' ? quote.ask : quote.bid))
    : 0;
  const anchor = liveRef > 0 ? liveRef : pos.entry;
  const spread = quote && quote.ask > quote.bid ? quote.ask - quote.bid : 0;
  const minDist = Math.max(spread * 2, spec.pipSize * 8);
  const dir = (isLong && field === 'tp') || (!isLong && field === 'sl') ? 1 : -1;

  if (visibleRange && Number.isFinite(visibleRange.from) && Number.isFinite(visibleRange.to) && visibleRange.to > visibleRange.from) {
    const span = visibleRange.to - visibleRange.from;
    const rawOffset = Math.max(minDist, span * (field === 'sl' ? 0.18 : 0.22));
    const candidate = anchor + dir * rawOffset;
    const minY = visibleRange.from + span * 0.06;
    const maxY = visibleRange.to - span * 0.06;
    const clamped = dir > 0 ? Math.min(maxY, candidate) : Math.max(minY, candidate);
    const finalPrice = dir > 0 ? Math.max(anchor + minDist, clamped) : Math.min(anchor - minDist, clamped);
    if (finalPrice > 0) return Number(finalPrice.toFixed(spec.precision));
  }

  const fallback = defaultProtectionLevels(anchor, pos.side, spec)[field];
  return Number(Math.max(spec.pipSize, fallback).toFixed(spec.precision));
}

export function validateDraftProtection(
  pos: Pick<Position, 'side' | 'entry'>,
  sl: number,
  tp: number,
  quote: LiveBidAsk | null,
): string | null {
  const bid = quote && quote.bid > 0 ? quote.bid : pos.entry;
  const ask = quote && quote.ask > 0 ? quote.ask : pos.entry;
  if (pos.side === 'LONG') {
    if (sl > 0 && sl >= bid) return 'BUY SL must stay below Bid';
    if (tp > 0 && tp <= ask) return 'BUY TP must stay above Ask';
  } else {
    if (sl > 0 && sl <= ask) return 'SELL SL must stay above Ask';
    if (tp > 0 && tp >= bid) return 'SELL TP must stay below Bid';
  }
  return null;
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

interface PositionBarStore {
  selectedId: string | null;
  selectedIds: string[];
  parentClusterIds: string[] | null;
  hoveredId: string | null;
  hoveredIds: string[];
  layersPopoverOpen: boolean;
  draftSl: number | null;
  draftTp: number | null;
  saving: boolean;
  error: string | null;
  select: (id: string) => void;
  selectCluster: (ids: readonly string[], openPopover?: boolean) => void;
  drillIntoPosition: (id: string) => void;
  returnToCluster: () => void;
  setHovered: (id: string | null) => void;
  setHoveredIds: (ids: readonly string[]) => void;
  setLayersPopoverOpen: (open: boolean) => void;
  clear: () => void;
  setDraftField: (field: 'sl' | 'tp', price: number | null) => void;
  resetDraft: () => void;
  setSaving: (saving: boolean) => void;
  setError: (error: string | null) => void;
}

const RESET_DRAFT = { draftSl: null, draftTp: null, saving: false, error: null } as const;

export const usePositionBarStore = create<PositionBarStore>((set, get) => ({
  selectedId: null,
  selectedIds: [],
  parentClusterIds: null,
  hoveredId: null,
  hoveredIds: [],
  layersPopoverOpen: false,
  ...RESET_DRAFT,
  select: (id) => {
    const s = get();
    if (s.selectedId === id && s.selectedIds.length === 1 && s.selectedIds[0] === id) return;
    set({ selectedId: id, selectedIds: [id], parentClusterIds: null, layersPopoverOpen: false, ...RESET_DRAFT });
  },
  selectCluster: (ids, openPopover = false) => {
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) { get().clear(); return; }
    if (unique.length === 1) { get().select(unique[0]); return; }
    const s = get();
    if (sameStringList(s.selectedIds, unique) && s.selectedId === null) {
      if (openPopover && !s.layersPopoverOpen) set({ layersPopoverOpen: true });
      return;
    }
    set({ selectedId: null, selectedIds: unique, parentClusterIds: null, layersPopoverOpen: openPopover, ...RESET_DRAFT });
  },
  drillIntoPosition: (id) => {
    const s = get();
    const parent = s.selectedIds.length > 1 ? [...s.selectedIds] : s.parentClusterIds;
    set({ selectedId: id, selectedIds: [id], parentClusterIds: parent, layersPopoverOpen: false, ...RESET_DRAFT });
  },
  returnToCluster: () => {
    const parent = get().parentClusterIds;
    if (!parent || parent.length <= 1) return;
    set({ selectedId: null, selectedIds: [...parent], parentClusterIds: null, layersPopoverOpen: false, ...RESET_DRAFT });
  },
  setHovered: (id) => {
    const s = get();
    if (s.hoveredId === id && s.hoveredIds.length === (id ? 1 : 0)) return;
    set({ hoveredId: id, hoveredIds: id ? [id] : [] });
  },
  setHoveredIds: (ids) => {
    if (sameStringList(get().hoveredIds, ids)) return;
    set({ hoveredId: ids.length === 1 ? ids[0] : null, hoveredIds: [...ids] });
  },
  setLayersPopoverOpen: (open) => { if (get().layersPopoverOpen !== open) set({ layersPopoverOpen: open }); },
  clear: () => set({ selectedId: null, selectedIds: [], parentClusterIds: null, layersPopoverOpen: false, ...RESET_DRAFT }),
  setDraftField: (field, price) => set(field === 'sl' ? { draftSl: price, error: null } : { draftTp: price, error: null }),
  resetDraft: () => set({ draftSl: null, draftTp: null, error: null }),
  setSaving: (saving) => set({ saving }),
  setError: (error) => set({ error }),
}));

export type PositionPointerHit =
  | { kind: 'drag'; drag: ActiveSlTpDrag }
  | { kind: 'entry'; positionId: string; positionIds?: string[] }
  | { kind: 'overflow'; positionIds: string[] };

/**
 * Direct pill clicks always win; otherwise drawings beat passive entry lines, and drawing handles
 * or the currently selected drawing beat even an active SL/TP drag line.
 */
export function shouldPositionHitPreemptDrawing(
  badgeHit: PositionBadgeHitBox | null,
  posHit: PositionPointerHit | null,
  drawingHit: { drawingId: string; handle: string } | null,
  selectedDrawingId: string | null,
): boolean {
  if (!posHit) return false;
  if (!drawingHit || badgeHit !== null) return true;
  if (posHit.kind === 'drag') return drawingHit.drawingId !== selectedDrawingId && drawingHit.handle === 'body';
  return false;
}

/** Unified hit-test across inline position/cluster capsules and horizontal entry/SL/TP lines. */
export function resolvePositionPointerHit(
  positions: readonly Position[],
  symbol: SymbolSpec['code'],
  series: ISeriesApi<'Candlestick'>,
  y: number,
  badgeHit: PositionBadgeHitBox | null,
  bar: Pick<PositionBarStore, 'selectedId' | 'draftSl' | 'draftTp'> & { selectedIds?: readonly string[] },
): PositionPointerHit | null {
  if (badgeHit?.kind === 'overflow') {
    return { kind: 'overflow', positionIds: badgeHit.positionIds ?? [badgeHit.positionId] };
  }
  if (badgeHit?.kind === 'entry') {
    return { kind: 'entry', positionId: badgeHit.positionId, positionIds: badgeHit.positionIds };
  }
  const activeSelIds = bar.selectedIds && bar.selectedIds.length > 0
    ? bar.selectedIds : bar.selectedId ? [bar.selectedId] : [];
  if (activeSelIds.length > 0) {
    const idSet = new Set(activeSelIds);
    const selList = positions.filter((p) => p.symbol === symbol && idSet.has(p.id));
    const summary = summarizePositionSet(selList);
    if (summary) {
      const mkDrag = (field: 'sl' | 'tp', price: number, dragY: number): PositionPointerHit => ({
        kind: 'drag',
        drag: {
          positionId: selList[0].id, positionIds: selList.map((p) => p.id), layerCount: selList.length,
          field, price, y: dragY, entry: summary.avgEntry, lots: summary.totalLots, side: summary.side, isDraft: true,
        },
      });
      if (badgeHit && (badgeHit.kind === 'sl' || badgeHit.kind === 'tp')) {
        const matchesSel = badgeHit.positionIds ? badgeHit.positionIds.some((id) => idSet.has(id)) : idSet.has(badgeHit.positionId);
        if (matchesSel) {
          const val = (badgeHit.kind === 'sl' ? bar.draftSl : bar.draftTp) ?? (badgeHit.kind === 'sl' ? summary.sharedSl : summary.sharedTp);
          if (val > 0) return mkDrag(badgeHit.kind, val, y);
        }
      }
      for (const field of ['sl', 'tp'] as const) {
        const val = (field === 'sl' ? bar.draftSl : bar.draftTp) ?? (field === 'sl' ? summary.sharedSl : summary.sharedTp);
        if (val <= 0) continue;
        const ly = series.priceToCoordinate(val);
        if (ly !== null && Math.abs(Number(ly) - y) <= 8) return mkDrag(field, val, Number(ly));
      }
    }
  }
  for (const pos of positions) {
    if (pos.symbol !== symbol || pos.entry <= 0) continue;
    const ly = series.priceToCoordinate(pos.entry);
    if (ly !== null && Math.abs(Number(ly) - y) <= 8) return { kind: 'entry', positionId: pos.id };
  }
  return null;
}

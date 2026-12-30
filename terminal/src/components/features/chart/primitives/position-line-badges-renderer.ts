import { capVisiblePillsForViewport, clusterPositionsForChart } from '@/lib/drawings/position-cluster-utils';
import { layoutStackedPills, shouldShowProtectionBadges } from '@/lib/drawings/position-line-badge-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { computeClusterLineMetrics } from '@/lib/risk/position-group-utils';
import { drawPositionCapsule, renderClusterLinesAndRail } from './position-badge-canvas-helpers';
import { renderArmedTradeRuleLines } from './trade-rule-lines-renderer';
import type { ClusterSelectionContext, PositionCluster, PositionDisplayMode } from '@/lib/drawings/position-cluster-utils';
import type { PositionBadgeInput } from '@/lib/drawings/position-line-badge-utils';
import type { Bar, SymbolSpec } from '@/lib/market/market.types';
import type { DrawnCapsuleSpec } from './position-badge-canvas-helpers';

export interface PositionBadgeHitBox {
  positionId: string;
  positionIds?: string[];
  clusterId?: string;
  kind: 'entry' | 'sl' | 'tp' | 'overflow';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PositionBadgeRenderOptions {
  mode?: PositionDisplayMode;
  selection?: ClusterSelectionContext;
}

const ENTRY_H = 24;
const PROT_H = 21;

function resolveMarkPrice(symbol: string, side: 'LONG' | 'SHORT', fallback: number, bars: readonly Bar[]): number {
  const q = tickBus.getLatest(symbol);
  if (q && q.bid > 0 && q.ask > 0) return side === 'LONG' ? q.bid : q.ask;
  return bars[bars.length - 1]?.close ?? fallback;
}

function buildProtectionCapsule(
  cluster: PositionCluster, kind: 'tp' | 'sl', rawY: number, amountText: string, secondaryText: string | null, totalClusters: number,
): DrawnCapsuleSpec {
  const isTp = kind === 'tp';
  const staged = isTp ? cluster.tpStaged : cluster.slStaged;
  const baseTag = isTp ? (staged ? 'TP · DRAG' : 'TP') : (staged ? 'SL · DRAG' : 'SL');
  return {
    key: `${cluster.clusterId}:${kind}`,
    positionId: cluster.positionIds[0],
    positionIds: cluster.positionIds,
    clusterId: cluster.clusterId,
    kind,
    rawY,
    priority: staged ? 3 : cluster.selected ? 2 : 0,
    height: PROT_H,
    bg: isTp
      ? (staged ? 'rgba(11, 46, 39, 0.97)' : 'rgba(15, 27, 25, 0.95)')
      : (staged ? 'rgba(60, 17, 23, 0.97)' : 'rgba(31, 16, 19, 0.95)'),
    leadTint: isTp ? 'rgba(8, 153, 129, 0.16)' : 'rgba(242, 54, 69, 0.16)',
    border: isTp
      ? (staged ? '#089981' : cluster.selected ? 'rgba(8, 153, 129, 0.68)' : 'rgba(8, 153, 129, 0.44)')
      : (staged ? '#f23645' : cluster.selected ? 'rgba(242, 54, 69, 0.68)' : 'rgba(242, 54, 69, 0.44)'),
    alpha: cluster.selected || cluster.hovered || totalClusters <= 1 ? 1 : 0.85,
    segments: [
      { text: cluster.count > 1 ? `${baseTag} ×${cluster.count}` : baseTag, color: isTp ? '#4ad9bf' : '#ff7b86', bold: true, dividerAfter: true },
      { text: amountText, color: isTp ? '#e6faf5' : '#fdecef', bold: true, gapAfter: 6 },
      ...(secondaryText ? [{ text: secondaryText, color: isTp ? '#7ed5c5' : '#ee9aa2' }] : []),
    ],
  };
}

function buildDefaultSelection(positions: readonly PositionBadgeInput[]): ClusterSelectionContext {
  const selectedIds: string[] = [];
  const hoveredIds: string[] = [];
  for (const p of positions) {
    if (p.selected) selectedIds.push(p.id);
    if (p.hovered) hoveredIds.push(p.id);
  }
  return { selectedIds, hoveredIds, draftSl: null, draftTp: null };
}

/** Renders right-anchored Tavi position/cluster capsules, anchor lines, and entry density rail. */
export function renderPositionLineBadges(
  ctx: CanvasRenderingContext2D,
  positions: readonly PositionBadgeInput[],
  bars: readonly Bar[],
  canvasWidth: number,
  canvasHeight: number,
  spec: SymbolSpec,
  priceToY: (price: number) => number | null,
  options?: PositionBadgeRenderOptions,
): PositionBadgeHitBox[] {
  if (positions.length === 0 || canvasWidth < 140 || canvasHeight < 40) return [];

  const mode = options?.mode ?? 'auto';
  const selCtx = options?.selection ?? buildDefaultSelection(positions);
  const priceTol = Math.pow(10, -(spec.precision + 1));
  const clusters = clusterPositionsForChart(positions, priceToY, mode, { ...selCtx, priceTol });
  if (clusters.length === 0) return [];

  const singleHoverPos = selCtx.hoveredIds.length === 1
    ? positions.find((p) => p.id === selCtx.hoveredIds[0]) ?? null : null;
  renderClusterLinesAndRail(
    ctx, clusters, canvasWidth, canvasHeight, priceToY,
    singleHoverPos ? { price: singleHoverPos.entry, side: singleHoverPos.side } : null,
  );
  renderArmedTradeRuleLines(ctx, positions, canvasWidth, canvasHeight, spec, priceToY);

  const anySelected = clusters.some((c) => c.selected);
  const capsules: DrawnCapsuleSpec[] = [];

  for (const cluster of clusters) {
    const mark = resolveMarkPrice(cluster.symbol, cluster.side, cluster.avgEntry, bars);
    const m = computeClusterLineMetrics(cluster, mark, spec);
    const isLong = cluster.side === 'LONG';
    const focus = cluster.selected || cluster.hovered;
    const isStack = cluster.count > 1;
    const entryY = cluster.rawY;

    if (Number.isFinite(entryY) && entryY >= -ENTRY_H && entryY <= canvasHeight + ENTRY_H) {
      const pnlColor = m.pnlTone === 'bull' ? '#26d0b1' : m.pnlTone === 'bear' ? '#ff6b78' : '#d2d2da';
      const rColor = m.pnlTone === 'bull' ? '#8ce3d3' : m.pnlTone === 'bear' ? '#f9a3ab' : '#9898a2';
      capsules.push({
        key: `${cluster.clusterId}:entry`, positionId: cluster.positionIds[0], positionIds: cluster.positionIds,
        clusterId: cluster.clusterId, kind: 'entry', rawY: entryY,
        priority: cluster.selected ? 3 : cluster.hovered ? 2 : isStack ? 1.5 : 1, height: ENTRY_H,
        bg: focus ? 'rgba(30, 30, 36, 0.97)' : 'rgba(21, 21, 25, 0.95)',
        leadTint: isLong ? 'rgba(8, 153, 129, 0.16)' : 'rgba(242, 54, 69, 0.16)',
        border: cluster.selected ? 'rgba(255, 255, 255, 0.44)' : cluster.hovered ? 'rgba(255, 255, 255, 0.28)'
          : isStack ? (isLong ? 'rgba(8, 153, 129, 0.42)' : 'rgba(242, 54, 69, 0.42)') : 'rgba(255, 255, 255, 0.15)',
        alpha: anySelected && !focus ? 0.62 : 1, stacked: isStack,
        segments: [
          { text: isStack ? `${m.sideLabel} ×${cluster.count}` : m.sideLabel, color: isLong ? '#4ad9bf' : '#ff7b86', bold: true, gapAfter: 5 },
          { text: m.lotsText, color: '#e6e6eb', dividerAfter: true },
          { text: m.pnlText, color: pnlColor, bold: true, dividerAfter: true },
          { text: isStack ? `${m.liveMetricText} ▾` : m.liveMetricText, color: rColor },
        ],
      });
    }

    if (!shouldShowProtectionBadges(clusters.length, cluster)) continue;
    if (cluster.effectiveTp > 0 && m.tpPayoutText) {
      const tpY = priceToY(cluster.effectiveTp);
      if (tpY !== null && Number.isFinite(tpY) && tpY >= -PROT_H && tpY <= canvasHeight + PROT_H) {
        capsules.push(buildProtectionCapsule(cluster, 'tp', tpY, m.tpPayoutText, m.tpSecondaryText, clusters.length));
      }
    }
    if (cluster.effectiveSl > 0 && m.slRiskText) {
      const slY = priceToY(cluster.effectiveSl);
      if (slY !== null && Number.isFinite(slY) && slY >= -PROT_H && slY <= canvasHeight + PROT_H) {
        capsules.push(buildProtectionCapsule(cluster, 'sl', slY, m.slRiskText, m.slSecondaryText, clusters.length));
      }
    }
  }

  if (capsules.length === 0) return [];
  const minY = 14;
  const maxY = Math.max(14, canvasHeight - 28);
  const capped = capVisiblePillsForViewport(
    capsules.map((c) => ({ id: c.key, rawY: c.rawY, priority: c.priority, spec: c })),
    ENTRY_H, minY, maxY, 3,
  );

  const visibleCaps = capped.visible.map((v) => v.spec);
  if (capped.overflowCount > 0) {
    const visibleKeys = new Set(visibleCaps.map((c) => c.key));
    const hiddenEntryCaps = capsules.filter((c) => !visibleKeys.has(c.key) && c.kind === 'entry');
    const firstHidden = hiddenEntryCaps[0];
    if (firstHidden) {
      const firstPos = positions.find((p) => p.id === firstHidden.positionId);
      const side = firstPos?.side ?? 'LONG';
      const sameSideIds = positions.filter((p) => p.side === side).map((p) => p.id);
      visibleCaps.push({
        key: '__overflow__', positionId: sameSideIds[0] ?? firstHidden.positionId, positionIds: sameSideIds,
        kind: 'overflow', rawY: maxY, priority: 0, height: PROT_H,
        bg: 'rgba(26, 26, 32, 0.96)', leadTint: 'rgba(212, 163, 89, 0.14)',
        border: 'rgba(212, 163, 89, 0.42)', alpha: 0.96,
        segments: [
          { text: `+${capped.overflowCount} more`, color: '#f0c56d', bold: true, gapAfter: 5 },
          { text: 'Inspect ▾', color: '#c4c4ce' },
        ],
      });
    }
  }

  const layout = layoutStackedPills(
    visibleCaps.map((c) => ({ id: c.key, rawY: c.rawY, priority: c.priority })),
    ENTRY_H, minY, maxY, 3,
  );
  const hitBoxes: PositionBadgeHitBox[] = [];
  for (const cap of [...visibleCaps].sort((a, b) => a.priority - b.priority)) {
    const slot = layout.get(cap.key);
    if (!slot) continue;
    const rect = drawPositionCapsule(ctx, cap, slot.y, slot.shifted, canvasWidth);
    hitBoxes.push({ positionId: cap.positionId, positionIds: cap.positionIds, clusterId: cap.clusterId, kind: cap.kind, ...rect });
  }
  return hitBoxes;
}

export function hitTestPositionBadges(boxes: readonly PositionBadgeHitBox[], x: number, y: number): PositionBadgeHitBox | null {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i];
    if (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2) return b;
  }
  return null;
}

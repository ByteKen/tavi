import { useEffect } from 'react';
import { LineStyle } from 'lightweight-charts';
import { CHART_THEME } from '@/constants/chart-theme';
import { getSymbolSpec } from '@/constants/symbols';
import { getMarketDataset } from '@/hooks/use-market-stream';
import { conditionShortLabel } from '@/lib/alerts/alert-utils';
import { resolveAxisLabelVisibility } from '@/lib/drawings/price-axis-label-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { summarizePositionSet } from '@/lib/risk/position-group-utils';
import { useAlertStore } from '@/stores/alert-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { usePendingOrderBarStore } from './pending-order-bar-state';
import { usePositionBarStore } from './position-bar-state';
import type { IChartApi, IPriceLine, ISeriesApi } from 'lightweight-charts';
import type { PendingOrder, Position, SymbolCode, Timeframe } from '@/lib/market/market.types';

interface UseChartPriceLinesParams {
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  symbol: SymbolCode;
  timeframe: Timeframe;
  positions: Position[];
  pendingOrders?: PendingOrder[];
}

interface TrackedAxisLine {
  id: string;
  line: IPriceLine;
  price: number;
  priority: number;
  alwaysVisible: boolean;
  visible: boolean;
}

/**
 * Manages lightweight-charts IPriceLines for alerts, active selected SL/TP guides, and bounded
 * right-axis entry tags (at most 2–6 lines regardless of layer count). Horizontal entry lines and
 * hover highlights render directly on the canvas primitive so hovering never recreates price lines.
 */
export function useChartPriceLines({
  chart,
  series,
  symbol,
  timeframe,
  positions,
  pendingOrders = [],
}: UseChartPriceLinesParams): void {
  const selectedIds = usePositionBarStore((s) => s.selectedIds);
  const draftSl = usePositionBarStore((s) => s.draftSl);
  const draftTp = usePositionBarStore((s) => s.draftTp);
  const selectedOrderId = usePendingOrderBarStore((s) => s.selectedId);
  const orderDraftPrice = usePendingOrderBarStore((s) => s.draftPrice);
  const orderDraftSl = usePendingOrderBarStore((s) => s.draftSl);
  const orderDraftTp = usePendingOrderBarStore((s) => s.draftTp);
  const displayMode = useUiPrefsStore((s) => s.prefs.positionDisplayMode);
  const alerts = useAlertStore((s) => s.alerts);

  useEffect(() => {
    if (!series) return;

    const tracked: TrackedAxisLine[] = [];
    const activePositions = positions.filter((p) => p.symbol === symbol && p.entry > 0);
    const spec = getSymbolSpec(symbol);
    const priceTol = Math.pow(10, -(spec.precision + 1));

    const addLine = (
      id: string,
      price: number,
      priority: number,
      alwaysVisible: boolean,
      opts: Parameters<ISeriesApi<'Candlestick'>['createPriceLine']>[0],
    ) => {
      const line = series.createPriceLine({ ...opts, price, axisLabelVisible: true });
      tracked.push({ id, line, price, priority, alwaysVisible, visible: true });
    };

    const selSet = new Set(selectedIds);
    const selectedPositions = activePositions.filter((p) => selSet.has(p.id));
    const selectedSummary = summarizePositionSet(selectedPositions, priceTol);

    // Bounded axis-label-only entry anchors (canvas draws the actual pixel-locked entry lines).
    if (displayMode !== 'net' && activePositions.length <= 4) {
      for (const pos of activePositions) {
        const isLong = pos.side === 'LONG';
        const isSel = selSet.has(pos.id);
        addLine(`entry:${pos.id}`, pos.entry, isSel ? 3 : 1, false, {
          price: pos.entry,
          color: isLong ? CHART_THEME.entryLong : CHART_THEME.entryShort,
          lineVisible: false,
          axisLabelColor: isSel ? (isLong ? '#0d3d34' : '#4a151b') : (isLong ? '#0b2621' : '#2d1115'),
          axisLabelTextColor: isLong ? '#4ad9bf' : '#ff7b86',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          title: '',
        });
      }
    } else if (activePositions.length > 0) {
      for (const side of ['LONG', 'SHORT'] as const) {
        const sideList = activePositions.filter((p) => p.side === side);
        const sideSum = summarizePositionSet(sideList, priceTol);
        if (!sideSum) continue;
        const isLong = side === 'LONG';
        const isSelSide = selectedSummary?.side === side;
        addLine(`avg:${side}`, sideSum.avgEntry, isSelSide ? 3 : 1, false, {
          price: sideSum.avgEntry,
          color: isLong ? CHART_THEME.entryLong : CHART_THEME.entryShort,
          lineVisible: false,
          axisLabelColor: isSelSide ? (isLong ? '#0d3d34' : '#4a151b') : (isLong ? '#0b2621' : '#2d1115'),
          axisLabelTextColor: isLong ? '#4ad9bf' : '#ff7b86',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          title: '',
        });
      }
    }

    // Active SL/TP lines: shown for the sole open position, or for the selected position/cluster.
    const protTarget = selectedSummary ?? (activePositions.length === 1 ? summarizePositionSet(activePositions, priceTol) : null);
    if (protTarget) {
      const isSelected = Boolean(selectedSummary);
      const effSl = isSelected && draftSl !== null ? draftSl : protTarget.sharedSl;
      const effTp = isSelected && draftTp !== null ? draftTp : protTarget.sharedTp;
      const slStaged = isSelected && draftSl !== null
        && (draftSl > 0 ? Math.abs(draftSl - protTarget.sharedSl) > priceTol || protTarget.slCount < protTarget.count : protTarget.slCount > 0);
      const tpStaged = isSelected && draftTp !== null
        && (draftTp > 0 ? Math.abs(draftTp - protTarget.sharedTp) > priceTol || protTarget.tpCount < protTarget.count : protTarget.tpCount > 0);

      if (effTp > 0) {
        addLine('active:tp', effTp, tpStaged ? 5 : 4, tpStaged, {
          price: effTp,
          color: tpStaged ? CHART_THEME.takeProfit : 'rgba(8, 153, 129, 0.65)',
          axisLabelColor: tpStaged ? CHART_THEME.takeProfit : '#0b2621',
          axisLabelTextColor: tpStaged ? '#ffffff' : '#4ad9bf',
          lineWidth: tpStaged ? 2 : 1,
          lineStyle: LineStyle.Dashed,
          title: '',
        });
      }
      if (effSl > 0) {
        addLine('active:sl', effSl, slStaged ? 5 : 4, slStaged, {
          price: effSl,
          color: slStaged ? CHART_THEME.stopLoss : 'rgba(242, 54, 69, 0.65)',
          axisLabelColor: slStaged ? CHART_THEME.stopLoss : '#2d1115',
          axisLabelTextColor: slStaged ? '#ffffff' : '#ff7b86',
          lineWidth: slStaged ? 2 : 1,
          lineStyle: LineStyle.Dashed,
          title: '',
        });
      }
    }

    for (const ord of pendingOrders.filter((o) => o.symbol === symbol && o.price > 0).slice(0, 4)) {
      const isLong = ord.side === 'LONG';
      const isSel = selectedOrderId === ord.id;
      const effPrice = isSel && orderDraftPrice !== null ? orderDraftPrice : ord.price;
      const priceStaged = isSel && orderDraftPrice !== null && Math.abs(effPrice - ord.price) > priceTol;
      addLine(`pend:${ord.id}`, effPrice, priceStaged ? 5 : isSel ? 4 : 2, priceStaged, {
        price: effPrice,
        color: priceStaged ? '#f0c56d' : isLong ? CHART_THEME.entryLong : CHART_THEME.entryShort,
        lineVisible: false,
        axisLabelColor: priceStaged ? '#9b7426' : isSel ? (isLong ? '#0d3d34' : '#4a151b') : (isLong ? '#0b2621' : '#2d1115'),
        axisLabelTextColor: priceStaged ? '#ffffff' : isLong ? '#4ad9bf' : '#ff7b86',
        lineWidth: 1, lineStyle: LineStyle.Dotted, title: '',
      });
      if (!isSel) continue;
      const effSl = orderDraftSl !== null ? orderDraftSl : ord.sl;
      const effTp = orderDraftTp !== null ? orderDraftTp : ord.tp;
      const slStaged = orderDraftSl !== null && Math.abs(effSl - ord.sl) > priceTol;
      const tpStaged = orderDraftTp !== null && Math.abs(effTp - ord.tp) > priceTol;
      if (effTp > 0) {
        addLine(`pend:${ord.id}:tp`, effTp, tpStaged ? 5 : 4, tpStaged, {
          price: effTp, color: CHART_THEME.takeProfit, lineVisible: false,
          axisLabelColor: tpStaged ? CHART_THEME.takeProfit : '#0b2621', axisLabelTextColor: tpStaged ? '#ffffff' : '#4ad9bf',
          lineWidth: 1, lineStyle: LineStyle.Dashed, title: '',
        });
      }
      if (effSl > 0) {
        addLine(`pend:${ord.id}:sl`, effSl, slStaged ? 5 : 4, slStaged, {
          price: effSl, color: CHART_THEME.stopLoss, lineVisible: false,
          axisLabelColor: slStaged ? CHART_THEME.stopLoss : '#2d1115', axisLabelTextColor: slStaged ? '#ffffff' : '#ff7b86',
          lineWidth: 1, lineStyle: LineStyle.Dashed, title: '',
        });
      }
    }

    for (const al of alerts) {
      if (!al.enabled || al.symbol.toUpperCase() !== symbol.toUpperCase() || al.targetPrice <= 0) continue;
      addLine(`alert:${al.id}`, al.targetPrice, 0, false, {
        price: al.targetPrice,
        color: 'rgba(229, 184, 75, 0.72)',
        axisLabelColor: '#3a2d0d',
        axisLabelTextColor: '#f4cf6a',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        title: al.name ? `ALERT · ${al.name}` : `ALERT ${conditionShortLabel(al.condition)}`,
      });
    }

    const syncAxisVisibility = () => {
      if (tracked.length === 0) return;
      const latest = tickBus.getLatest(symbol);
      const bars = getMarketDataset(symbol, timeframe).bars;
      const lastPrice = latest?.bar.close ?? latest?.bid ?? bars[bars.length - 1]?.close ?? null;
      const visMap = resolveAxisLabelVisibility(
        tracked,
        lastPrice,
        (p) => {
          try { const c = series.priceToCoordinate(p); return c === null ? null : Number(c); }
          catch { return null; }
        },
        20,
      );
      for (const item of tracked) {
        const next = visMap.get(item.id) ?? true;
        if (next !== item.visible) {
          item.visible = next;
          try { item.line.applyOptions({ axisLabelVisible: next }); } catch { /* disposed */ }
        }
      }
    };

    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => { rafId = null; syncAxisVisibility(); });
    };

    syncAxisVisibility();
    scheduleSync();
    const unsubTick = tickBus.subscribe(symbol, scheduleSync);
    const ts = chart?.timeScale();
    ts?.subscribeVisibleLogicalRangeChange(scheduleSync);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      unsubTick();
      try { ts?.unsubscribeVisibleLogicalRangeChange(scheduleSync); } catch { /* disposed */ }
      for (const item of tracked) {
        try { series.removePriceLine(item.line); } catch { /* disposed */ }
      }
    };
  }, [chart, series, symbol, timeframe, positions, pendingOrders, alerts, selectedIds, draftSl, draftTp, selectedOrderId, orderDraftPrice, orderDraftSl, orderDraftTp, displayMode]);
}

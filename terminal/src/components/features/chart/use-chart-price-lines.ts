import { useEffect } from 'react';
import { LineStyle } from 'lightweight-charts';
import { CHART_THEME } from '@/constants/chart-theme';
import { getMarketDataset } from '@/hooks/use-market-stream';
import { conditionShortLabel } from '@/lib/alerts/alert-utils';
import { resolveAxisLabelVisibility } from '@/lib/drawings/price-axis-label-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { useAlertStore } from '@/stores/alert-state';
import { usePositionBarStore } from './position-bar-state';
import type { IChartApi, IPriceLine, ISeriesApi } from 'lightweight-charts';
import type { Position, SymbolCode, Timeframe } from '@/lib/market/market.types';

interface UseChartPriceLinesParams {
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  symbol: SymbolCode;
  timeframe: Timeframe;
  positions: Position[];
}

interface TrackedAxisLine {
  id: string;
  line: IPriceLine;
  price: number;
  priority: number;
  alwaysVisible: boolean;
  visible: boolean;
}

export function useChartPriceLines({
  chart,
  series,
  symbol,
  timeframe,
  positions,
}: UseChartPriceLinesParams): void {
  const selectedPosId = usePositionBarStore((s) => s.selectedId);
  const hoveredPosId = usePositionBarStore((s) => s.hoveredId);
  const draftSl = usePositionBarStore((s) => s.draftSl);
  const draftTp = usePositionBarStore((s) => s.draftTp);
  const alerts = useAlertStore((s) => s.alerts);

  useEffect(() => {
    if (!series) return;

    const tracked: TrackedAxisLine[] = [];
    const activePositions = positions.filter((p) => p.symbol === symbol);
    const anySelected = Boolean(selectedPosId && activePositions.some((p) => p.id === selectedPosId));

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

    for (const pos of activePositions) {
      const isSelected = pos.id === selectedPosId;
      const isHovered = pos.id === hoveredPosId;
      const dimmed = anySelected && !isSelected && !isHovered;
      const effSl = isSelected && draftSl !== null ? draftSl : pos.sl;
      const effTp = isSelected && draftTp !== null ? draftTp : pos.tp;
      const slStaged = isSelected && draftSl !== null && draftSl !== pos.sl;
      const tpStaged = isSelected && draftTp !== null && draftTp !== pos.tp;
      const isLong = pos.side === 'LONG';
      const entryLineColor = isSelected
        ? (isLong ? CHART_THEME.entryLong : CHART_THEME.entryShort)
        : isHovered
          ? (isLong ? 'rgba(8, 153, 129, 0.85)' : 'rgba(242, 54, 69, 0.85)')
          : dimmed
            ? (isLong ? 'rgba(8, 153, 129, 0.28)' : 'rgba(242, 54, 69, 0.28)')
            : (isLong ? 'rgba(8, 153, 129, 0.58)' : 'rgba(242, 54, 69, 0.58)');

      addLine(`${pos.id}:entry`, pos.entry, isSelected ? 3 : isHovered ? 2 : 1, false, {
        price: pos.entry,
        color: entryLineColor,
        axisLabelColor: isSelected ? (isLong ? '#0d3d34' : '#4a151b') : (isLong ? '#0b2621' : '#2d1115'),
        axisLabelTextColor: isLong ? '#4ad9bf' : '#ff7b86',
        lineWidth: isSelected ? 2 : 1,
        lineStyle: LineStyle.Solid,
        title: '',
      });
      if (effTp > 0) {
        addLine(`${pos.id}:tp`, effTp, tpStaged ? 5 : isSelected ? 4 : 2, tpStaged, {
          price: effTp,
          color: tpStaged ? CHART_THEME.takeProfit : dimmed ? 'rgba(8, 153, 129, 0.25)' : 'rgba(8, 153, 129, 0.62)',
          axisLabelColor: tpStaged ? CHART_THEME.takeProfit : '#0b2621',
          axisLabelTextColor: tpStaged ? '#ffffff' : '#4ad9bf',
          lineWidth: tpStaged ? 2 : 1,
          lineStyle: LineStyle.Dashed,
          title: '',
        });
      }
      if (effSl > 0) {
        addLine(`${pos.id}:sl`, effSl, slStaged ? 5 : isSelected ? 4 : 2, slStaged, {
          price: effSl,
          color: slStaged ? CHART_THEME.stopLoss : dimmed ? 'rgba(242, 54, 69, 0.25)' : 'rgba(242, 54, 69, 0.62)',
          axisLabelColor: slStaged ? CHART_THEME.stopLoss : '#2d1115',
          axisLabelTextColor: slStaged ? '#ffffff' : '#ff7b86',
          lineWidth: slStaged ? 2 : 1,
          lineStyle: LineStyle.Dashed,
          title: '',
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
          try {
            const c = series.priceToCoordinate(p);
            return c === null ? null : Number(c);
          } catch {
            return null;
          }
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
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncAxisVisibility();
      });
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
  }, [chart, series, symbol, timeframe, positions, alerts, selectedPosId, hoveredPosId, draftSl, draftTp]);
}

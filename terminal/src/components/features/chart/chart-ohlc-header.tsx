import { useEffect, useRef } from 'react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { getSymbolSpec } from '@/constants/symbols';
import { getCurrentReplayBar } from '@/lib/backtest/replay-timeframe-utils';
import { getMarketDataset, subscribeMarketDataset } from '@/lib/market/market-history-cache';
import { tickBus } from '@/lib/market/tick-bus';
import { formatPrice, formatSignedPct } from '@/lib/risk/risk-utils';
import { useChartAppearanceStore } from '@/stores/chart-appearance-state';
import { formatActiveFeedLabel, useDataSourceStore } from '@/stores/data-source-state';
import { useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { ChartIndicatorLegend } from './chart-indicator-legend';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

export interface HoveredBarSnapshot {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface ChartOhlcHeaderProps {
  hoveredRef: React.MutableRefObject<HoveredBarSnapshot | null>;
  onHoverBinder: (fn: (snap: HoveredBarSnapshot | null) => void) => void;
  symbolOverride?: SymbolCode;
  timeframeOverride?: Timeframe;
  compact?: boolean;
}

function isValidOhlc(bar: HoveredBarSnapshot | null | undefined): bar is HoveredBarSnapshot {
  return Boolean(bar && Number.isFinite(bar.open) && bar.open > 0 && Number.isFinite(bar.close) && bar.close > 0);
}

export function ChartOhlcHeader({
  onHoverBinder, symbolOverride, timeframeOverride, compact = false,
}: ChartOhlcHeaderProps) {
  const wsSymbol = useWorkspaceStore((s) => s.symbol);
  const wsTimeframe = useWorkspaceStore((s) => s.timeframe);
  const symbol = symbolOverride ?? wsSymbol;
  const timeframe = timeframeOverride ?? wsTimeframe;
  const connected = useWorkspaceStore((s) => s.bridge.connected);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataStatus = useDataSourceStore((s) => s.status);
  const feedLabel = formatActiveFeedLabel(dataConfig, dataStatus, connected);
  const appearance = useChartAppearanceStore((s) => s.appearance);
  const replayStatus = useReplayStore((s) => s.status);
  const replaySourceLabel = useReplayStore((s) => s.sourceLabel);
  const replayCursor = useReplayStore((s) => s.cursorIndex);
  const replayBars = useReplayStore((s) => s.sourceBars);
  const replayFormingBar = useReplayStore((s) => s.formingBar);
  const replayActive = replayStatus === 'active' && replayBars.length > 0;

  const openRef = useRef<HTMLSpanElement>(null);
  const highRef = useRef<HTMLSpanElement>(null);
  const lowRef = useRef<HTMLSpanElement>(null);
  const closeRef = useRef<HTMLSpanElement>(null);
  const deltaRef = useRef<HTMLSpanElement>(null);
  const volRef = useRef<HTMLSpanElement>(null);
  const isHoveringRef = useRef(false);

  const spec = getSymbolSpec(symbol);

  const clearOhlc = () => {
    for (const r of [openRef, highRef, lowRef, closeRef, deltaRef, volRef]) {
      if (r.current) r.current.textContent = '—';
    }
  };

  const writeOhlc = (bar: HoveredBarSnapshot) => {
    if (!isValidOhlc(bar)) return;
    const bull = bar.close >= bar.open;
    const tone = bull ? appearance.bullBody : appearance.bearBody;
    const diff = bar.close - bar.open;
    const pct = bar.open > 0 ? (diff / bar.open) * 100 : 0;

    if (openRef.current) openRef.current.textContent = formatPrice(bar.open, spec.precision);
    if (highRef.current) highRef.current.textContent = formatPrice(bar.high, spec.precision);
    if (lowRef.current) lowRef.current.textContent = formatPrice(bar.low, spec.precision);
    if (closeRef.current) {
      closeRef.current.textContent = formatPrice(bar.close, spec.precision);
      closeRef.current.style.color = tone;
    }
    if (deltaRef.current) {
      deltaRef.current.textContent = `${diff >= 0 ? '+' : ''}${diff.toFixed(spec.precision)} (${formatSignedPct(pct)})`;
      deltaRef.current.style.color = tone;
    }
    if (volRef.current) {
      volRef.current.textContent =
        bar.volume >= 1000 ? `${(bar.volume / 1000).toFixed(2)}K` : `${bar.volume}`;
    }
  };

  const latestDatasetBar = (): HoveredBarSnapshot | null => {
    const bars = getMarketDataset(symbol, timeframe).bars;
    const last = bars[bars.length - 1];
    return isValidOhlc(last) ? last : null;
  };

  useEffect(() => {
    onHoverBinder((snap) => {
      if (snap && isValidOhlc(snap)) {
        isHoveringRef.current = true;
        writeOhlc(snap);
      } else {
        isHoveringRef.current = false;
        const st = useReplayStore.getState();
        const curReplayBar = st.status === 'active' ? getCurrentReplayBar(st.sourceBars, st.cursorIndex, st.formingBar) : null;
        if (curReplayBar) {
          writeOhlc(curReplayBar);
        } else {
          const ownBar = latestDatasetBar();
          if (ownBar) writeOhlc(ownBar);
          else clearOhlc();
        }
      }
    });
  });

  useEffect(() => {
    const bar = replayActive ? getCurrentReplayBar(replayBars, replayCursor, replayFormingBar) : null;
    if (bar && !isHoveringRef.current) writeOhlc(bar);
  }, [replayActive, replayCursor, replayBars, replayFormingBar, spec.precision, appearance.bullBody, appearance.bearBody]);

  useEffect(() => {
    if (!replayActive) {
      const ownBar = latestDatasetBar();
      if (ownBar) writeOhlc(ownBar);
      else clearOhlc();
    }
    const unsubDs = subscribeMarketDataset(symbol, timeframe, (ds) => {
      if (useReplayStore.getState().status === 'active' || isHoveringRef.current) return;
      const last = ds.bars[ds.bars.length - 1];
      if (isValidOhlc(last)) writeOhlc(last);
    });
    const unsubTick = tickBus.subscribe(symbol, (quote) => {
      if (useReplayStore.getState().status === 'active' || isHoveringRef.current) return;
      // Read this pane's own timeframe bar so 15m/1H/4H panes never cross-contaminate or display EMPTY_BAR (0.00)
      const ownBar = latestDatasetBar();
      if (ownBar) {
        const liveClose = Number.isFinite(quote.bid) && quote.bid > 0 ? quote.bid : ownBar.close;
        writeOhlc({
          ...ownBar,
          high: Math.max(ownBar.high, liveClose),
          low: Math.min(ownBar.low, liveClose),
          close: liveClose,
        });
      } else if (isValidOhlc(quote.bar) && timeframe === useWorkspaceStore.getState().timeframe) {
        writeOhlc(quote.bar);
      }
    });
    return () => { unsubDs(); unsubTick(); };
  }, [symbol, timeframe, replayActive, spec.precision, appearance.bullBody, appearance.bearBody, appearance.showOhlc, appearance.showOhlcVolume]);

  return (
    <div className={compact ? 'pointer-events-none flex w-full flex-col gap-0.5 px-2.5 pt-1.5' : 'pointer-events-none flex w-full flex-col gap-0.5 px-3 pt-2'}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px]">
        {!compact && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <SymbolIcon symbol={spec.code} size="xs" />
              <span className="font-semibold text-ink">{spec.code}</span>
            </span>
            <span className="text-ink-muted">·</span>
            <span className="font-num text-ink-secondary">{timeframe}</span>
            <span className="text-ink-muted">·</span>
            {replayActive ? (
              <span className="rounded-[3px] border border-amber-500/60 bg-amber-500/15 px-1.5 py-0.2 font-num text-[9.5px] font-semibold uppercase tracking-[0.04em] text-amber-300">
                REPLAY · {replaySourceLabel}
              </span>
            ) : (
              <span className="text-[10.5px] text-ink-muted">
                {feedLabel}
              </span>
            )}
          </>
        )}

        {(appearance.showOhlc || appearance.showOhlcVolume) && (
          <div className="flex items-center gap-1.5 font-num text-[11px] text-ink-secondary">
            {appearance.showOhlc && (
              <>
                <OhlcCell label="O" refObj={openRef} />
                <OhlcCell label="H" refObj={highRef} />
                <OhlcCell label="L" refObj={lowRef} />
                <OhlcCell label="C" refObj={closeRef} />
                <span ref={deltaRef} className="text-bull-bright" />
              </>
            )}
            {appearance.showOhlcVolume && (
              <span className="text-ink-muted">
                Vol <span ref={volRef} className="text-ink-secondary" />
              </span>
            )}
          </div>
        )}
      </div>

      {!compact && appearance.showIndicatorValues && <ChartIndicatorLegend />}
    </div>
  );
}

function OhlcCell({ label, refObj }: { label: string; refObj: React.RefObject<HTMLSpanElement | null> }) {
  return (
    <span>
      <span className="text-ink-muted">{label} </span>
      <span ref={refObj} className="text-ink" />
    </span>
  );
}

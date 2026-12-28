import { create } from 'zustand';
import { getSymbolSpec } from '@/constants/symbols';
import { DEFAULT_BACKTEST_CONFIG } from '@/lib/backtest/backtest.types';
import {
  cancelPaperOrder, closePaperPosition, createPaperAccount, modifyPaperPosition,
  placePaperOrder, simulatedQuoteFromBar, stepPaperBrokerBar,
} from '@/lib/backtest/replay-broker-engine';
import {
  advanceReplayBrokerStep, getCurrentReplayBar, getVisibleReplayBars,
  inferSeriesStepSec, projectReplayToTimeframe, resolveCsvReplayBars,
} from '@/lib/backtest/replay-timeframe-utils';
import { getTimeframeSeconds } from '@/lib/market/timeframe-utils';
import type {
  BacktestConfig, PaperAccountState, PaperOrderRequest, ReplaySpeed, ReplayStatus,
} from '@/lib/backtest/backtest.types';
import type { CachedReplaySeriesMap } from '@/lib/backtest/replay-timeframe-utils';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';

export type ReplayLastAction = 'init' | 'step-forward' | 'seek' | 'exit';
export type ReplayTfSwitchResult = 'switched' | 'pending' | 'unsupported';

interface ReplayStore {
  status: ReplayStatus;
  playing: boolean;
  speed: ReplaySpeed;
  symbol: SymbolCode;
  timeframe: Timeframe;
  pendingTimeframe: Timeframe | null;
  sourceLabel: string;
  sourceBars: Bar[];
  cachedBarsByTf: CachedReplaySeriesMap;
  baseResolutionSec: number;
  cursorIndex: number;
  clockEndSec: number;
  formingBar: Bar | null;
  lastAction: ReplayLastAction;
  config: BacktestConfig;
  paper: PaperAccountState;
  paperNotice: string | null;
  paperError: string | null;

  enterPickMode: (symbol: SymbolCode, timeframe: Timeframe) => void;
  cancelPickMode: () => void;
  startReplayAt: (index: number, bars: readonly Bar[], symbol: SymbolCode, timeframe: Timeframe, sourceLabel?: string) => void;
  switchTimeframe: (targetTf: Timeframe, candidateBars?: readonly Bar[]) => ReplayTfSwitchResult;
  setReplayNotice: (notice: string | null) => void;
  exitReplay: () => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: ReplaySpeed) => void;
  stepForward: () => void;
  stepBackward: () => void;
  seekToIndex: (index: number) => void;
  updateConfig: (patch: Partial<BacktestConfig>) => void;
  resetPaperAccount: () => void;
  placePaperOrder: (req: PaperOrderRequest) => void;
  modifyPaperPosition: (id: string, sl: number, tp: number) => void;
  closePaperPosition: (id: string, fraction?: number) => void;
  cancelPaperOrder: (id: string) => void;
  clearPaperMessages: () => void;
}

export const useReplayStore = create<ReplayStore>((set, get) => ({
  status: 'idle', playing: false, speed: 2, symbol: 'XAUUSD', timeframe: '15m',
  pendingTimeframe: null, sourceLabel: 'MT5', sourceBars: [], cachedBarsByTf: {},
  baseResolutionSec: 900, cursorIndex: 0, clockEndSec: 0, formingBar: null, lastAction: 'exit',
  config: { ...DEFAULT_BACKTEST_CONFIG }, paper: createPaperAccount(DEFAULT_BACKTEST_CONFIG.initialCapital),
  paperNotice: null, paperError: null,

  enterPickMode: (symbol, timeframe) =>
    set((s) => ({
      status: 'picking', playing: false, symbol, timeframe, pendingTimeframe: null, paperError: null,
      paperNotice: s.status === 'active' ? 'Click a candle to move Replay start point' : null,
    })),

  cancelPickMode: () => set((s) => {
    const resume = s.sourceBars.length > 0 && s.lastAction !== 'exit';
    return { status: resume ? 'active' : 'idle', lastAction: resume ? 'seek' : 'exit', pendingTimeframe: null, paperNotice: null };
  }),

  startReplayAt: (index, bars, symbol, timeframe, sourceLabel = 'MT5') => {
    if (bars.length < 2) { set({ status: 'idle', paperError: 'Need at least 2 historical bars to start Bar Replay.' }); return; }
    const clamped = Math.max(1, Math.min(bars.length - 1, Math.floor(index)));
    const copied = [...bars];
    const { config } = get();
    const freshPaper = stepPaperBrokerBar(createPaperAccount(config.initialCapital), copied[clamped], clamped, getSymbolSpec(symbol), config);
    set({
      status: 'active', playing: false, symbol, timeframe, pendingTimeframe: null, sourceLabel,
      sourceBars: copied, cachedBarsByTf: { [timeframe]: copied }, baseResolutionSec: inferSeriesStepSec(copied, timeframe),
      cursorIndex: clamped, clockEndSec: copied[clamped].time + getTimeframeSeconds(timeframe),
      formingBar: null, lastAction: 'init', paper: freshPaper, paperNotice: null, paperError: null,
    });
  },

  switchTimeframe: (targetTf, candidateBars) => {
    const s = get();
    if (s.status === 'picking') {
      set({ timeframe: targetTf, sourceBars: candidateBars && candidateBars.length >= 2 ? [...candidateBars] : [], pendingTimeframe: null });
      return 'switched';
    }
    if (s.status !== 'active' || s.clockEndSec <= 0) return 'unsupported';

    if (s.sourceLabel.startsWith('CSV:')) {
      const resampled = resolveCsvReplayBars(s.cachedBarsByTf, s.baseResolutionSec, targetTf);
      if (!resampled) {
        set({ playing: false, pendingTimeframe: null, paperNotice: `CSV replay cannot zoom below ${Math.round(s.baseResolutionSec / 60)}m resolution.` });
        return 'unsupported';
      }
      const proj = projectReplayToTimeframe(resampled, targetTf, s.clockEndSec, s.cachedBarsByTf);
      if (!proj.ok) {
        set({ playing: false, pendingTimeframe: null, paperNotice: `Not enough ${targetTf} CSV bars before the replay cut.` });
        return 'unsupported';
      }
      set({
        timeframe: targetTf, sourceBars: resampled, cursorIndex: proj.cursorIndex, formingBar: proj.formingBar,
        cachedBarsByTf: { ...s.cachedBarsByTf, [targetTf]: resampled },
        playing: false, pendingTimeframe: null, lastAction: 'seek', paperNotice: null, paperError: null,
      });
      return 'switched';
    }

    const cached = s.cachedBarsByTf[targetTf];
    const pool = candidateBars && candidateBars.length >= 2 && (!cached || candidateBars.length >= cached.length) ? candidateBars : cached;
    if (!pool || pool.length < 2) { set({ playing: false, pendingTimeframe: targetTf }); return 'pending'; }
    const proj = projectReplayToTimeframe(pool, targetTf, s.clockEndSec, s.cachedBarsByTf);
    if (!proj.ok) { set({ playing: false, pendingTimeframe: targetTf }); return 'pending'; }
    const copied = [...pool];
    set({
      timeframe: targetTf, sourceBars: copied, cursorIndex: proj.cursorIndex, formingBar: proj.formingBar,
      cachedBarsByTf: { ...s.cachedBarsByTf, [targetTf]: copied },
      playing: false, pendingTimeframe: null, lastAction: 'seek', paperNotice: null, paperError: null,
    });
    return 'switched';
  },

  setReplayNotice: (paperNotice) => set({ paperNotice, pendingTimeframe: null }),

  exitReplay: () => set({
    status: 'idle', playing: false, pendingTimeframe: null, sourceBars: [], cachedBarsByTf: {},
    cursorIndex: 0, clockEndSec: 0, formingBar: null, lastAction: 'exit', paperNotice: null, paperError: null,
  }),

  togglePlay: () => set((s) => {
    if (s.status !== 'active' || s.sourceBars.length === 0) return s;
    return !s.formingBar && s.cursorIndex >= s.sourceBars.length - 1 ? { playing: false } : { playing: !s.playing };
  }),

  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),

  stepForward: () => {
    const s = get();
    if (s.status !== 'active' || s.sourceBars.length === 0) return;
    const next = advanceReplayBrokerStep({
      sourceBars: s.sourceBars, cachedBarsByTf: s.cachedBarsByTf, timeframe: s.timeframe,
      cursorIndex: s.cursorIndex, clockEndSec: s.clockEndSec, formingBar: s.formingBar,
      paper: s.paper, spec: getSymbolSpec(s.symbol), config: s.config, playing: s.playing,
    });
    if (!next) { set({ playing: false }); return; }
    set({ ...next, lastAction: 'step-forward' });
  },

  stepBackward: () => {
    const s = get();
    if (s.status !== 'active' || s.cursorIndex <= 1) return;
    const prevIdx = s.cursorIndex - 1;
    set({ cursorIndex: prevIdx, clockEndSec: s.sourceBars[prevIdx].time + getTimeframeSeconds(s.timeframe), formingBar: null, playing: false, lastAction: 'seek' });
  },

  seekToIndex: (index) => {
    const s = get();
    if (s.status !== 'active' || s.sourceBars.length === 0) return;
    const clamped = Math.max(1, Math.min(s.sourceBars.length - 1, Math.floor(index)));
    set({ cursorIndex: clamped, clockEndSec: s.sourceBars[clamped].time + getTimeframeSeconds(s.timeframe), formingBar: null, playing: false, lastAction: 'seek' });
  },

  updateConfig: (patch) => set((s) => ({ config: { ...s.config, ...patch } })),

  resetPaperAccount: () => {
    const s = get();
    const curBar = getCurrentReplayBar(s.sourceBars, s.cursorIndex, s.formingBar);
    const fresh = createPaperAccount(s.config.initialCapital);
    set({ paper: curBar ? stepPaperBrokerBar(fresh, curBar, s.cursorIndex, getSymbolSpec(s.symbol), s.config) : fresh, paperNotice: 'Paper account reset', paperError: null });
  },

  placePaperOrder: (req) => {
    const s = get();
    const curBar = s.status === 'active' ? getCurrentReplayBar(s.sourceBars, s.cursorIndex, s.formingBar) : null;
    if (!curBar) return;
    const spec = getSymbolSpec(s.symbol);
    const res = placePaperOrder(s.paper, { ...req, symbol: s.symbol }, curBar, s.cursorIndex, spec, s.config);
    if (res.error) { set({ paperError: res.error, paperNotice: null }); return; }
    const notice = res.filled
      ? `SIM Filled ${res.filled.side} ${res.filled.lots.toFixed(2)} ${s.symbol} @ ${res.filled.entry.toFixed(spec.precision)}`
      : res.pending ? `SIM Placed ${res.pending.side} ${res.pending.orderType} @ ${res.pending.price.toFixed(spec.precision)}` : null;
    set({ paper: res.account, paperNotice: notice, paperError: null });
  },

  modifyPaperPosition: (id, sl, tp) => {
    const s = get();
    if (s.status === 'active') set({ paper: modifyPaperPosition(s.paper, id, sl, tp, getSymbolSpec(s.symbol)), paperNotice: 'SIM SL/TP updated', paperError: null });
  },

  closePaperPosition: (id, fraction = 1) => {
    const s = get();
    const curBar = s.status === 'active' ? getCurrentReplayBar(s.sourceBars, s.cursorIndex, s.formingBar) : null;
    if (!curBar) return;
    const res = closePaperPosition(s.paper, id, curBar, s.cursorIndex, fraction, getSymbolSpec(s.symbol), s.config);
    if (!res.closed) return;
    const sign = res.closed.netPnl >= 0 ? '+' : '';
    set({ paper: res.account, paperNotice: `SIM Closed ${res.closed.lots.toFixed(2)} ${s.symbol} (${sign}$${res.closed.netPnl.toFixed(2)})`, paperError: null });
  },

  cancelPaperOrder: (id) => {
    const s = get();
    if (s.status === 'active') set({ paper: cancelPaperOrder(s.paper, id), paperNotice: 'SIM pending order cancelled', paperError: null });
  },

  clearPaperMessages: () => set({ paperNotice: null, paperError: null }),
}));

export function getEffectiveChartBars(symbol: SymbolCode, timeframe: Timeframe, liveBars: Bar[]): Bar[] {
  const st = useReplayStore.getState();
  if (st.symbol !== symbol) return liveBars;
  if (st.status === 'active') {
    if (st.timeframe === timeframe && st.sourceBars.length > 0) return getVisibleReplayBars(st.sourceBars, st.cursorIndex, st.formingBar);
    if (st.clockEndSec > 0) {
      const pool = st.sourceLabel.startsWith('CSV:')
        ? resolveCsvReplayBars(st.cachedBarsByTf, st.baseResolutionSec, timeframe)
        : (liveBars.length >= 2 ? liveBars : st.cachedBarsByTf[timeframe]);
      if (pool && pool.length >= 2) {
        const proj = projectReplayToTimeframe(pool, timeframe, st.clockEndSec, st.cachedBarsByTf);
        if (proj.ok) return getVisibleReplayBars(pool, proj.cursorIndex, proj.formingBar);
      }
      return [];
    }
  }
  if (st.status === 'picking' && st.timeframe === timeframe && st.sourceBars.length > 0) return st.sourceBars;
  return liveBars;
}

export function getReplaySimulatedQuote(): { bid: number; ask: number; mid: number; spreadPips: number; bar: Bar } | null {
  const st = useReplayStore.getState();
  if (st.status !== 'active' || st.sourceBars.length === 0) return null;
  const bar = getCurrentReplayBar(st.sourceBars, st.cursorIndex, st.formingBar);
  if (!bar) return null;
  return { ...simulatedQuoteFromBar(bar, getSymbolSpec(st.symbol), st.config.spreadPips), bar };
}

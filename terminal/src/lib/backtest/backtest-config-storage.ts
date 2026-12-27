import { DEFAULT_BACKTEST_CONFIG } from './backtest.types';
import type { BacktestConfig } from './backtest.types';

const CONFIG_STORAGE_KEY = 'tavi.backtest.config.v1';

export function loadBacktestConfig(): BacktestConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_BACKTEST_CONFIG };
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BACKTEST_CONFIG };
    const parsed = JSON.parse(raw) as Partial<BacktestConfig>;
    return {
      initialCapital: typeof parsed.initialCapital === 'number' && parsed.initialCapital > 0 ? parsed.initialCapital : DEFAULT_BACKTEST_CONFIG.initialCapital,
      defaultLots: typeof parsed.defaultLots === 'number' && parsed.defaultLots > 0 ? parsed.defaultLots : DEFAULT_BACKTEST_CONFIG.defaultLots,
      riskPct: typeof parsed.riskPct === 'number' && parsed.riskPct > 0 && parsed.riskPct <= 20 ? parsed.riskPct : DEFAULT_BACKTEST_CONFIG.riskPct,
      sizingMode: parsed.sizingMode === 'units' || parsed.sizingMode === 'risk' ? parsed.sizingMode : 'lots',
      spreadPips: typeof parsed.spreadPips === 'number' && parsed.spreadPips >= 0 ? parsed.spreadPips : DEFAULT_BACKTEST_CONFIG.spreadPips,
      commissionPerLot: typeof parsed.commissionPerLot === 'number' && parsed.commissionPerLot >= 0 ? parsed.commissionPerLot : DEFAULT_BACKTEST_CONFIG.commissionPerLot,
      slippagePips: typeof parsed.slippagePips === 'number' && parsed.slippagePips >= 0 ? parsed.slippagePips : DEFAULT_BACKTEST_CONFIG.slippagePips,
      fillTiming: parsed.fillTiming === 'on_close' ? 'on_close' : 'next_open',
      intrabarMode: parsed.intrabarMode === 'sl_first' ? 'sl_first' : 'ohlc_4tick',
      useBarMagnifier: Boolean(parsed.useBarMagnifier),
      fromDate: typeof parsed.fromDate === 'string' ? parsed.fromDate : '',
      toDate: typeof parsed.toDate === 'string' ? parsed.toDate : '',
      maxBars: typeof parsed.maxBars === 'number' && Number.isFinite(parsed.maxBars) && parsed.maxBars >= 50
        ? Math.round(parsed.maxBars)
        : null,
    };
  } catch {
    return { ...DEFAULT_BACKTEST_CONFIG };
  }
}

export function saveBacktestConfig(cfg: BacktestConfig): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg)); } catch { /* ignore */ }
}

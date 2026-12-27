import { getMarketDataset } from '@/lib/market/market-history-cache';
import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { extractLowerTfRequests } from '@/lib/script/script-ltf';
import { parsePineTimeframeSec } from '@/lib/script/script-time';
import { loadWarehouseBars } from './backtest-engine-client';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { BacktestConfig } from './backtest.types';

const SECURITY_SYM_RE = /\brequest\.security\s*\(\s*["']([^"']+)["']/g;
const SECURITY_SYNTH_RE = /\brequest\.security\s*\(\s*ticker\.(?:heikinashi|renko|standard)\s*\(\s*["']([^"']+)["']/g;
const SECURITY_VAR_RE = /\brequest\.security\s*\(\s*([A-Za-z_]\w*)\s*,/g;
const INPUT_SYM_RE = /\b([A-Za-z_]\w*)\s*=\s*input\.symbol\s*\(\s*["']([^"']+)["']/g;
const MAGNIFIER_DECL_RE = /\buse_bar_magnifier\s*=\s*true\b/;
const MAX_MAGNIFIER_BARS = 200_000;

const SEC_TO_TAVI_TF: Record<number, Timeframe> = {
  60: '1m', 300: '5m', 900: '15m', 3_600: '1H', 14_400: '4H', 86_400: '1D', 604_800: '1W',
};

/** Maps a Pine timeframe string (`"1"`, `"5"`, `"15"`, `"60"`, `"1m"`) to a Tavi `Timeframe` if supported. */
export function pineTfToTaviTimeframe(tfRaw: string, chartStepSec: number): Timeframe | null {
  const sec = parsePineTimeframeSec(tfRaw, chartStepSec);
  return SEC_TO_TAVI_TF[sec] ?? null;
}

/** Extracts secondary symbol names from literal `request.security`, synthetic `ticker.*`, and `input.symbol` bindings. */
export function extractSecondarySecuritySymbols(code: string, primarySymbol: string): string[] {
  const seen = new Set<string>();
  const primaryUpper = primarySymbol.trim().toUpperCase();
  const addSym = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const stripped = clean.includes(':') ? clean.split(':').pop()!.trim() : clean;
    if (!stripped || stripped.toUpperCase() === primaryUpper) return;
    seen.add(stripped);
  };
  for (const m of code.matchAll(SECURITY_SYM_RE)) addSym(m[1] ?? '');
  for (const m of code.matchAll(SECURITY_SYNTH_RE)) addSym(m[1] ?? '');
  const inputSyms = new Map<string, string>();
  for (const m of code.matchAll(INPUT_SYM_RE)) if (m[1] && m[2]) inputSyms.set(m[1], m[2]);
  for (const m of code.matchAll(SECURITY_VAR_RE)) {
    const bound = m[1] ? inputSyms.get(m[1]) : undefined;
    if (bound) addSym(bound);
  }
  return [...seen].slice(0, 6);
}

/** Returns true when Bar Magnifier should be loaded from local SQLite warehouse bars. */
export function shouldUseBarMagnifier(code: string, config: BacktestConfig): boolean {
  return Boolean(config.useBarMagnifier) || MAGNIFIER_DECL_RE.test(code);
}

/** Picks the best lower timeframe (`1m` or `5m`) strictly finer than the active chart timeframe. */
export function resolveMagnifierCandidates(tf: Timeframe): Timeframe[] {
  const step = timeframeSeconds(tf);
  if (step <= 60) return [];
  if (step <= 900) return ['1m'];
  if (step <= 3_600) return ['1m', '5m'];
  return ['5m', '1m'];
}

async function loadBestSymbolBars(
  sym: SymbolCode,
  tf: Timeframe,
  fromTime: number | null,
  toTime: number | null,
  maxBars: number,
): Promise<Bar[]> {
  const cached = getMarketDataset(sym, tf).bars;
  const wh = await loadWarehouseBars(sym, tf, { fromTime, toTime, maxBars });
  return wh.length >= cached.length ? wh : [...cached];
}

/**
 * Loads optional secondary symbol bars (for cross-symbol `request.security`), lower-timeframe bars
 * (for `request.security_lower_tf`), and Bar Magnifier LTF bars from SQLite + cache before worker dispatch.
 */
export async function loadBacktestAuxBars(params: {
  code: string;
  symbol: SymbolCode;
  timeframe: Timeframe;
  config: BacktestConfig;
  primaryBars: readonly Bar[];
}): Promise<{
  secondaryBars?: Record<string, Bar[]>;
  lowerTfBars?: Record<string, Bar[]>;
  magnifierBars?: Bar[];
  magnifierTimeframe?: Timeframe;
}> {
  const { code, symbol, timeframe, config, primaryBars } = params;
  const stepSec = timeframeSeconds(timeframe);
  const fromTime = primaryBars.length > 0 ? primaryBars[0].time : null;
  const toTime = primaryBars.length > 0 ? primaryBars[primaryBars.length - 1].time + stepSec : null;

  const secSyms = extractSecondarySecuritySymbols(code, symbol);
  const ltfReqs = extractLowerTfRequests(code, symbol, stepSec);
  const wantMag = shouldUseBarMagnifier(code, config);
  const magTfs = wantMag ? resolveMagnifierCandidates(timeframe) : [];

  const [secEntries, ltfEntries, magResult] = await Promise.all([
    Promise.all(
      secSyms.map(async (sym) => {
        const bars = await loadBestSymbolBars(sym as SymbolCode, timeframe, fromTime, toTime, MAX_MAGNIFIER_BARS);
        return bars.length > 0 ? ([sym, bars] as const) : null;
      }),
    ),
    Promise.all(
      ltfReqs.map(async (req) => {
        const taviTf = pineTfToTaviTimeframe(req.timeframe, stepSec);
        if (!taviTf) return null;
        const bars = await loadBestSymbolBars(req.symbol as SymbolCode, taviTf, fromTime, toTime, MAX_MAGNIFIER_BARS);
        return bars.length >= 2 ? ([req.key, bars] as const) : null;
      }),
    ),
    (async () => {
      for (const ltf of magTfs) {
        const bars = await loadBestSymbolBars(symbol, ltf, fromTime, toTime, MAX_MAGNIFIER_BARS);
        if (bars.length >= 2) return { bars, tf: ltf };
      }
      return null;
    })(),
  ]);

  const secondaryBars: Record<string, Bar[]> = {};
  for (const entry of secEntries) if (entry) secondaryBars[entry[0]] = entry[1];
  const lowerTfBars: Record<string, Bar[]> = {};
  for (const entry of ltfEntries) if (entry) lowerTfBars[entry[0]] = entry[1];

  return {
    secondaryBars: Object.keys(secondaryBars).length > 0 ? secondaryBars : undefined,
    lowerTfBars: Object.keys(lowerTfBars).length > 0 ? lowerTfBars : undefined,
    magnifierBars: magResult?.bars,
    magnifierTimeframe: magResult?.tf,
  };
}

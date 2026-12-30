import type { Position, SymbolSpec } from '@/lib/market/market.types';

export interface PositionTradeRule {
  ticket: string;
  symbol: Position['symbol'];
  autoBeTrigger: number;
  autoBeOffsetPts: number;
  autoBeFired?: boolean;
  tp1Price: number;
  tp1ClosePct: number;
  tp1MoveBe: boolean;
  tp1Fired?: boolean;
  tp2Price: number;
  tp2ClosePct: number;
  tp2Fired?: boolean;
}

export interface TradeRuleFiredEvent {
  ticket: string;
  symbol: string;
  rule: 'auto_be' | 'tp1' | 'tp2' | string;
  price: number;
  closedLots: number;
  newSl: number;
}

export interface PartialLotPlan {
  closeLots: number;
  remainingLots: number;
  feasible: boolean;
  reason: string | null;
}

export const MIN_TRADE_RULES_EA_VERSION = '1.50';

/** Returns true when connected MT5 Bridge EA is `>= v1.50` (supports `set_trade_rules`). */
export function isEaTradeRulesSupported(eaVersion: string | null | undefined): boolean {
  if (!eaVersion) return false;
  const parts = eaVersion.trim().replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return false;
  return parts[0] > 1 || (parts[0] === 1 && parts[1] >= 50);
}

function decimalsForStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 2;
  let d = 0;
  let s = step;
  while (d < 8 && Math.abs(s - Math.round(s)) > 1e-6) {
    s *= 10;
    d += 1;
  }
  return d;
}

/** Computes exact broker-step partial close volume and remaining lots before arming or executing. */
export function computePartialLotPlan(
  totalLots: number,
  closePct: number,
  volMin = 0.01,
  volStep = 0.01,
): PartialLotPlan {
  const safeMin = Number.isFinite(volMin) && volMin > 0 ? volMin : 0.01;
  const safeStep = Number.isFinite(volStep) && volStep > 0 ? volStep : 0.01;
  const dec = decimalsForStep(safeStep);
  const round = (n: number) => Number(n.toFixed(dec));

  if (!Number.isFinite(totalLots) || totalLots < safeMin * 2 - 1e-9) {
    return {
      closeLots: 0,
      remainingLots: Math.max(0, round(totalLots)),
      feasible: false,
      reason: `Needs at least ${(safeMin * 2).toFixed(dec)} lots for partial close`,
    };
  }
  const pct = Math.min(95, Math.max(1, closePct));
  const rawClose = totalLots * (pct / 100);
  let closeLots = round(Math.max(safeMin, Math.round(rawClose / safeStep) * safeStep));
  if (round(totalLots - closeLots) < safeMin - 1e-9) {
    closeLots = round(totalLots - safeMin);
  }
  const remainingLots = round(totalLots - closeLots);
  if (closeLots < safeMin - 1e-9 || remainingLots < safeMin - 1e-9) {
    return { closeLots: 0, remainingLots: round(totalLots), feasible: false, reason: 'Lot size too small for broker volume step' };
  }
  return { closeLots, remainingLots, feasible: true, reason: null };
}

/** Computes a `+R` trigger price from the position's stop distance (falls back to `20p * rMultiple` when SL is unset). */
export function computeAutoBePresetPrice(
  pos: Pick<Position, 'side' | 'entry' | 'sl'>,
  rMultiple: number,
  spec: Pick<SymbolSpec, 'precision' | 'pipSize'>,
): number {
  const slDist = pos.sl > 0 ? Math.abs(pos.entry - pos.sl) : 0;
  const unit = slDist > spec.pipSize * 0.5 ? slDist : spec.pipSize * 20;
  const dir = pos.side === 'LONG' ? 1 : -1;
  return Number(Math.max(spec.pipSize, pos.entry + dir * unit * rMultiple).toFixed(spec.precision));
}

export function countActiveRuleLegs(rule: PositionTradeRule | undefined | null): number {
  if (!rule) return 0;
  let n = 0;
  if (rule.autoBeTrigger > 0 && !rule.autoBeFired) n += 1;
  if (rule.tp1Price > 0 && rule.tp1ClosePct > 0 && !rule.tp1Fired) n += 1;
  if (rule.tp2Price > 0 && rule.tp2ClosePct > 0 && !rule.tp2Fired) n += 1;
  return n;
}

/** Pure pre-arm validation for trader-armed position rules (direction, ordering, and lot-step math). */
export function validateTradeRule(
  pos: Pick<Position, 'side' | 'entry' | 'lots'>,
  rule: Pick<PositionTradeRule, 'autoBeTrigger' | 'autoBeOffsetPts' | 'tp1Price' | 'tp1ClosePct' | 'tp2Price' | 'tp2ClosePct'>,
  quote: { bid: number; ask: number } | null,
  volMin = 0.01,
  volStep = 0.01,
): string | null {
  const isLong = pos.side === 'LONG';
  const liveMark = quote ? (isLong ? quote.bid : quote.ask) : 0;
  const hasBe = rule.autoBeTrigger > 0;
  const hasTp1 = rule.tp1Price > 0 && rule.tp1ClosePct > 0;
  const hasTp2 = rule.tp2Price > 0 && rule.tp2ClosePct > 0;
  if (!hasBe && !hasTp1 && !hasTp2) return 'Enable at least one rule (Auto-BE, TP1, or TP2)';

  if (!Number.isFinite(rule.autoBeOffsetPts) || Math.abs(rule.autoBeOffsetPts) > 5000) {
    return 'BE offset must stay within ±5000 points';
  }

  const checkProfitSide = (price: number, label: string): string | null => {
    if (!Number.isFinite(price) || price <= 0) return `${label} price must be positive`;
    if (isLong) {
      if (price <= pos.entry) return `BUY ${label} must be above entry`;
      if (liveMark > 0 && price <= liveMark) return `BUY ${label} is already below current Bid`;
    } else {
      if (price >= pos.entry) return `SELL ${label} must be below entry`;
      if (liveMark > 0 && price >= liveMark) return `SELL ${label} is already above current Ask`;
    }
    return null;
  };

  if (hasBe) {
    const err = checkProfitSide(rule.autoBeTrigger, 'Auto-BE trigger');
    if (err) return err;
  }

  let remLots = pos.lots;
  if (hasTp1) {
    const err = checkProfitSide(rule.tp1Price, 'TP1');
    if (err) return err;
    if (rule.tp1ClosePct < 1 || rule.tp1ClosePct > 95) return 'TP1 close % must be 1–95%';
    const plan1 = computePartialLotPlan(pos.lots, rule.tp1ClosePct, volMin, volStep);
    if (!plan1.feasible) return `TP1: ${plan1.reason}`;
    remLots = plan1.remainingLots;
  }

  if (hasTp2) {
    const err = checkProfitSide(rule.tp2Price, 'TP2');
    if (err) return err;
    if (rule.tp2ClosePct < 1 || rule.tp2ClosePct > 95) return 'TP2 close % must be 1–95%';
    if (hasTp1) {
      if (isLong && rule.tp2Price <= rule.tp1Price) return 'BUY TP2 must be above TP1';
      if (!isLong && rule.tp2Price >= rule.tp1Price) return 'SELL TP2 must be below TP1';
    }
    const plan2 = computePartialLotPlan(remLots, rule.tp2ClosePct, volMin, volStep);
    if (!plan2.feasible) return `TP2 after TP1: ${plan2.reason}`;
  }

  return null;
}

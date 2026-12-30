import { calculatePositionPnl, calculateRMultiple } from '@/lib/risk/risk-utils';
import { DEFAULT_PAPER_CAPITAL } from './paper.types';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { OrderSide, PendingOrder, Position, SymbolCode, SymbolSpec } from '@/lib/market/market.types';
import type { LivePaperAccount, LivePaperOrderInput, PaperQuote, PaperTickEvent } from './paper.types';

export { DEFAULT_PAPER_CAPITAL, PAPER_CAPITAL_PRESETS } from './paper.types';
export type { LivePaperAccount, LivePaperOrderInput, PaperQuote, PaperTickEvent } from './paper.types';

const MAX_PAPER_HISTORY = 500;
const round2 = (v: number): number => Number(v.toFixed(2));
const roundPrec = (v: number, prec: number): number => Number(v.toFixed(prec));

function computeRiskUsd(side: OrderSide, lots: number, entry: number, sl: number, spec: SymbolSpec): number {
  if (sl <= 0) return 0;
  const dist = side === 'LONG' ? entry - sl : sl - entry;
  return dist > 0 ? round2((dist / spec.pipSize) * spec.pipValuePerLot * lots) : 0;
}

function makePaperPosition(
  seq: number, symbol: SymbolCode, side: OrderSide, lots: number,
  entry: number, sl: number, tp: number, spec: SymbolSpec, nowIso: string,
): Position {
  const safeSl = sl > 0 ? roundPrec(sl, spec.precision) : 0;
  const safeTp = tp > 0 ? roundPrec(tp, spec.precision) : 0;
  return {
    id: `paper-${seq}`, symbol, side, lots, entry: roundPrec(entry, spec.precision),
    sl: safeSl, tp: safeTp, riskUsd: computeRiskUsd(side, lots, entry, safeSl, spec), openedAtUtc: nowIso, profit: 0,
  };
}

export function createLivePaperAccount(initialCapital = DEFAULT_PAPER_CAPITAL): LivePaperAccount {
  const cap = Number.isFinite(initialCapital) && initialCapital >= 100 ? round2(initialCapital) : DEFAULT_PAPER_CAPITAL;
  return { initialCapital: cap, balance: cap, nextSeq: 1, positions: [], pendingOrders: [], history: [] };
}

export function computePaperCloseLots(pos: Position, fraction: number): number {
  if (fraction >= 1) return pos.lots;
  return Math.min(pos.lots, Math.max(0.01, Number((pos.lots * fraction).toFixed(2))));
}

export function computePaperFloatingPnl(
  positions: readonly Position[],
  getQuote: (symbol: SymbolCode) => PaperQuote | null | undefined,
  getSpec: (symbol: SymbolCode) => SymbolSpec,
): number {
  let total = 0;
  for (const pos of positions) {
    const q = getQuote(pos.symbol);
    const mark = q ? (pos.side === 'LONG' ? q.bid : q.ask) : 0;
    if (mark > 0) {
      total += calculatePositionPnl(pos, mark, getSpec(pos.symbol));
    } else if (Number.isFinite(pos.profit)) {
      total += pos.profit ?? 0;
    }
  }
  return round2(total);
}

export function placeLivePaperOrder(
  account: LivePaperAccount,
  req: LivePaperOrderInput,
  quote: PaperQuote | null,
  spec: SymbolSpec,
  nowIso: string,
): { account: LivePaperAccount; filled: Position | null; pending: PendingOrder | null; error?: string } {
  if (!Number.isFinite(req.lots) || req.lots <= 0) {
    return { account, filled: null, pending: null, error: 'Lots must be greater than zero.' };
  }
  if (req.orderType === 'MARKET') {
    const rawFill = quote
      ? (req.side === 'LONG' ? (quote.ask > 0 ? quote.ask : quote.mid) : (quote.bid > 0 ? quote.bid : quote.mid))
      : req.entry;
    if (!Number.isFinite(rawFill) || rawFill <= 0) {
      return { account, filled: null, pending: null, error: 'Waiting for a live quote on this symbol.' };
    }
    const pos = makePaperPosition(account.nextSeq, req.symbol, req.side, req.lots, rawFill, req.sl, req.tp, spec, nowIso);
    return {
      account: { ...account, nextSeq: account.nextSeq + 1, positions: [pos, ...account.positions] },
      filled: pos,
      pending: null,
    };
  }

  const trigger = roundPrec(req.entry, spec.precision);
  if (!Number.isFinite(trigger) || trigger <= 0) {
    return { account, filled: null, pending: null, error: 'Enter a valid trigger price.' };
  }
  const pending: PendingOrder = {
    id: `paper-ord-${account.nextSeq}`,
    symbol: req.symbol,
    side: req.side,
    orderType: req.orderType,
    lots: req.lots,
    price: trigger,
    sl: req.sl > 0 ? roundPrec(req.sl, spec.precision) : 0,
    tp: req.tp > 0 ? roundPrec(req.tp, spec.precision) : 0,
    createdAtUtc: nowIso,
  };
  return {
    account: { ...account, nextSeq: account.nextSeq + 1, pendingOrders: [pending, ...account.pendingOrders] },
    filled: null,
    pending,
  };
}

export function modifyLivePaperPosition(
  account: LivePaperAccount,
  id: string,
  sl: number,
  tp: number,
  spec: SymbolSpec,
): LivePaperAccount {
  return {
    ...account,
    positions: account.positions.map((p) => {
      if (p.id !== id) return p;
      const nextSl = sl > 0 ? roundPrec(sl, spec.precision) : 0;
      const nextTp = tp > 0 ? roundPrec(tp, spec.precision) : 0;
      return { ...p, sl: nextSl, tp: nextTp, riskUsd: computeRiskUsd(p.side, p.lots, p.entry, nextSl, spec) };
    }),
  };
}

export function closeLivePaperPosition(
  account: LivePaperAccount,
  id: string,
  exitPrice: number,
  fraction: number,
  spec: SymbolSpec,
  nowIso: string,
  note = 'Paper close',
): { account: LivePaperAccount; closedRecord: TradeHistoryRecord | null } {
  const pos = account.positions.find((p) => p.id === id);
  if (!pos || !Number.isFinite(exitPrice) || exitPrice <= 0) return { account, closedRecord: null };
  const closeLots = computePaperCloseLots(pos, fraction);
  const roundedExit = roundPrec(exitPrice, spec.precision);
  const realizedPnl = round2(calculatePositionPnl({ side: pos.side, lots: closeLots, entry: pos.entry }, roundedExit, spec));
  const ratio = pos.lots > 0 ? closeLots / pos.lots : 1;
  const rMultiple = round2(calculateRMultiple(realizedPnl, pos.riskUsd * ratio));
  const remaining = Number((pos.lots - closeLots).toFixed(6));

  const nextPositions = remaining <= 1e-6
    ? account.positions.filter((p) => p.id !== id)
    : account.positions.map((p) => (
      p.id === id ? { ...p, lots: remaining, riskUsd: round2(pos.riskUsd * (remaining / pos.lots)) } : p
    ));

  const closedRecord: TradeHistoryRecord = {
    id: `paper-trd-${account.nextSeq}`,
    symbol: pos.symbol,
    side: pos.side,
    lots: closeLots,
    entry: pos.entry,
    exit: roundedExit,
    realizedPnl,
    rMultiple,
    openedAtUtc: pos.openedAtUtc,
    closedAtUtc: nowIso,
    note,
  };

  return {
    closedRecord,
    account: {
      ...account,
      balance: round2(account.balance + realizedPnl),
      nextSeq: account.nextSeq + 1,
      positions: nextPositions,
      history: [closedRecord, ...account.history].slice(0, MAX_PAPER_HISTORY),
    },
  };
}

export function cancelLivePaperOrder(account: LivePaperAccount, id: string): LivePaperAccount {
  return { ...account, pendingOrders: account.pendingOrders.filter((o) => o.id !== id) };
}

function pendingFillPrice(ord: PendingOrder, bid: number, ask: number): number | null {
  if (ord.orderType === 'LIMIT') {
    if (ord.side === 'LONG' && ask <= ord.price) return ord.price;
    if (ord.side === 'SHORT' && bid >= ord.price) return ord.price;
  } else if (ord.orderType === 'STOP') {
    if (ord.side === 'LONG' && ask >= ord.price) return Math.max(ord.price, ask);
    if (ord.side === 'SHORT' && bid <= ord.price) return Math.min(ord.price, bid);
  }
  return null;
}

/** Evaluates pending triggers and open SL/TP strictly against live bid/ask quotes (conservative SL-first). */
export function evaluateLivePaperTick(
  account: LivePaperAccount,
  symbol: SymbolCode,
  bid: number,
  ask: number,
  spec: SymbolSpec,
  nowIso: string,
): { account: LivePaperAccount; changed: boolean; events: PaperTickEvent[] } {
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) {
    return { account, changed: false, events: [] };
  }
  const symUpper = symbol.toUpperCase();
  const hasRelevant = account.pendingOrders.some((o) => o.symbol.toUpperCase() === symUpper)
    || account.positions.some((p) => p.symbol.toUpperCase() === symUpper);
  if (!hasRelevant) return { account, changed: false, events: [] };

  let cur = account;
  let changed = false;
  const events: PaperTickEvent[] = [];

  // 1. Trigger matching pending Limit/Stop orders
  const remainingPending: PendingOrder[] = [];
  for (const ord of cur.pendingOrders) {
    if (ord.symbol.toUpperCase() !== symUpper) { remainingPending.push(ord); continue; }
    const fill = pendingFillPrice(ord, bid, ask);
    if (fill !== null) {
      const pos = makePaperPosition(cur.nextSeq, ord.symbol, ord.side, ord.lots, fill, ord.sl, ord.tp, spec, nowIso);
      cur = { ...cur, nextSeq: cur.nextSeq + 1, positions: [pos, ...cur.positions] };
      events.push({ kind: 'pending-fill', symbol: ord.symbol, side: ord.side, lots: ord.lots, price: pos.entry, id: pos.id });
      changed = true;
    } else {
      remainingPending.push(ord);
    }
  }
  if (changed) cur = { ...cur, pendingOrders: remainingPending };

  // 2. Evaluate open positions for SL/TP hits (conservative SL-first)
  for (const pos of [...cur.positions]) {
    if (pos.symbol.toUpperCase() !== symUpper) continue;
    const isLong = pos.side === 'LONG';
    const exitBidAsk = isLong ? bid : ask;
    const hitSl = pos.sl > 0 && (isLong ? exitBidAsk <= pos.sl : exitBidAsk >= pos.sl);
    const hitTp = pos.tp > 0 && (isLong ? exitBidAsk >= pos.tp : exitBidAsk <= pos.tp);
    if (hitSl) {
      const closed = closeLivePaperPosition(cur, pos.id, pos.sl, 1, spec, nowIso, 'Paper SL hit');
      cur = closed.account;
      events.push({ kind: 'sl-hit', symbol: pos.symbol, side: pos.side, lots: pos.lots, price: pos.sl, pnl: closed.closedRecord?.realizedPnl, id: pos.id });
      changed = true;
    } else if (hitTp) {
      const closed = closeLivePaperPosition(cur, pos.id, pos.tp, 1, spec, nowIso, 'Paper TP hit');
      cur = closed.account;
      events.push({ kind: 'tp-hit', symbol: pos.symbol, side: pos.side, lots: pos.lots, price: pos.tp, pnl: closed.closedRecord?.realizedPnl, id: pos.id });
      changed = true;
    }
  }

  return { account: cur, changed, events };
}

import type { Bar, OrderSide, OrderType, PendingOrder, Position, SymbolCode, Timeframe } from '@/lib/market/market.types';

export type BacktestSizingMode = 'lots' | 'units' | 'risk';
export type BacktestFillTiming = 'next_open' | 'on_close';
export type BacktestIntrabarMode = 'ohlc_4tick' | 'sl_first';
export type ReplaySpeed = 0.5 | 1 | 2 | 5 | 10;
export type ReplayStatus = 'idle' | 'picking' | 'active';
export type TradeExitReason = 'tp' | 'sl' | 'signal' | 'close' | 'reverse' | 'eod';

export interface BacktestConfig {
  initialCapital: number;
  defaultLots: number;
  riskPct: number;
  sizingMode: BacktestSizingMode;
  spreadPips: number;
  commissionPerLot: number;
  slippagePips: number;
  fillTiming: BacktestFillTiming;
  intrabarMode: BacktestIntrabarMode;
  useBarMagnifier?: boolean;
  fromDate: string;
  toDate: string;
  maxBars: number | null;
}

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  initialCapital: 10_000,
  defaultLots: 0.1,
  riskPct: 1.0,
  sizingMode: 'lots',
  spreadPips: 1.0,
  commissionPerLot: 7.0,
  slippagePips: 0.2,
  fillTiming: 'next_open',
  intrabarMode: 'ohlc_4tick',
  useBarMagnifier: false,
  fromDate: '',
  toDate: '',
  maxBars: null,
};

export interface SimulatedTrade {
  id: string;
  entryId?: string;
  exitId?: string;
  side: OrderSide;
  lots: number;
  entryBarIndex: number;
  entryTime: number;
  entryPrice: number;
  exitBarIndex: number;
  exitTime: number;
  exitPrice: number;
  sl: number;
  tp: number;
  grossPnl: number;
  commission: number;
  netPnl: number;
  returnPct?: number;
  durationBars?: number;
  maxRunupUsd?: number;
  maxRunupPct?: number;
  maxDrawdownUsd?: number;
  maxDrawdownPct?: number;
  rMultiple: number;
  cumEquity: number;
  exitReason: TradeExitReason;
  entryComment: string;
  exitComment: string;
}

export interface EquityPoint {
  barIndex: number;
  time: number;
  equity: number;
  drawdownUsd: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  netProfitPct: number;
  grossProfit: number;
  grossLoss: number;
  totalCommission: number;
  profitFactor: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePct: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number;
  expectancyUsd: number;
  avgRMultiple: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  sharpeRatio: number;
  longTrades: number;
  shortTrades: number;
  longWinRatePct: number;
  shortWinRatePct: number;
}

export interface OpenSimulatedPosition {
  side: OrderSide;
  lots: number;
  entryBarIndex: number;
  entryTime: number;
  entryPrice: number;
  unrealizedPnl: number;
}

export interface TradeBucketStats {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePct: number;
  netProfit: number;
  netProfitPct: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number;
  totalCommission: number;
  avgTrade: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number;
  largestWin: number;
  largestLoss: number;
  avgBarsAll: number;
  avgBarsWin: number;
  avgBarsLoss: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgMfeUsd: number;
  avgMaeUsd: number;
  avgRMultiple: number;
}

export interface ReturnHistogramBin {
  binMin: number;
  binMax: number;
  count: number;
  isPositive: boolean;
}

export interface TradesAnalysisSummary {
  all: TradeBucketStats;
  long: TradeBucketStats;
  short: TradeBucketStats;
  sortinoRatio: number;
  cagrPct: number | null;
  recoveryFactor: number;
  maxRunupUsd: number;
  maxRunupPct: number;
  buyAndHoldPct: number | null;
  buyAndHoldUsd: number | null;
  outperformancePct: number | null;
  buyAndHoldCurve: Array<{ time: number; equity: number }>;
  histogram: ReturnHistogramBin[];
}

export interface BacktestReport {
  scriptId: string;
  scriptName: string;
  symbol: SymbolCode;
  timeframe: Timeframe;
  dataSourceLabel: string;
  totalBars: number;
  evaluatedBars: number;
  fromTime: number;
  toTime: number;
  config: BacktestConfig;
  metrics: BacktestMetrics;
  analysis?: TradesAnalysisSummary;
  trades: SimulatedTrade[];
  equityCurve: EquityPoint[];
  openPosition: OpenSimulatedPosition | null;
  magnifierBarsUsed?: number;
  magnifierTimeframe?: Timeframe;
  durationMs: number;
  error: string | null;
}

export interface PaperOrderRequest {
  symbol: SymbolCode;
  side: OrderSide;
  orderType: OrderType;
  lots: number;
  entry: number;
  sl: number;
  tp: number;
}

export interface PaperAccountState {
  initialCapital: number;
  balance: number;
  equity: number;
  realizedPnl: number;
  totalCommission: number;
  peakEquity: number;
  nextSeq: number;
  positions: Position[];
  pendingOrders: PendingOrder[];
  closedTrades: SimulatedTrade[];
  equityCurve: EquityPoint[];
}

export interface CsvOhlcvDataset {
  name: string;
  bars: Bar[];
  skippedRows: number;
}

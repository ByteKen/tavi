import type { EquityPoint, OpenSimulatedPosition, SimulatedTrade } from '@/lib/backtest/backtest.types';
import type {
  AstEnumMember, AstExpr, AstFnParam, AstStmt, AstSwitchArm, AstTypeField, ScriptCallArg, SrcLoc,
} from './script-ast.types';
import type {
  ScriptBoxOutput, ScriptChartPoint, ScriptLabelOutput, ScriptLinefillOutput, ScriptLineOutput,
  ScriptPlotCandleOutput, ScriptPolylineOutput, ScriptTableOutput,
} from './script-objects.types';

export type {
  AstEnumMember, AstExpr, AstFnParam, AstStmt, AstSwitchArm, AstTypeField, ScriptCallArg, SrcLoc,
};
export type {
  ScriptBoxOutput, ScriptChartPoint, ScriptLabelOutput, ScriptLinefillOutput, ScriptLineOutput,
  ScriptPlotCandleOutput, ScriptPlotCandlePoint, ScriptPolylineOutput, ScriptTableCell,
  ScriptTableOutput, TablePositionKind,
} from './script-objects.types';

export interface StrategyCostOptions {
  initialCapital?: number;
  defaultQty?: number;
  riskPct?: number;
  pnlPerPriceUnit?: number;
  halfSpread?: number;
  slippage?: number;
  commissionPerLot?: number;
  fillTiming?: 'next_open' | 'on_close';
  intrabarMode?: 'ohlc_4tick' | 'sl_first';
  useBarMagnifier?: boolean;
  fromTime?: number | null;
  toTime?: number | null;
}

export interface StrategyBacktestSummary {
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  totalCommission: number;
  riskFreeRate?: number;
  magnifierBarsUsed?: number;
  trades: SimulatedTrade[];
  equityCurve: EquityPoint[];
  openPosition: OpenSimulatedPosition | null;
}

export type ScriptInputKind = 'int' | 'float' | 'bool' | 'string' | 'source' | 'color';

export type ScriptInputValue = number | boolean | string;

export interface ScriptInputDef {
  id: string;
  title: string;
  kind: ScriptInputKind;
  defaultValue: ScriptInputValue;
  value: ScriptInputValue;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

export type PlotStyleKind = 'line' | 'linebr' | 'stepline' | 'histogram' | 'columns' | 'area' | 'circles' | 'cross';
export type HlineStyleKind = 'solid' | 'dashed' | 'dotted';
export type ShapeStyleKind =
  | 'triangleup' | 'triangledown' | 'circle' | 'cross' | 'xcross' | 'square'
  | 'diamond' | 'labelup' | 'labeldown' | 'flag' | 'arrowup' | 'arrowdown';

export type ShapeLocationKind = 'abovebar' | 'belowbar' | 'top' | 'bottom' | 'absolute';
export type ShapeSizeKind = 'tiny' | 'small' | 'normal' | 'large';

export interface ScriptPlotPoint {
  time: number;
  value: number | null;
  color: string | null;
}

export interface ScriptPlotOutput {
  id: string;
  title: string;
  color: string;
  linewidth: number;
  style: PlotStyleKind;
  offset: number;
  visible: boolean;
  points: ScriptPlotPoint[];
}

export interface ScriptHlineOutput {
  id: string;
  price: number;
  title: string;
  color: string;
  linestyle: HlineStyleKind;
  linewidth: number;
}

export interface ScriptFillOutput {
  id: string;
  refA: string;
  refB: string;
  title: string;
  /** Per-bar CSS color (or null when transparent/na). */
  colors: Array<string | null>;
}

export interface ScriptShapeOutput {
  id: string;
  title: string;
  style: ShapeStyleKind;
  location: ShapeLocationKind;
  size: ShapeSizeKind;
  text: string;
  charGlyph: string;
  points: Array<{
    barIndex: number;
    time: number;
    value: number | null;
    color: string;
    textColor: string;
    text?: string;
  }>;
}

export interface ScriptBgColorOutput {
  /** Per-bar background fill color (indexed by bar index). */
  colors: Array<string | null>;
}

export interface ScriptEvalError {
  message: string;
  line: number;
  col: number;
}

export interface ScriptEvalResult {
  ok: boolean;
  title: string;
  shortTitle: string;
  overlay: boolean;
  isStrategy: boolean;
  signalCount: number;
  strategySummary?: StrategyBacktestSummary;
  inputs: ScriptInputDef[];
  plots: ScriptPlotOutput[];
  hlines: ScriptHlineOutput[];
  fills: ScriptFillOutput[];
  shapes: ScriptShapeOutput[];
  boxes?: ScriptBoxOutput[];
  labels?: ScriptLabelOutput[];
  lines?: ScriptLineOutput[];
  tables?: ScriptTableOutput[];
  linefills?: ScriptLinefillOutput[];
  polylines?: ScriptPolylineOutput[];
  plotCandles?: ScriptPlotCandleOutput[];
  bgColors: Array<string | null>;
  barColors: Array<string | null>;
  error: ScriptEvalError | null;
  durationMs: number;
}

export interface SavedScript {
  id: string;
  name: string;
  code: string;
  enabled: boolean;
  overlay: boolean;
  builtin?: boolean;
  inputOverrides: Record<string, ScriptInputValue>;
  updatedAt: number;
}

export type ScriptHandleKind = 'plot' | 'hline' | 'box' | 'label' | 'line' | 'table' | 'linefill' | 'polyline';

export interface ScriptEnumVal {
  readonly __enum: string;
  readonly name: string;
  readonly title: string;
}

export interface ScriptMapEntry {
  key: ScriptRuntimeVal;
  val: ScriptRuntimeVal;
}

export interface ScriptMapVal {
  readonly __map: Map<string, ScriptMapEntry>;
}

export interface ScriptMatrixData {
  rows: number;
  cols: number;
  data: ScriptRuntimeVal[];
}

export interface ScriptMatrixVal {
  readonly __matrix: ScriptMatrixData;
}

export type ScriptRuntimeVal =
  | number | boolean | string | null
  | { readonly __tuple: readonly ScriptRuntimeVal[] }
  | { readonly __array: ScriptRuntimeVal[] }
  | ScriptMapVal
  | ScriptMatrixVal
  | ScriptEnumVal
  | { readonly __udt: string; readonly fields: Record<string, ScriptRuntimeVal> }
  | { readonly __point: ScriptChartPoint }
  | { readonly __handle: string; readonly handleKind: ScriptHandleKind };

export class ScriptFailure extends Error {
  readonly line: number;
  readonly col: number;
  constructor(message: string, line = 1, col = 1) {
    super(message);
    this.line = line;
    this.col = col;
  }
}

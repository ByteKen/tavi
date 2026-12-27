import { asNum } from './script-ta';
import { ScriptFailure } from './script.types';
import type { Bar } from '@/lib/market/market.types';
import type {
  AstStmt, HlineStyleKind, PlotStyleKind, ScriptBoxOutput, ScriptEvalResult, ScriptFillOutput, ScriptHandleKind,
  ScriptHlineOutput, ScriptInputDef, ScriptLabelOutput, ScriptLinefillOutput, ScriptLineOutput,
  ScriptPlotCandleOutput, ScriptPlotOutput, ScriptPolylineOutput, ScriptRuntimeVal, ScriptShapeOutput,
  ScriptTableOutput, ShapeLocationKind, ShapeSizeKind, ShapeStyleKind, StrategyBacktestSummary,
} from './script.types';

export interface OutputCollector {
  title: string;
  shortTitle: string;
  overlay: boolean;
  isStrategy: boolean;
  signalCount: number;
  inputs: Map<string, ScriptInputDef>;
  plots: Map<string, ScriptPlotOutput>;
  hlines: Map<string, ScriptHlineOutput>;
  fills: Map<string, ScriptFillOutput>;
  shapes: Map<string, ScriptShapeOutput>;
  boxes: Map<string, ScriptBoxOutput>;
  labels: Map<string, ScriptLabelOutput>;
  lines: Map<string, ScriptLineOutput>;
  tables: Map<string, ScriptTableOutput>;
  linefills: Map<string, ScriptLinefillOutput>;
  polylines: Map<string, ScriptPolylineOutput>;
  plotCandles: Map<string, ScriptPlotCandleOutput>;
  nextObjId: number;
  bgColors: Array<string | null>;
  barColors: Array<string | null>;
}

export function createOutputCollector(barCount: number): OutputCollector {
  return {
    title: 'Untitled Script',
    shortTitle: 'Script',
    overlay: false,
    isStrategy: false,
    signalCount: 0,
    inputs: new Map(),
    plots: new Map(),
    hlines: new Map(),
    fills: new Map(),
    shapes: new Map(),
    boxes: new Map(),
    labels: new Map(),
    lines: new Map(),
    tables: new Map(),
    linefills: new Map(),
    polylines: new Map(),
    plotCandles: new Map(),
    nextObjId: 1,
    bgColors: new Array<string | null>(barCount).fill(null),
    barColors: new Array<string | null>(barCount).fill(null),
  };
}

export function isHandle(v: ScriptRuntimeVal | undefined): v is { __handle: string; handleKind: ScriptHandleKind } {
  return typeof v === 'object' && v !== null && '__handle' in v;
}

export function asStr(v: ScriptRuntimeVal | undefined): string | null {
  return typeof v === 'string' ? v : null;
}

export type ArgGetter = (idx: number, ...names: string[]) => ScriptRuntimeVal | undefined;

export function recordPlot(
  out: OutputCollector, id: string, barIdx: number, barTime: number, barCount: number, getArg: ArgGetter,
): ScriptRuntimeVal {
  const val = asNum(getArg(0, 'series'));
  const title = asStr(getArg(1, 'title')) ?? `Plot ${out.plots.size + 1}`;
  const rawCol = getArg(2, 'color');
  const col = rawCol === null ? null : (asStr(rawCol) ?? '#2962ff');
  const lw = Math.max(1, Math.min(4, Math.round(asNum(getArg(3, 'linewidth')) ?? 1)));
  const style = (asStr(getArg(4, 'style')) ?? 'line') as PlotStyleKind;
  const offset = Math.round(asNum(getArg(6, 'offset')) ?? 0);
  const rawDisp = getArg(10, 'display');
  const visible = rawDisp === undefined ? true : typeof rawDisp === 'number' ? (rawDisp & 1) !== 0 : rawDisp !== 'none';
  let plot = out.plots.get(id);
  if (!plot) {
    plot = { id, title, color: col ?? '#2962ff', linewidth: lw, style, offset, visible, points: new Array(barCount) };
    out.plots.set(id, plot);
  }
  plot.points[barIdx] = { time: barTime, value: rawCol === null ? null : val, color: col };
  return { __handle: id, handleKind: 'plot' };
}

export function recordHline(out: OutputCollector, id: string, getArg: ArgGetter): ScriptRuntimeVal {
  if (!out.hlines.has(id)) {
    const price = asNum(getArg(0, 'price')) ?? 0;
    const title = asStr(getArg(1, 'title')) ?? `Line ${price}`;
    const color = asStr(getArg(2, 'color')) ?? '#787b86';
    const linestyle = (asStr(getArg(3, 'linestyle')) ?? 'dashed') as HlineStyleKind;
    const linewidth = Math.max(1, Math.min(4, Math.round(asNum(getArg(4, 'linewidth')) ?? 1)));
    out.hlines.set(id, { id, price, title, color, linestyle, linewidth });
  }
  return { __handle: id, handleKind: 'hline' };
}

export function recordFill(
  out: OutputCollector, id: string, barIdx: number, barCount: number, getArg: ArgGetter,
): null {
  const a = getArg(0, 'plot1', 'hline1');
  const b = getArg(1, 'plot2', 'hline2');
  if (!isHandle(a) || !isHandle(b)) return null;
  const color = asStr(getArg(2, 'color'));
  const title = asStr(getArg(3, 'title')) ?? 'Fill';
  let fill = out.fills.get(id);
  if (!fill) {
    fill = { id, refA: a.__handle, refB: b.__handle, title, colors: new Array<string | null>(barCount).fill(null) };
    out.fills.set(id, fill);
  }
  const rawDisp = getArg(6, 'display');
  const hidden = typeof rawDisp === 'number' ? (rawDisp & 1) === 0 : rawDisp === 'none';
  fill.colors[barIdx] = hidden ? null : color;
  return null;
}

export function recordShape(
  out: OutputCollector, id: string, barIdx: number, bars: readonly Bar[], isChar: boolean, getArg: ArgGetter,
): null {
  const condVal = getArg(0, 'series');
  const active = typeof condVal === 'boolean' ? condVal : typeof condVal === 'number' && Number.isFinite(condVal) && condVal !== 0;
  const title = asStr(getArg(1, 'title')) ?? 'Signal';
  const charGlyph = isChar ? (asStr(getArg(2, 'char')) ?? '★') : '';
  const style = (isChar ? 'circle' : (asStr(getArg(2, 'style')) ?? 'triangleup')) as ShapeStyleKind;
  const location = (asStr(getArg(3, 'location')) ?? 'abovebar') as ShapeLocationKind;
  const color = asStr(getArg(4, 'color')) ?? '#2962ff';
  const offset = Math.round(asNum(getArg(5, 'offset')) ?? 0);
  const text = asStr(getArg(6, 'text')) ?? '';
  const textColor = asStr(getArg(7, 'textcolor')) ?? '#ffffff';
  const size = (asStr(getArg(9, 'size')) ?? 'small') as ShapeSizeKind;
  let shape = out.shapes.get(id);
  if (!shape) {
    shape = { id, title, style, location, size, text, charGlyph, points: [] };
    out.shapes.set(id, shape);
  }
  if (active) {
    const shiftedIdx = barIdx + offset;
    if (shiftedIdx >= 0) {
      const shiftedTime = bars[shiftedIdx]?.time ?? bars[barIdx].time;
      shape.points.push({ barIndex: shiftedIdx, time: shiftedTime, value: typeof condVal === 'number' ? condVal : null, color, textColor });
    }
  }
  return null;
}

/** Reads indicator/strategy metadata directly from the AST when evaluating against 0 bars. */
export function applyZeroBarMeta(ast: readonly AstStmt[], out: OutputCollector): void {
  const meta = ast.find(
    (s) => s.kind === 'expr' && s.expr.kind === 'call' && s.expr.callee.kind === 'ident'
      && (s.expr.callee.name === 'indicator' || s.expr.callee.name === 'study' || s.expr.callee.name === 'strategy'),
  );
  if (!meta || meta.kind !== 'expr' || meta.expr.kind !== 'call') return;
  if (meta.expr.callee.kind === 'ident' && meta.expr.callee.name === 'strategy') out.isStrategy = true;
  const a0 = meta.expr.args.find((a) => a.name === 'title' || a.name === null)?.value;
  if (a0?.kind === 'string') { out.title = a0.value; out.shortTitle = a0.value; }
  const ov = meta.expr.args.find((a) => a.name === 'overlay')?.value;
  if (ov?.kind === 'bool') out.overlay = ov.value;
}

export function buildSuccessEvalResult(
  out: OutputCollector, tables: ScriptTableOutput[], strategySummary: StrategyBacktestSummary | undefined, durationMs: number,
): ScriptEvalResult {
  return {
    ok: true, title: out.title, shortTitle: out.shortTitle, overlay: out.overlay,
    isStrategy: out.isStrategy, signalCount: out.signalCount, strategySummary,
    inputs: [...out.inputs.values()], plots: [...out.plots.values()], hlines: [...out.hlines.values()],
    fills: [...out.fills.values()], shapes: [...out.shapes.values()],
    boxes: [...out.boxes.values()].filter((b) => !b.deleted),
    labels: [...out.labels.values()].filter((l) => !l.deleted),
    lines: [...out.lines.values()].filter((l) => !l.deleted),
    linefills: [...out.linefills.values()].filter((lf) => !lf.deleted),
    polylines: [...out.polylines.values()].filter((pl) => !pl.deleted),
    plotCandles: [...out.plotCandles.values()],
    tables, bgColors: out.bgColors, barColors: out.barColors, error: null, durationMs,
  };
}

export function buildErrorEvalResult(err: unknown, durationMs: number): ScriptEvalResult {
  const sf = err instanceof ScriptFailure
    ? err
    : new ScriptFailure(err instanceof Error ? err.message : String(err), 1, 1);
  return {
    ok: false, title: 'Script Error', shortTitle: 'Error', overlay: false, isStrategy: false, signalCount: 0,
    inputs: [], plots: [], hlines: [], fills: [], shapes: [], bgColors: [], barColors: [],
    error: { message: sf.message, line: sf.line, col: sf.col }, durationMs,
  };
}

/** Appends a strategy simulation entry/exit chart marker shape and increments signal count. */
export function emitSimMarker(
  out: OutputCollector, key: string, title: string, style: ShapeStyleKind, location: ShapeLocationKind,
  color: string, textColor: string, barIdx: number, barTime: number, label: string,
): void {
  let sh = out.shapes.get(key);
  if (!sh) { sh = { id: key, title, style, location, size: 'small', text: '', charGlyph: '', points: [] }; out.shapes.set(key, sh); }
  sh.points.push({ barIndex: barIdx, time: barTime, value: null, color, textColor, text: label });
  out.signalCount += 1;
}

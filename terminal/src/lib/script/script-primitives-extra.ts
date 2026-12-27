import { isArrayVal } from './script-objects';
import { asStr, isHandle } from './script-outputs';
import { asNum } from './script-ta';
import { ScriptFailure } from './script.types';
import type { Bar } from '@/lib/market/market.types';
import type { ArgGetter, OutputCollector } from './script-outputs';
import type {
  HlineStyleKind, ScriptChartPoint, ScriptHandleKind, ScriptRuntimeVal, SrcLoc,
} from './script.types';

const MAX_EXTRA_OBJECTS = 200;
const MAX_POLYLINE_POINTS = 1_000;

export function isChartPointVal(v: ScriptRuntimeVal | undefined): v is { readonly __point: ScriptChartPoint } {
  return typeof v === 'object' && v !== null && '__point' in v;
}

function capExtraMap<T>(map: Map<string, T>): void {
  if (map.size < MAX_EXTRA_OBJECTS) return;
  const oldest = map.keys().next().value;
  if (oldest !== undefined) map.delete(oldest);
}

const normLineStyle = (v: string | null): HlineStyleKind =>
  (v === 'dashed' || v === 'dotted' ? v : 'solid');

/** Dispatches Pine `chart.point.*` constructors (`new`, `from_index`, `from_time`, `now`, `copy`). */
export function dispatchChartPointCall(
  fn: string, bar: Bar | undefined, barIdx: number, getArg: ArgGetter, loc: SrcLoc,
): ScriptRuntimeVal {
  switch (fn) {
    case 'new': {
      const time = asNum(getArg(0, 'time'));
      const index = asNum(getArg(1, 'index'));
      const price = asNum(getArg(2, 'price'));
      if (price === null) return null;
      return { __point: { time, index, price } };
    }
    case 'from_index': {
      const index = asNum(getArg(0, 'index'));
      const price = asNum(getArg(1, 'price'));
      if (index === null || price === null) return null;
      return { __point: { time: null, index, price } };
    }
    case 'from_time': {
      const time = asNum(getArg(0, 'time'));
      const price = asNum(getArg(1, 'price'));
      if (time === null || price === null) return null;
      return { __point: { time, index: null, price } };
    }
    case 'now': {
      const price = asNum(getArg(0, 'price'));
      if (price === null) return null;
      return { __point: { time: bar ? bar.time * 1000 : null, index: barIdx, price } };
    }
    case 'copy': {
      const pt = getArg(0, 'id');
      return isChartPointVal(pt) ? { __point: { ...pt.__point } } : null;
    }
    default: throw new ScriptFailure(`Unsupported chart.point.${fn}()`, loc.line, loc.col);
  }
}

/** Dispatches Pine `linefill.*` calls (`new`, `get_line1`, `get_line2`, `set_color`, `delete`). */
export function dispatchLinefillCall(
  out: OutputCollector, fn: string, getArg: ArgGetter, loc: SrcLoc,
): ScriptRuntimeVal {
  if (fn === 'new') {
    const l1 = getArg(0, 'line1');
    const l2 = getArg(1, 'line2');
    if (!isHandle(l1) || l1.handleKind !== 'line' || !isHandle(l2) || l2.handleKind !== 'line') return null;
    capExtraMap(out.linefills);
    const id = `lf_${out.nextObjId++}`;
    out.linefills.set(id, {
      id, line1Id: l1.__handle, line2Id: l2.__handle, color: asStr(getArg(2, 'color')),
    });
    return { __handle: id, handleKind: 'linefill' };
  }
  const h = getArg(0, 'id');
  const lf = isHandle(h) && h.handleKind === 'linefill' ? out.linefills.get(h.__handle) : undefined;
  if (!lf || !isHandle(h)) return null;
  switch (fn) {
    case 'get_line1': return { __handle: lf.line1Id, handleKind: 'line' };
    case 'get_line2': return { __handle: lf.line2Id, handleKind: 'line' };
    case 'set_color': lf.color = asStr(getArg(1, 'color')); return null;
    case 'delete': lf.deleted = true; out.linefills.delete(h.__handle); return null;
    default: throw new ScriptFailure(`Unsupported linefill.${fn}()`, loc.line, loc.col);
  }
}

/** Dispatches Pine `polyline.*` calls (`new`, `delete`). */
export function dispatchPolylineCall(
  out: OutputCollector, fn: string, getArg: ArgGetter, loc: SrcLoc,
): ScriptRuntimeVal {
  if (fn === 'new') {
    const rawPts = getArg(0, 'points');
    if (!isArrayVal(rawPts)) return null;
    const points: ScriptChartPoint[] = [];
    for (const item of rawPts.__array) {
      if (points.length >= MAX_POLYLINE_POINTS) break;
      if (isChartPointVal(item)) points.push({ ...item.__point });
    }
    capExtraMap(out.polylines);
    const id = `pl_${out.nextObjId++}`;
    const rawLineCol = getArg(4, 'line_color');
    out.polylines.set(id, {
      id, points,
      curved: Boolean(getArg(1, 'curved')),
      closed: Boolean(getArg(2, 'closed')),
      xloc: asStr(getArg(3, 'xloc')) === 'bar_time' ? 'bar_time' : 'bar_index',
      lineColor: rawLineCol === null ? null : (asStr(rawLineCol) ?? '#2962ff'),
      fillColor: asStr(getArg(5, 'fill_color')),
      lineStyle: normLineStyle(asStr(getArg(6, 'line_style'))),
      lineWidth: Math.max(1, Math.min(4, Math.round(asNum(getArg(7, 'line_width')) ?? 1))),
      forceOverlay: Boolean(getArg(8, 'force_overlay')),
    });
    return { __handle: id, handleKind: 'polyline' };
  }
  const h = getArg(0, 'id');
  const pl = isHandle(h) && h.handleKind === 'polyline' ? out.polylines.get(h.__handle) : undefined;
  if (!pl || !isHandle(h)) return null;
  if (fn === 'delete') { pl.deleted = true; out.polylines.delete(h.__handle); return null; }
  throw new ScriptFailure(`Unsupported polyline.${fn}()`, loc.line, loc.col);
}

/** Records a Pine `plotcandle(...)` or `plotbar(...)` bar sample. */
export function recordPlotCandle(
  out: OutputCollector, id: string, barIdx: number, barTime: number, barCount: number, isBar: boolean, getArg: ArgGetter,
): null {
  const open = asNum(getArg(0, 'open'));
  const high = asNum(getArg(1, 'high'));
  const low = asNum(getArg(2, 'low'));
  const close = asNum(getArg(3, 'close'));
  const title = asStr(getArg(4, 'title')) ?? (isBar ? 'Plot Bar' : 'Plot Candle');
  const rawCol = getArg(5, 'color');
  const color = rawCol === null ? null : (asStr(rawCol) ?? (close !== null && open !== null && close < open ? '#f23645' : '#089981'));
  const wickColor = isBar ? color : (asStr(getArg(6, 'wickcolor')) ?? color);
  const borderColor = isBar ? color : (asStr(getArg(9, 'bordercolor')) ?? color);
  const dispArg = getArg(isBar ? 8 : 10, 'display');
  const hidden = typeof dispArg === 'number' ? (dispArg & 1) === 0 : dispArg === 'none';

  let series = out.plotCandles.get(id);
  if (!series) {
    series = { id, title, isBar, points: new Array(barCount) };
    out.plotCandles.set(id, series);
  }
  series.points[barIdx] = hidden || rawCol === null
    ? { barIndex: barIdx, time: barTime, open: null, high: null, low: null, close: null, color: null, wickColor: null, borderColor: null }
    : { barIndex: barIdx, time: barTime, open, high, low, close, color, wickColor, borderColor };
  return null;
}

/** Returns active non-deleted handles for `line.all`, `box.all`, `label.all`, `table.all`, `linefill.all`, `polyline.all`. */
export function resolveCollectionAllProp(out: OutputCollector, ns: string): ScriptRuntimeVal | undefined {
  const toArray = (map: Map<string, { deleted?: boolean }>, kind: ScriptHandleKind): ScriptRuntimeVal => {
    const items: ScriptRuntimeVal[] = [];
    for (const [id, item] of map) {
      if (!item.deleted) items.push({ __handle: id, handleKind: kind });
    }
    return { __array: items };
  };
  if (ns === 'line') return toArray(out.lines, 'line');
  if (ns === 'box') return toArray(out.boxes, 'box');
  if (ns === 'label') return toArray(out.labels, 'label');
  if (ns === 'table') return toArray(out.tables, 'table');
  if (ns === 'linefill') return toArray(out.linefills, 'linefill');
  if (ns === 'polyline') return toArray(out.polylines, 'polyline');
  return undefined;
}

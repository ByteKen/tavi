import { colorFromGradient, colorNew, colorRgb, NAMED_COLORS } from './script-colors';
import { isEnumVal } from './script-map';
import { asStr } from './script-outputs';
import { evalStrCall } from './script-str';
import { asNum } from './script-ta';
import { isTimePartFn, readTimePartMs } from './script-time';
import type { Bar } from '@/lib/market/market.types';
import type { UserEnumDef } from './script-map';
import type { ArgGetter, OutputCollector } from './script-outputs';
import type { ScriptInputKind, ScriptInputValue, ScriptRuntimeVal } from './script.types';

export { evalStrCall, isTimePartFn, readTimePartMs };

export const NAMESPACE_CONSTANTS: Record<string, Record<string, ScriptRuntimeVal>> = {
  color: NAMED_COLORS,
  math: { pi: Math.PI, e: Math.E, phi: (1 + Math.sqrt(5)) / 2, rphi: (Math.sqrt(5) - 1) / 2 },
  plot: {
    style_line: 'line', style_linebr: 'linebr', style_stepline: 'stepline',
    style_histogram: 'histogram', style_columns: 'columns', style_area: 'area', style_areabr: 'area',
    style_circles: 'circles', style_cross: 'cross',
  },
  hline: { style_solid: 'solid', style_dashed: 'dashed', style_dotted: 'dotted' },
  display: { none: 0, pane: 1, data_window: 2, price_scale: 4, status_line: 8, all: 15 },
  shape: {
    triangleup: 'triangleup', triangledown: 'triangledown', circle: 'circle',
    cross: 'cross', xcross: 'xcross', square: 'square', diamond: 'diamond',
    labelup: 'labelup', labeldown: 'labeldown', flag: 'flag', arrowup: 'arrowup', arrowdown: 'arrowdown',
  },
  location: { abovebar: 'abovebar', belowbar: 'belowbar', top: 'top', bottom: 'bottom', absolute: 'absolute' },
  size: { auto: 'small', tiny: 'tiny', small: 'small', normal: 'normal', large: 'large', huge: 'large' },
  extend: { none: 'none', left: 'left', right: 'right', both: 'both' },
  format: { inherit: 'inherit', price: 'price', volume: 'volume', percent: 'percent', mintick: 'mintick' },
  order: { ascending: 'ascending', descending: 'descending' },
  position: {
    top_left: 'top_left', top_center: 'top_center', top_right: 'top_right',
    middle_left: 'middle_left', middle_center: 'middle_center', middle_right: 'middle_right',
    bottom_left: 'bottom_left', bottom_center: 'bottom_center', bottom_right: 'bottom_right',
  },
  font: { family_default: 'default', family_monospace: 'monospace' },
  xloc: { bar_index: 'bar_index', bar_time: 'bar_time' },
  yloc: { price: 'price', abovebar: 'abovebar', belowbar: 'belowbar' },
  barmerge: { lookahead_off: 'lookahead_off', lookahead_on: 'lookahead_on', gaps_off: 'gaps_off', gaps_on: 'gaps_on' },
  alert: { freq_once_per_bar: 'once_per_bar', freq_once_per_bar_close: 'once_per_bar_close', freq_all: 'all' },
  line: {
    style_solid: 'solid', style_dashed: 'dashed', style_dotted: 'dotted',
    style_arrow_left: 'solid', style_arrow_right: 'solid', style_arrow_both: 'solid',
  },
  label: {
    style_none: 'none', style_label_up: 'label_up', style_label_down: 'label_down',
    style_label_left: 'label_left', style_label_right: 'label_right', style_label_center: 'label_center',
    style_label_upper_left: 'label_left', style_label_upper_right: 'label_right',
    style_label_lower_left: 'label_left', style_label_lower_right: 'label_right',
    style_circle: 'circle', style_diamond: 'diamond', style_triangleup: 'triangleup',
    style_triangledown: 'triangledown', style_xcross: 'xcross', style_cross: 'cross',
    style_square: 'square', style_flag: 'flag',
  },
  text: {
    align_left: 'left', align_center: 'center', align_right: 'right',
    align_top: 'top', align_bottom: 'bottom', wrap_auto: 'auto', wrap_none: 'none',
    format_none: 'none', format_bold: 'bold', format_italic: 'italic',
  },
  dayofweek: { sunday: 1, monday: 2, tuesday: 3, wednesday: 4, thursday: 5, friday: 6, saturday: 7 },
};

export const SOURCE_NAMES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'volume'] as const;

export function readBarSource(bar: Bar, name: string): number {
  switch (name) {
    case 'open': return bar.open;
    case 'high': return bar.high;
    case 'low': return bar.low;
    case 'volume': return bar.volume;
    case 'hl2': return (bar.high + bar.low) / 2;
    case 'hlc3': return (bar.high + bar.low + bar.close) / 3;
    case 'ohlc4': return (bar.open + bar.high + bar.low + bar.close) / 4;
    case 'hlcc4': return (bar.high + bar.low + bar.close * 2) / 4;
    default: return bar.close;
  }
}

export function evalMathCall(fn: string, vals: readonly ScriptRuntimeVal[], mintick: number): ScriptRuntimeVal | undefined {
  const nums = vals.map(asNum);
  const a = nums[0] ?? null;
  const b = nums[1] ?? null;
  switch (fn) {
    case 'abs': return a !== null ? Math.abs(a) : null;
    case 'sqrt': return a !== null && a >= 0 ? Math.sqrt(a) : null;
    case 'log': return a !== null && a > 0 ? Math.log(a) : null;
    case 'log10': return a !== null && a > 0 ? Math.log10(a) : null;
    case 'exp': return a !== null ? Math.exp(a) : null;
    case 'floor': return a !== null ? Math.floor(a) : null;
    case 'ceil': return a !== null ? Math.ceil(a) : null;
    case 'sign': return a !== null ? Math.sign(a) : null;
    case 'sin': return a !== null ? Math.sin(a) : null;
    case 'cos': return a !== null ? Math.cos(a) : null;
    case 'tan': return a !== null ? Math.tan(a) : null;
    case 'todegrees': return a !== null ? (a * 180) / Math.PI : null;
    case 'toradians': return a !== null ? (a * Math.PI) / 180 : null;
    case 'pow': return a !== null && b !== null ? Math.pow(a, b) : null;
    case 'round': {
      if (a === null) return null;
      const prec = b !== null ? Math.max(0, Math.min(10, Math.floor(b))) : 0;
      const f = Math.pow(10, prec);
      return Math.round(a * f) / f;
    }
    case 'round_to_mintick': return a !== null && mintick > 0 ? Math.round(a / mintick) * mintick : a;
    case 'max': return nums.some((x) => x === null) ? null : Math.max(...(nums as number[]));
    case 'min': return nums.some((x) => x === null) ? null : Math.min(...(nums as number[]));
    case 'avg': {
      if (nums.length === 0 || nums.some((x) => x === null)) return null;
      return (nums as number[]).reduce((s, x) => s + x, 0) / nums.length;
    }
    default: return undefined;
  }
}

export function evalColorCall(fn: string, getArg: ArgGetter): ScriptRuntimeVal | undefined {
  if (fn === 'new') return colorNew(asStr(getArg(0, 'color')), asNum(getArg(1, 'transp')) ?? 0);
  if (fn === 'rgb') return colorRgb(asNum(getArg(0, 'red')) ?? 0, asNum(getArg(1, 'green')) ?? 0, asNum(getArg(2, 'blue')) ?? 0, asNum(getArg(3, 'transp')) ?? 0);
  if (fn === 'from_gradient') {
    return colorFromGradient(
      asNum(getArg(0, 'value')), asNum(getArg(1, 'bottom_value')) ?? 0, asNum(getArg(2, 'top_value')) ?? 100,
      asStr(getArg(3, 'bottom_color')), asStr(getArg(4, 'top_color')),
    );
  }
  return undefined;
}

export function registerInput(
  out: OutputCollector,
  overrides: Record<string, ScriptInputValue>,
  key: string,
  kind: ScriptInputKind,
  defVal: ScriptInputValue,
  title: string,
  meta: { min?: number; max?: number; step?: number; options?: string[] },
  bar: Bar,
): ScriptRuntimeVal {
  let def = out.inputs.get(key);
  if (!def) {
    const rawOv = overrides[key] ?? overrides[title];
    let val: ScriptInputValue = defVal;
    if (kind === 'int' && typeof rawOv === 'number') val = Math.round(rawOv);
    else if (kind === 'float' && typeof rawOv === 'number') val = rawOv;
    else if (kind === 'bool' && typeof rawOv === 'boolean') val = rawOv;
    else if ((kind === 'string' || kind === 'color' || kind === 'source') && typeof rawOv === 'string') val = rawOv;
    def = { id: key, title, kind, defaultValue: defVal, value: val, ...meta };
    out.inputs.set(key, def);
  }
  if (kind === 'source') return readBarSource(bar, String(def.value));
  return def.value;
}

/** Evaluates Pine `input.*` / `input(...)` declarations and registers input metadata. */
export function dispatchInputCall(
  out: OutputCollector,
  overrides: Record<string, ScriptInputValue>,
  ns: string | null,
  fn: string,
  callId: number,
  getArg: ArgGetter,
  bar: Bar,
  userEnums?: ReadonlyMap<string, UserEnumDef>,
): ScriptRuntimeVal {
  const defRaw = getArg(0, 'defval');
  const title = asStr(getArg(1, 'title')) ?? `Input ${out.inputs.size + 1}`;
  if (ns === 'input' && fn === 'enum' && isEnumVal(defRaw)) {
    const enumDef = userEnums?.get(defRaw.__enum);
    const optsVal = getArg(2, 'options');
    const enumOpts = typeof optsVal === 'object' && optsVal !== null && '__tuple' in optsVal
      ? optsVal.__tuple.filter(isEnumVal)
      : (enumDef?.members ?? [defRaw]);
    const optionTitles = enumOpts.map((e) => e.title);
    const chosen = String(registerInput(out, overrides, `in_${callId}`, 'string', defRaw.title, title, { options: optionTitles }, bar) ?? defRaw.title);
    return enumDef?.byTitle.get(chosen) ?? enumDef?.byName.get(chosen) ?? enumOpts.find((e) => e.title === chosen || e.name === chosen) ?? defRaw;
  }
  const min = asNum(getArg(2, 'minval')) ?? undefined;
  const max = asNum(getArg(3, 'maxval')) ?? undefined;
  const step = asNum(getArg(4, 'step')) ?? undefined;
  const optsVal = getArg(2, 'options');
  const options = typeof optsVal === 'object' && optsVal !== null && '__tuple' in optsVal
    ? optsVal.__tuple.map((x) => String(x ?? ''))
    : undefined;
  const kind: ScriptInputKind = ns === 'input'
    ? (fn === 'int' || fn === 'float' || fn === 'bool' || fn === 'string' || fn === 'color'
      ? fn
      : fn === 'timeframe' || fn === 'session' || fn === 'symbol' ? 'string' : 'float')
    : typeof defRaw === 'boolean' ? 'bool'
      : typeof defRaw === 'string' ? (defRaw.startsWith('#') ? 'color' : 'string')
        : Number.isInteger(defRaw) ? 'int' : 'float';
  const defVal: ScriptInputValue = kind === 'bool'
    ? Boolean(defRaw)
    : (kind === 'string' || kind === 'color') ? String(defRaw ?? '') : (asNum(defRaw) ?? 0);
  return registerInput(out, overrides, `in_${callId}`, kind, defVal, title, { min, max, step, options }, bar);
}

/** Reads bar-level built-in identifiers (`close`, `hlc3`, `time`, `time_close`, `hour`, `bar_index`, `last_bar_index`). */
export function readBarBuiltinVar(
  bars: readonly Bar[], chartStepSec: number, name: string, atBar: number,
): ScriptRuntimeVal | undefined {
  const b = bars[atBar];
  if (!b) return null;
  if ((SOURCE_NAMES as readonly string[]).includes(name)) return readBarSource(b, name);
  if (name === 'time') return b.time * 1000;
  if (name === 'time_close') return (b.time + chartStepSec) * 1000;
  const tp = readTimePartMs(b.time * 1000, name);
  if (tp !== undefined) return tp;
  if (name === 'bar_index') return atBar;
  return name === 'last_bar_index' ? Math.max(0, bars.length - 1) : undefined;
}

import { isEnumVal } from './script-map';
import { asStr } from './script-outputs';
import { asNum } from './script-ta';
import { formatPineTime } from './script-time';
import { ScriptFailure } from './script.types';
import type { ScriptRuntimeVal } from './script.types';

const MAX_STR_LEN = 65_536;
const MAX_SPLIT_LEN = 20_000;

function boundStr(s: string): string {
  if (s.length > MAX_STR_LEN) throw new ScriptFailure(`String exceeded max length (${MAX_STR_LEN})`);
  return s;
}

function mintickDecimals(mintick: number): number {
  if (!Number.isFinite(mintick) || mintick <= 0 || mintick >= 1) return 2;
  return Math.min(8, Math.max(0, Math.ceil(-Math.log10(mintick) - 1e-9)));
}

function formatPineNumber(val: number, fmt: string, mintick: number): string {
  if (!Number.isFinite(val)) return 'NaN';
  if (fmt === 'percent') return `${val.toFixed(2)}%`;
  if (fmt === 'mintick') return val.toFixed(mintickDecimals(mintick));
  if (fmt === 'volume') {
    const abs = Math.abs(val);
    if (abs >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${(val / 1e3).toFixed(2)}K`;
    return String(Math.round(val));
  }
  const hasComma = fmt.includes(',');
  const dotIdx = fmt.indexOf('.');
  const fracSpec = dotIdx >= 0 ? fmt.slice(dotIdx + 1).replace(/[^0#]/g, '') : '';
  const maxDec = fracSpec.length;
  const minDec = (fracSpec.match(/0/g) ?? []).length;
  const fixed = val.toFixed(maxDec);
  let [intPart, decPart = ''] = fixed.split('.');
  while (decPart.length > minDec && decPart.endsWith('0')) decPart = decPart.slice(0, -1);
  if (hasComma) {
    const neg = intPart.startsWith('-');
    const digits = neg ? intPart.slice(1) : intPart;
    intPart = (neg ? '-' : '') + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  return decPart.length > 0 ? `${intPart}.${decPart}` : intPart;
}

/** Evaluates Pine `str.*` standard library calls. */
export function evalStrCall(
  fn: string,
  vals: readonly ScriptRuntimeVal[],
  mintick: number,
): ScriptRuntimeVal | undefined {
  const s0 = typeof vals[0] === 'string' ? vals[0] : '';
  const s1 = typeof vals[1] === 'string' ? vals[1] : '';
  switch (fn) {
    case 'tostring': {
      const v = vals[0];
      if (v === null || v === undefined) return 'NaN';
      if (isEnumVal(v)) return v.title;
      const fmt = asStr(vals[1]);
      if (typeof v === 'number' && fmt) return formatPineNumber(v, fmt, mintick);
      return String(v);
    }
    case 'tonumber': {
      if (typeof vals[0] === 'number') return Number.isFinite(vals[0]) ? vals[0] : null;
      if (typeof vals[0] !== 'string') return null;
      const trimmed = vals[0].trim();
      if (!trimmed) return null;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : null;
    }
    case 'length': return s0.length;
    case 'upper': return s0.toUpperCase();
    case 'lower': return s0.toLowerCase();
    case 'trim': return s0.trim();
    case 'contains': return typeof vals[0] === 'string' && typeof vals[1] === 'string' ? s0.includes(s1) : false;
    case 'startswith': return typeof vals[0] === 'string' && typeof vals[1] === 'string' ? s0.startsWith(s1) : false;
    case 'endswith': return typeof vals[0] === 'string' && typeof vals[1] === 'string' ? s0.endsWith(s1) : false;
    case 'pos': return typeof vals[0] === 'string' && typeof vals[1] === 'string' ? s0.indexOf(s1) : -1;
    case 'split': {
      const parts = s0.split(s1);
      if (parts.length > MAX_SPLIT_LEN) throw new ScriptFailure(`str.split exceeded max array length (${MAX_SPLIT_LEN})`);
      return { __array: parts };
    }
    case 'substring': {
      const start = Math.max(0, Math.trunc(asNum(vals[1]) ?? 0));
      const end = asNum(vals[2]);
      return end === null ? s0.slice(start) : s0.slice(start, Math.max(start, Math.trunc(end)));
    }
    case 'replace_all': {
      const rep = typeof vals[2] === 'string' ? vals[2] : '';
      return s1 ? boundStr(s0.split(s1).join(rep)) : s0;
    }
    case 'replace': {
      const rep = typeof vals[2] === 'string' ? vals[2] : '';
      const occ = Math.max(0, Math.trunc(asNum(vals[3]) ?? 0));
      if (!s1) return s0;
      let idx = -1;
      let from = 0;
      for (let k = 0; k <= occ; k += 1) {
        idx = s0.indexOf(s1, from);
        if (idx === -1) return s0;
        from = idx + s1.length;
      }
      return boundStr(s0.slice(0, idx) + rep + s0.slice(idx + s1.length));
    }
    case 'format': {
      if (typeof vals[0] !== 'string') return '';
      return boundStr(s0.replace(/\{(\d+)(?:,([^}]*))?\}/g, (_, idxStr: string, spec?: string) => {
        const arg = vals[Number(idxStr) + 1];
        if (arg === null || arg === undefined) return 'NaN';
        if (isEnumVal(arg)) return arg.title;
        if (typeof arg === 'number' && spec) {
          const clean = spec.replace(/^number,?/i, '').trim();
          if (clean) return formatPineNumber(arg, clean, mintick);
        }
        return String(arg);
      }));
    }
    case 'format_time': {
      const ms = asNum(vals[0]);
      if (ms === null) return 'NaN';
      return formatPineTime(ms, asStr(vals[1]), asStr(vals[2]));
    }
    default: return undefined;
  }
}

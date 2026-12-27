import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { asStr } from './script-outputs';
import { asNum } from './script-ta';
import type { Bar, Timeframe } from '@/lib/market/market.types';
import type { ArgGetter } from './script-outputs';
import type { ScriptRuntimeVal } from './script.types';

const TIME_PART_NAMES = new Set(['hour', 'minute', 'second', 'dayofweek', 'dayofmonth', 'month', 'year']);
const FIXED_OFFSET_RE = /^(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?$/i;
const SESSION_SEG_RE = /^(\d{4})-(\d{4})(?::([1-7]+))?$/;
const HALF_HOUR_MS = 1_800_000;

const formatterCache = new Map<string, Intl.DateTimeFormat | null>();
const offsetBucketCache = new Map<string, Map<number, number>>();

function getFormatter(tz: string): Intl.DateTimeFormat | null {
  if (formatterCache.has(tz)) return formatterCache.get(tz) ?? null;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    formatterCache.set(tz, fmt);
    return fmt;
  } catch {
    formatterCache.set(tz, null);
    return null;
  }
}

/** Resolves UTC-to-local offset in milliseconds for any IANA or UTC+/-N timezone (DST-aware, 30m cached). */
export function getTzOffsetMs(unixMs: number, rawTz?: string | null): number {
  const tz = (rawTz ?? '').trim();
  if (!tz || tz === 'UTC' || tz === 'GMT' || tz === 'Etc/UTC' || tz === 'syminfo.timezone') return 0;
  const fixed = FIXED_OFFSET_RE.exec(tz);
  if (fixed) {
    const sign = fixed[1] === '-' ? -1 : 1;
    return sign * (Number(fixed[2]) * 60 + Number(fixed[3] ?? '0')) * 60_000;
  }
  const fmt = getFormatter(tz);
  if (!fmt) return 0;
  let buckets = offsetBucketCache.get(tz);
  if (!buckets) { buckets = new Map(); offsetBucketCache.set(tz, buckets); }
  const bucket = Math.floor(unixMs / HALF_HOUR_MS);
  const cached = buckets.get(bucket);
  if (cached !== undefined) return cached;
  if (buckets.size > 8192) buckets.clear();
  const sampleMs = bucket * HALF_HOUR_MS;
  const parts = fmt.formatToParts(new Date(sampleMs));
  let y = 1970, mo = 1, da = 1, hr = 0, mi = 0;
  for (const p of parts) {
    if (p.type === 'year') y = Number(p.value);
    else if (p.type === 'month') mo = Number(p.value);
    else if (p.type === 'day') da = Number(p.value);
    else if (p.type === 'hour') hr = Number(p.value) % 24;
    else if (p.type === 'minute') mi = Number(p.value);
  }
  const off = Date.UTC(y, mo - 1, da, hr, mi) - sampleMs;
  buckets.set(bucket, off);
  return off;
}

export const isTimePartFn = (name: string): boolean => TIME_PART_NAMES.has(name);

/** Evaluates Pine calendar built-ins (`hour`, `minute`, `dayofweek`, ...) with optional IANA timezone. */
export function readTimePartMs(unixMs: number, name: string, tz?: string | null): number | undefined {
  if (!TIME_PART_NAMES.has(name) || !Number.isFinite(unixMs)) return undefined;
  const d = new Date(unixMs + getTzOffsetMs(unixMs, tz));
  switch (name) {
    case 'hour': return d.getUTCHours();
    case 'minute': return d.getUTCMinutes();
    case 'second': return d.getUTCSeconds();
    case 'dayofweek': return d.getUTCDay() + 1;
    case 'dayofmonth': return d.getUTCDate();
    case 'month': return d.getUTCMonth() + 1;
    case 'year': return d.getUTCFullYear();
    default: return undefined;
  }
}

/** Parses Pine timeframe strings (`"15"`, `"60"`, `"1H"`, `"4H"`, `"D"`, `"W"`, `"M"`, `"30S"`) into seconds. */
export function parsePineTimeframeSec(raw: string, chartStepSec: number): number {
  const s = raw.trim();
  if (!s) return chartStepSec;
  if (/^\d+$/.test(s)) return Math.max(60, Number(s) * 60);
  const m = /^(\d*)([smhdwSMHDW])$/.exec(s);
  if (!m) return chartStepSec;
  const qty = Math.max(1, m[1] ? Number(m[1]) : 1);
  const unit = m[2];
  if (unit === 's' || unit === 'S') return qty;
  if (unit === 'm') return qty * 60;
  if (unit === 'h' || unit === 'H') return qty * 3600;
  if (unit === 'd' || unit === 'D') return qty * 86_400;
  if (unit === 'w' || unit === 'W') return qty * 7 * 86_400;
  if (unit === 'M') return qty * 30 * 86_400;
  return chartStepSec;
}

export function computeTimeBucketKey(unixSec: number, tfRaw: string, chartStepSec: number): number {
  const s = tfRaw.trim();
  const m = /^(\d*)([MW])$/.exec(s);
  if (m) {
    const qty = Math.max(1, m[1] ? Number(m[1]) : 1);
    if (m[2] === 'M') {
      const d = new Date(unixSec * 1000);
      return Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / qty);
    }
    return Math.floor((unixSec + 3 * 86_400) / (qty * 7 * 86_400));
  }
  const tfSec = parsePineTimeframeSec(s, chartStepSec);
  return Math.floor(unixSec / Math.max(1, tfSec));
}

export function evalTimeframeChange(bars: readonly Bar[], barIdx: number, chartStepSec: number, tfRaw: string): boolean {
  if (barIdx <= 0 || barIdx >= bars.length) return false;
  return computeTimeBucketKey(bars[barIdx].time, tfRaw, chartStepSec)
    !== computeTimeBucketKey(bars[barIdx - 1].time, tfRaw, chartStepSec);
}

/** Tests whether a Unix-ms timestamp falls inside a Pine session spec (e.g. `"0930-1600:23456"`). */
export function inPineSession(unixMs: number, sessionSpec: string, tz?: string | null): boolean {
  const trimmed = sessionSpec.trim();
  if (!trimmed) return true;
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return true;
  const lastMatch = SESSION_SEG_RE.exec(parts[parts.length - 1]);
  const sharedDays = lastMatch?.[3] ?? '1234567';
  const d = new Date(unixMs + getTzOffsetMs(unixMs, tz));
  const curMin = d.getUTCHours() * 60 + d.getUTCMinutes();
  const dow = String(d.getUTCDay() + 1);
  const prevDow = String(d.getUTCDay() === 0 ? 7 : d.getUTCDay());

  for (const seg of parts) {
    const m = SESSION_SEG_RE.exec(seg);
    if (!m) continue;
    const startMin = Number(m[1].slice(0, 2)) * 60 + Number(m[1].slice(2, 4));
    const endMin = Number(m[2].slice(0, 2)) * 60 + Number(m[2].slice(2, 4));
    const days = m[3] ?? sharedDays;
    if (startMin === endMin) {
      if (days.includes(dow)) return true;
    } else if (startMin < endMin) {
      if (days.includes(dow) && curMin >= startMin && curMin < endMin) return true;
    } else if ((curMin >= startMin && days.includes(dow)) || (curMin < endMin && days.includes(prevDow))) {
      return true;
    }
  }
  return false;
}

function computeBucketBoundsSec(unixSec: number, tfRaw: string, tfSec: number, tz?: string | null): [number, number] {
  const s = tfRaw.trim();
  const offSec = Math.round(getTzOffsetMs(unixSec * 1000, tz) / 1000);
  const localSec = unixSec + offSec;
  const m = /^(\d*)([MWD])$/.exec(s);
  if (m) {
    const qty = Math.max(1, m[1] ? Number(m[1]) : 1);
    if (m[2] === 'M') {
      const d = new Date(localSec * 1000);
      const startM = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / qty) * qty;
      const endM = startM + qty;
      const sLocal = Math.floor(Date.UTC(Math.floor(startM / 12), startM % 12, 1) / 1000);
      const eLocal = Math.floor(Date.UTC(Math.floor(endM / 12), endM % 12, 1) / 1000);
      return [sLocal - offSec, eLocal - offSec];
    }
    if (m[2] === 'W') {
      const wk = qty * 7 * 86_400;
      const sLocal = Math.floor((localSec + 3 * 86_400) / wk) * wk - 3 * 86_400;
      return [sLocal - offSec, sLocal + wk - offSec];
    }
    const day = qty * 86_400;
    const sLocal = Math.floor(localSec / day) * day;
    return [sLocal - offSec, sLocal + day - offSec];
  }
  const step = Math.max(1, tfSec);
  const start = Math.floor(unixSec / step) * step;
  return [start, start + step];
}

/** Evaluates Pine `time(timeframe, session, timezone)` and `time_close(timeframe, session, timezone)`. */
export function evalTimeCall(
  bars: readonly Bar[], barIdx: number, chartStepSec: number, isClose: boolean, getArg: ArgGetter,
): number | null {
  const bar = bars[barIdx];
  if (!bar) return null;
  const tfRaw = asStr(getArg(0, 'timeframe')) ?? '';
  const sessionRaw = asStr(getArg(1, 'session')) ?? '';
  const tzRaw = asStr(getArg(2, 'timezone')) ?? '';
  if (sessionRaw.trim() && !inPineSession(bar.time * 1000, sessionRaw, tzRaw)) return null;
  const tfSec = parsePineTimeframeSec(tfRaw, chartStepSec);
  if (!tfRaw.trim() || tfSec <= chartStepSec) return (isClose ? bar.time + tfSec : bar.time) * 1000;
  const [bStart, bEnd] = computeBucketBoundsSec(bar.time, tfRaw, tfSec, tzRaw);
  return (isClose ? bEnd : bStart) * 1000;
}

/** Resolves `timeframe.*` scalar properties (`period`, `multiplier`, `isintraday`, `isminutes`, `isdaily`, `isweekly`, `ismonthly`, `isdwm`). */
export function resolveTimeframeProp(tf: Timeframe, prop: string): ScriptRuntimeVal {
  const isD = tf.endsWith('D'), isW = tf.endsWith('W'), isM = tf.endsWith('M');
  if (prop === 'period' || prop === 'main_period') return tf;
  if (prop === 'multiplier') { const m = /^(\d+)/.exec(tf); return m ? Number(m[1]) : 1; }
  if (prop === 'isintraday') return !isD && !isW && !isM;
  if (prop === 'isminutes') return tf.endsWith('m') || tf.endsWith('H');
  if (prop === 'isdaily') return isD;
  if (prop === 'isweekly') return isW;
  if (prop === 'ismonthly') return isM;
  if (prop === 'isdwm') return isD || isW || isM;
  return false;
}

export function dispatchTimeframeCall(
  bars: readonly Bar[], barIdx: number, timeframe: Timeframe, fn: string, getArg: ArgGetter,
): ScriptRuntimeVal | undefined {
  const stepSec = timeframeSeconds(timeframe);
  if (fn === 'in_seconds') { const raw = asStr(getArg(0, 'timeframe')); return raw ? parsePineTimeframeSec(raw, stepSec) : stepSec; }
  if (fn === 'change') return evalTimeframeChange(bars, barIdx, stepSec, asStr(getArg(0, 'timeframe')) ?? '');
  return undefined;
}

/** Evaluates Pine `timestamp(dateString)` / `timestamp([timezone,] year, month, day, hour, minute, second)`. */
export function evalTimestampCall(vals: readonly ScriptRuntimeVal[]): number | null {
  if (vals.length === 0) return null;
  if (vals.length === 1 && typeof vals[0] === 'string') { const ms = Date.parse(vals[0]); return Number.isFinite(ms) ? ms : null; }
  const hasTz = typeof vals[0] === 'string', tz = hasTz ? (vals[0] as string) : '', off = hasTz ? 1 : 0;
  const y = asNum(vals[off]), mo = asNum(vals[off + 1]), da = asNum(vals[off + 2]);
  if (y === null || mo === null || da === null) return null;
  const hr = asNum(vals[off + 3]) ?? 0, mi = asNum(vals[off + 4]) ?? 0, sc = asNum(vals[off + 5]) ?? 0;
  const approx = Date.UTC(Math.trunc(y), Math.trunc(mo) - 1, Math.trunc(da), Math.trunc(hr), Math.trunc(mi), Math.trunc(sc));
  if (!hasTz) return approx;
  const tzOff1 = getTzOffsetMs(approx, tz);
  return approx - getTzOffsetMs(approx - tzOff1, tz);
}

/** Formats a Unix-ms timestamp using Pine/Java date tokens (`yyyy`, `MM`, `dd`, `HH`, `mm`, `ss`). */
export function formatPineTime(unixMs: number, rawFormat?: string | null, tz?: string | null): string {
  if (!Number.isFinite(unixMs)) return 'NaN';
  const d = new Date(unixMs + getTzOffsetMs(unixMs, tz));
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = rawFormat && rawFormat.length > 0 ? rawFormat : "yyyy-MM-dd'T'HH:mm:ss";
  const tokens: Record<string, string> = {
    yyyy: String(d.getUTCFullYear()), yy: String(d.getUTCFullYear()).slice(-2),
    MM: pad(d.getUTCMonth() + 1), dd: pad(d.getUTCDate()),
    HH: pad(d.getUTCHours()), mm: pad(d.getUTCMinutes()), ss: pad(d.getUTCSeconds()),
  };
  return fmt.replace(/'([^']*)'|yyyy|yy|MM|dd|HH|mm|ss/g, (m, lit) => (lit !== undefined ? lit : (tokens[m] ?? m)));
}

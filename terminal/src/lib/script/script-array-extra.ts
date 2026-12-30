import { asStr } from './script-outputs';
import { asNum } from './script-ta';
import { ScriptFailure } from './script.types';
import type { ArgGetter } from './script-outputs';
import type { ScriptRuntimeVal } from './script.types';

const MAX_JOIN_STR_LEN = 65_536;

function compareVals(a: ScriptRuntimeVal, b: ScriptRuntimeVal, desc: boolean): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  let cmp = 0;
  if (typeof a === 'number' && typeof b === 'number') cmp = a - b;
  else cmp = String(a).localeCompare(String(b));
  return desc ? -cmp : cmp;
}

function numericValues(arr: readonly ScriptRuntimeVal[]): number[] {
  const out: number[] = [];
  for (const v of arr) {
    const n = asNum(v);
    if (n !== null) out.push(n);
  }
  return out;
}

function computeVariance(nums: readonly number[], biased: boolean): number | null {
  if (nums.length === 0) return null;
  if (!biased && nums.length < 2) return null;
  const mean = nums.reduce((s, x) => s + x, 0) / nums.length;
  let sq = 0;
  for (const x of nums) { const d = x - mean; sq += d * d; }
  return sq / (biased ? nums.length : nums.length - 1);
}

function clampBound(raw: number, len: number): number {
  const idx = Math.trunc(raw);
  const resolved = idx < 0 ? len + idx : idx;
  return Math.max(0, Math.min(len, resolved));
}

function binarySearch(arr: readonly ScriptRuntimeVal[], target: number, mode: 'exact' | 'left' | 'right'): number {
  let lo = 0;
  let hi = arr.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = asNum(arr[mid]);
    if (v === null) { hi = mid - 1; continue; }
    if (v === target) {
      found = mid;
      if (mode === 'exact') return mid;
      if (mode === 'left') hi = mid - 1;
      else lo = mid + 1;
    } else if (v < target) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found !== -1) return found;
  if (mode === 'exact') return -1;
  return mode === 'left' ? hi : lo;
}

/** Handles Phase 3 `array.*` sorting, slicing, stats, percentile, join, concat, and binary search operations. */
export function dispatchArrayExtraCall(
  fn: string,
  target: { readonly __array: ScriptRuntimeVal[] },
  getArg: ArgGetter,
  maxArrayLen: number,
): ScriptRuntimeVal | undefined {
  const arr = target.__array;
  const isDesc = () => asStr(getArg(1, 'order')) === 'descending';

  switch (fn) {
    case 'sort': {
      const desc = isDesc();
      arr.sort((a, b) => compareVals(a, b, desc));
      return null;
    }
    case 'sort_indices': {
      const desc = isDesc();
      const idx = arr.map((_, i) => i);
      idx.sort((i, j) => compareVals(arr[i], arr[j], desc));
      return { __array: idx };
    }
    case 'reverse': arr.reverse(); return null;
    case 'slice': {
      const from = clampBound(asNum(getArg(1, 'index_from')) ?? 0, arr.length);
      const to = clampBound(asNum(getArg(2, 'index_to')) ?? arr.length, arr.length);
      return { __array: arr.slice(from, Math.max(from, to)) };
    }
    case 'concat': {
      const other = getArg(1, 'id2');
      if (other && typeof other === 'object' && '__array' in other) {
        const room = Math.max(0, maxArrayLen - arr.length);
        const add = other.__array.slice(0, room);
        for (const item of add) arr.push(item);
      }
      return target;
    }
    case 'join': {
      const sep = asStr(getArg(1, 'separator')) ?? ',';
      let total = 0;
      const parts: string[] = [];
      for (let i = 0; i < arr.length; i += 1) {
        const piece = arr[i] === null || arr[i] === undefined ? '' : String(arr[i]);
        total += piece.length + (i > 0 ? sep.length : 0);
        if (total > MAX_JOIN_STR_LEN) {
          throw new ScriptFailure(`array.join exceeded max string length (${MAX_JOIN_STR_LEN})`);
        }
        parts.push(piece);
      }
      return parts.join(sep);
    }
    case 'lastindexof': return arr.lastIndexOf(getArg(1, 'value') ?? null);
    case 'fill': {
      const val = getArg(1, 'value') ?? null;
      const from = clampBound(asNum(getArg(2, 'index_from')) ?? 0, arr.length);
      const to = clampBound(asNum(getArg(3, 'index_to')) ?? arr.length, arr.length);
      for (let i = from; i < to; i += 1) arr[i] = val;
      return null;
    }
    case 'range': {
      let lo: number | null = null;
      let hi: number | null = null;
      for (const v of arr) {
        const n = asNum(v);
        if (n === null) continue;
        if (lo === null || n < lo) lo = n;
        if (hi === null || n > hi) hi = n;
      }
      return lo !== null && hi !== null ? hi - lo : null;
    }
    case 'median': {
      const nums = numericValues(arr).sort((a, b) => a - b);
      if (nums.length === 0) return null;
      const mid = nums.length >> 1;
      return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
    }
    case 'variance': return computeVariance(numericValues(arr), getArg(1, 'biased') !== false);
    case 'stdev': {
      const v = computeVariance(numericValues(arr), getArg(1, 'biased') !== false);
      return v !== null ? Math.sqrt(Math.max(0, v)) : null;
    }
    case 'percentile_linear_interpolation': {
      const pct = asNum(getArg(1, 'percentage'));
      const nums = numericValues(arr).sort((a, b) => a - b);
      if (pct === null || nums.length === 0) return null;
      const clamped = Math.max(0, Math.min(100, pct));
      const pos = (clamped / 100) * (nums.length - 1);
      const lo = Math.floor(pos), hi = Math.ceil(pos);
      return lo === hi ? nums[lo] : nums[lo] + (nums[hi] - nums[lo]) * (pos - lo);
    }
    case 'percentile_nearest_rank': {
      const pct = asNum(getArg(1, 'percentage'));
      const nums = numericValues(arr).sort((a, b) => a - b);
      if (pct === null || nums.length === 0) return null;
      const clamped = Math.max(0, Math.min(100, pct));
      const rank = Math.max(1, Math.ceil((clamped / 100) * nums.length));
      return nums[Math.min(nums.length - 1, rank - 1)];
    }
    case 'binary_search': {
      const v = asNum(getArg(1, 'val'));
      return v === null ? -1 : binarySearch(arr, v, 'exact');
    }
    case 'binary_search_leftmost': {
      const v = asNum(getArg(1, 'val'));
      return v === null ? -1 : binarySearch(arr, v, 'left');
    }
    case 'binary_search_rightmost': {
      const v = asNum(getArg(1, 'val'));
      return v === null ? -1 : binarySearch(arr, v, 'right');
    }
    default: return undefined;
  }
}

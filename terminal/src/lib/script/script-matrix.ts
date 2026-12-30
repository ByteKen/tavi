import { makeMatrix, matDet, matEigen, matInv, matKron, matMultMatrix, matMultScalar, matMultVector, matPinv, matPow, matRank, matTranspose } from './script-matrix-linalg';
import { checkMatrixPredicate } from './script-matrix-predicates';
import { isArrayVal } from './script-objects';
import { asStr } from './script-outputs';
import { asNum } from './script-ta';
import { ScriptFailure } from './script.types';
import type { ArgGetter } from './script-outputs';
import type { ScriptMatrixData, ScriptMatrixVal, ScriptRuntimeVal, SrcLoc } from './script.types';

const MAX_MATRIX_CELLS = 100_000;

export function isMatrixVal(v: ScriptRuntimeVal | undefined): v is ScriptMatrixVal {
  return typeof v === 'object' && v !== null && '__matrix' in v;
}

function clampIdx(raw: number, len: number): number {
  const i = Math.trunc(raw);
  return i < 0 ? len + i : i;
}

function numericCells(m: ScriptMatrixData): number[] {
  const out: number[] = [];
  for (const v of m.data) { const n = asNum(v); if (n !== null) out.push(n); }
  return out;
}

/** Dispatches Pine `matrix.*` calls (creation, predicates, mutations, stats, and linear algebra). */
export function dispatchMatrixCall(fn: string, getArg: ArgGetter, loc: SrcLoc): ScriptRuntimeVal {
  if (fn === 'new') {
    const rows = Math.max(0, Math.trunc(asNum(getArg(0, 'rows')) ?? 0));
    const cols = Math.max(0, Math.trunc(asNum(getArg(1, 'columns')) ?? 0));
    if (rows * cols > MAX_MATRIX_CELLS) throw new ScriptFailure(`Matrix exceeded max cells (${MAX_MATRIX_CELLS})`, loc.line, loc.col);
    const init = getArg(2, 'initial_value') ?? null;
    return makeMatrix(rows, cols, new Array<ScriptRuntimeVal>(rows * cols).fill(init));
  }
  const target = getArg(0, 'id');
  if (!isMatrixVal(target)) return fn === 'rows' || fn === 'columns' || fn === 'elements_count' ? 0 : null;
  const m = target.__matrix;

  if (fn.startsWith('is_')) return checkMatrixPredicate(fn, m);
  switch (fn) {
    case 'rows': return m.rows;
    case 'columns': return m.cols;
    case 'elements_count': return m.rows * m.cols;
    case 'copy': return makeMatrix(m.rows, m.cols, [...m.data]);
    case 'get': {
      const r = clampIdx(asNum(getArg(1, 'row')) ?? -1, m.rows), c = clampIdx(asNum(getArg(2, 'column')) ?? -1, m.cols);
      return r >= 0 && r < m.rows && c >= 0 && c < m.cols ? m.data[r * m.cols + c] : null;
    }
    case 'set': {
      const r = clampIdx(asNum(getArg(1, 'row')) ?? -1, m.rows), c = clampIdx(asNum(getArg(2, 'column')) ?? -1, m.cols);
      if (r >= 0 && r < m.rows && c >= 0 && c < m.cols) m.data[r * m.cols + c] = getArg(3, 'value') ?? null;
      return null;
    }
    case 'row': {
      const r = clampIdx(asNum(getArg(1, 'row')) ?? -1, m.rows);
      return r >= 0 && r < m.rows ? { __array: m.data.slice(r * m.cols, (r + 1) * m.cols) } : { __array: [] };
    }
    case 'col': {
      const c = clampIdx(asNum(getArg(1, 'column')) ?? -1, m.cols);
      if (c < 0 || c >= m.cols) return { __array: [] };
      const out: ScriptRuntimeVal[] = [];
      for (let r = 0; r < m.rows; r += 1) out.push(m.data[r * m.cols + c]);
      return { __array: out };
    }
    case 'fill': {
      const val = getArg(1, 'value') ?? null;
      const r0 = Math.max(0, clampIdx(asNum(getArg(2, 'from_row')) ?? 0, m.rows));
      const r1 = Math.min(m.rows, clampIdx(asNum(getArg(3, 'to_row')) ?? m.rows, m.rows));
      const c0 = Math.max(0, clampIdx(asNum(getArg(4, 'from_column')) ?? 0, m.cols));
      const c1 = Math.min(m.cols, clampIdx(asNum(getArg(5, 'to_column')) ?? m.cols, m.cols));
      for (let r = r0; r < r1; r += 1) for (let c = c0; c < c1; c += 1) m.data[r * m.cols + c] = val;
      return null;
    }
    case 'submatrix': {
      const r0 = Math.max(0, clampIdx(asNum(getArg(1, 'from_row')) ?? 0, m.rows));
      const r1 = Math.min(m.rows, clampIdx(asNum(getArg(2, 'to_row')) ?? m.rows, m.rows));
      const c0 = Math.max(0, clampIdx(asNum(getArg(3, 'from_column')) ?? 0, m.cols));
      const c1 = Math.min(m.cols, clampIdx(asNum(getArg(4, 'to_column')) ?? m.cols, m.cols));
      const nr = Math.max(0, r1 - r0), nc = Math.max(0, c1 - c0), out: ScriptRuntimeVal[] = [];
      for (let r = r0; r < r1; r += 1) for (let c = c0; c < c1; c += 1) out.push(m.data[r * m.cols + c]);
      return makeMatrix(nr, nc, out);
    }
    case 'reshape': {
      const nr = Math.max(0, Math.trunc(asNum(getArg(1, 'rows')) ?? m.rows));
      const nc = Math.max(0, Math.trunc(asNum(getArg(2, 'columns')) ?? m.cols));
      if (nr * nc === m.data.length) { m.rows = nr; m.cols = nc; }
      return null;
    }
    case 'reverse': {
      const next: ScriptRuntimeVal[] = [];
      for (let r = m.rows - 1; r >= 0; r -= 1) for (let c = m.cols - 1; c >= 0; c -= 1) next.push(m.data[r * m.cols + c]);
      m.data = next;
      return null;
    }
    case 'add_row': {
      const idx = Math.max(0, Math.min(m.rows, Math.trunc(asNum(getArg(1, 'row')) ?? m.rows)));
      const arr = getArg(2, 'array_id');
      const items = isArrayVal(arr) ? arr.__array : [];
      const cols = m.cols > 0 ? m.cols : items.length;
      if ((m.rows + 1) * cols > MAX_MATRIX_CELLS) throw new ScriptFailure(`Matrix exceeded max cells (${MAX_MATRIX_CELLS})`, loc.line, loc.col);
      const pos = idx * cols;
      const next = new Array<ScriptRuntimeVal>(m.data.length + cols);
      for (let i = 0; i < pos; i += 1) next[i] = m.data[i];
      for (let c = 0; c < cols; c += 1) next[pos + c] = items[c] ?? null;
      for (let i = pos; i < m.data.length; i += 1) next[i + cols] = m.data[i];
      m.data = next;
      m.rows += 1; m.cols = cols;
      return null;
    }
    case 'add_col': {
      const idx = Math.max(0, Math.min(m.cols, Math.trunc(asNum(getArg(1, 'column')) ?? m.cols)));
      const arr = getArg(2, 'array_id');
      const items = isArrayVal(arr) ? arr.__array : [];
      const rows = m.rows > 0 ? m.rows : items.length;
      if (rows * (m.cols + 1) > MAX_MATRIX_CELLS) throw new ScriptFailure(`Matrix exceeded max cells (${MAX_MATRIX_CELLS})`, loc.line, loc.col);
      const next: ScriptRuntimeVal[] = [];
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c <= m.cols; c += 1) {
          if (c === idx) next.push(items[r] ?? null);
          else next.push(m.data[r * m.cols + (c > idx ? c - 1 : c)] ?? null);
        }
      }
      m.rows = rows; m.cols += 1; m.data = next;
      return null;
    }
    case 'remove_row': {
      const r = clampIdx(asNum(getArg(1, 'row')) ?? m.rows - 1, m.rows);
      if (r < 0 || r >= m.rows) return { __array: [] };
      const removed = m.data.splice(r * m.cols, m.cols);
      m.rows -= 1;
      return { __array: removed };
    }
    case 'remove_col': {
      const c = clampIdx(asNum(getArg(1, 'column')) ?? m.cols - 1, m.cols);
      if (c < 0 || c >= m.cols) return { __array: [] };
      const removed: ScriptRuntimeVal[] = [], next: ScriptRuntimeVal[] = [];
      for (let r = 0; r < m.rows; r += 1) {
        for (let j = 0; j < m.cols; j += 1) {
          if (j === c) removed.push(m.data[r * m.cols + j]);
          else next.push(m.data[r * m.cols + j]);
        }
      }
      m.cols -= 1; m.data = next;
      return { __array: removed };
    }
    case 'swap_rows': {
      const r1 = clampIdx(asNum(getArg(1, 'row1')) ?? -1, m.rows), r2 = clampIdx(asNum(getArg(2, 'row2')) ?? -1, m.rows);
      if (r1 >= 0 && r1 < m.rows && r2 >= 0 && r2 < m.rows && r1 !== r2) {
        for (let c = 0; c < m.cols; c += 1) { const tmp = m.data[r1 * m.cols + c]; m.data[r1 * m.cols + c] = m.data[r2 * m.cols + c]; m.data[r2 * m.cols + c] = tmp; }
      }
      return null;
    }
    case 'swap_columns': {
      const c1 = clampIdx(asNum(getArg(1, 'column1')) ?? -1, m.cols), c2 = clampIdx(asNum(getArg(2, 'column2')) ?? -1, m.cols);
      if (c1 >= 0 && c1 < m.cols && c2 >= 0 && c2 < m.cols && c1 !== c2) {
        for (let r = 0; r < m.rows; r += 1) { const tmp = m.data[r * m.cols + c1]; m.data[r * m.cols + c1] = m.data[r * m.cols + c2]; m.data[r * m.cols + c2] = tmp; }
      }
      return null;
    }
    case 'concat': {
      const o = getArg(1, 'id2');
      if (isMatrixVal(o) && o.__matrix.cols === m.cols && (m.rows + o.__matrix.rows) * m.cols <= MAX_MATRIX_CELLS) {
        for (const item of o.__matrix.data) m.data.push(item);
        m.rows += o.__matrix.rows;
      }
      return target;
    }
    case 'sort': {
      const col = clampIdx(asNum(getArg(1, 'column')) ?? 0, m.cols);
      const desc = asStr(getArg(2, 'order')) === 'descending';
      if (col < 0 || col >= m.cols) return null;
      const rows = Array.from({ length: m.rows }, (_, r) => m.data.slice(r * m.cols, (r + 1) * m.cols));
      rows.sort((a, b) => { const an = asNum(a[col]) ?? -Infinity, bn = asNum(b[col]) ?? -Infinity; return desc ? bn - an : an - bn; });
      m.data = rows.flat();
      return null;
    }
    case 'sum': { const nums = numericCells(m); return nums.reduce((s, x) => s + x, 0); }
    case 'avg': { const nums = numericCells(m); return nums.length > 0 ? nums.reduce((s, x) => s + x, 0) / nums.length : null; }
    case 'min': {
      let best: number | null = null;
      for (const v of m.data) { const n = asNum(v); if (n !== null && (best === null || n < best)) best = n; }
      return best;
    }
    case 'max': {
      let best: number | null = null;
      for (const v of m.data) { const n = asNum(v); if (n !== null && (best === null || n > best)) best = n; }
      return best;
    }
    case 'median': {
      const nums = numericCells(m).sort((a, b) => a - b);
      if (nums.length === 0) return null;
      const mid = nums.length >> 1;
      return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
    }
    case 'trace': {
      if (m.rows !== m.cols || m.rows === 0) return null;
      let s = 0;
      for (let i = 0; i < m.rows; i += 1) { const n = asNum(m.data[i * m.cols + i]); if (n === null) return null; s += n; }
      return s;
    }
    case 'diff': {
      const o = getArg(1, 'id2');
      if (isMatrixVal(o)) {
        if (o.__matrix.rows !== m.rows || o.__matrix.cols !== m.cols) return null;
        return makeMatrix(m.rows, m.cols, m.data.map((v, i) => { const a = asNum(v), b = asNum(o.__matrix.data[i]); return a !== null && b !== null ? a - b : null; }));
      }
      const s = asNum(o);
      return s !== null ? makeMatrix(m.rows, m.cols, m.data.map((v) => { const a = asNum(v); return a !== null ? a - s : null; })) : null;
    }
    case 'transpose': return matTranspose(m);
    case 'mult': {
      const o = getArg(1, 'id2');
      if (isMatrixVal(o)) return matMultMatrix(m, o.__matrix, MAX_MATRIX_CELLS);
      if (isArrayVal(o)) return matMultVector(m, o.__array);
      const s = asNum(o);
      return s !== null ? matMultScalar(m, s) : null;
    }
    case 'pow': return matPow(m, asNum(getArg(1, 'power')) ?? 1);
    case 'det': return matDet(m);
    case 'inv': return matInv(m);
    case 'pinv': return matPinv(m);
    case 'rank': return matRank(m);
    case 'kron': { const o = getArg(1, 'id2'); return isMatrixVal(o) ? matKron(m, o.__matrix, MAX_MATRIX_CELLS) : null; }
    case 'eigenvalues': { const e = matEigen(m); return e ? { __array: e.values } : null; }
    case 'eigenvectors': { const e = matEigen(m); return e ? makeMatrix(m.rows, m.cols, e.vectors.flat()) : null; }
    default: throw new ScriptFailure(`Unsupported matrix.${fn}()`, loc.line, loc.col);
  }
}

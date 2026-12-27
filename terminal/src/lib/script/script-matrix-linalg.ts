import { asNum } from './script-ta';
import type { ScriptMatrixData, ScriptMatrixVal, ScriptRuntimeVal } from './script.types';

const EPS = 1e-10;

export function makeMatrix(rows: number, cols: number, data: ScriptRuntimeVal[]): ScriptMatrixVal {
  return { __matrix: { rows, cols, data } };
}

function toNumericGrid(m: ScriptMatrixData): number[][] | null {
  const out: number[][] = [];
  for (let r = 0; r < m.rows; r += 1) {
    const row: number[] = [];
    for (let c = 0; c < m.cols; c += 1) {
      const v = asNum(m.data[r * m.cols + c]);
      if (v === null) return null;
      row.push(v);
    }
    out.push(row);
  }
  return out;
}

function fromNumericGrid(g: number[][]): ScriptMatrixVal {
  const rows = g.length, cols = g[0]?.length ?? 0;
  const data = new Array<ScriptRuntimeVal>(rows * cols);
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) data[r * cols + c] = g[r][c];
  return makeMatrix(rows, cols, data);
}

export function matTranspose(m: ScriptMatrixData): ScriptMatrixVal {
  const data = new Array<ScriptRuntimeVal>(m.rows * m.cols);
  for (let r = 0; r < m.rows; r += 1) for (let c = 0; c < m.cols; c += 1) data[c * m.rows + r] = m.data[r * m.cols + c];
  return makeMatrix(m.cols, m.rows, data);
}

export function matMultMatrix(a: ScriptMatrixData, b: ScriptMatrixData): ScriptMatrixVal | null {
  if (a.cols !== b.rows) return null;
  const data = new Array<ScriptRuntimeVal>(a.rows * b.cols);
  for (let r = 0; r < a.rows; r += 1) {
    for (let c = 0; c < b.cols; c += 1) {
      let sum = 0;
      for (let k = 0; k < a.cols; k += 1) {
        const av = asNum(a.data[r * a.cols + k]), bv = asNum(b.data[k * b.cols + c]);
        if (av === null || bv === null) { sum = NaN; break; }
        sum += av * bv;
      }
      data[r * b.cols + c] = Number.isFinite(sum) ? sum : null;
    }
  }
  return makeMatrix(a.rows, b.cols, data);
}

export function matMultScalar(a: ScriptMatrixData, s: number): ScriptMatrixVal {
  return makeMatrix(a.rows, a.cols, a.data.map((v) => { const n = asNum(v); return n !== null ? n * s : null; }));
}

export function matMultVector(a: ScriptMatrixData, vec: readonly ScriptRuntimeVal[]): ScriptRuntimeVal | null {
  if (a.cols !== vec.length) return null;
  const out = new Array<ScriptRuntimeVal>(a.rows);
  for (let r = 0; r < a.rows; r += 1) {
    let sum = 0;
    for (let c = 0; c < a.cols; c += 1) {
      const av = asNum(a.data[r * a.cols + c]), bv = asNum(vec[c]);
      if (av === null || bv === null) { sum = NaN; break; }
      sum += av * bv;
    }
    out[r] = Number.isFinite(sum) ? sum : null;
  }
  return { __array: out };
}

export function matDet(m: ScriptMatrixData): number | null {
  if (m.rows !== m.cols || m.rows === 0) return null;
  const g = toNumericGrid(m);
  if (!g) return null;
  const n = m.rows;
  let det = 1;
  for (let i = 0; i < n; i += 1) {
    let pivot = i;
    for (let r = i + 1; r < n; r += 1) if (Math.abs(g[r][i]) > Math.abs(g[pivot][i])) pivot = r;
    if (Math.abs(g[pivot][i]) < EPS) return 0;
    if (pivot !== i) { [g[i], g[pivot]] = [g[pivot], g[i]]; det = -det; }
    det *= g[i][i];
    for (let r = i + 1; r < n; r += 1) {
      const f = g[r][i] / g[i][i];
      for (let c = i; c < n; c += 1) g[r][c] -= f * g[i][c];
    }
  }
  return det;
}

export function matInv(m: ScriptMatrixData): ScriptMatrixVal | null {
  if (m.rows !== m.cols || m.rows === 0) return null;
  const g = toNumericGrid(m);
  if (!g) return null;
  const n = m.rows;
  const inv: number[][] = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (__, c) => (r === c ? 1 : 0)));
  for (let i = 0; i < n; i += 1) {
    let pivot = i;
    for (let r = i + 1; r < n; r += 1) if (Math.abs(g[r][i]) > Math.abs(g[pivot][i])) pivot = r;
    if (Math.abs(g[pivot][i]) < EPS) return null;
    if (pivot !== i) { [g[i], g[pivot]] = [g[pivot], g[i]]; [inv[i], inv[pivot]] = [inv[pivot], inv[i]]; }
    const diag = g[i][i];
    for (let c = 0; c < n; c += 1) { g[i][c] /= diag; inv[i][c] /= diag; }
    for (let r = 0; r < n; r += 1) {
      if (r === i) continue;
      const f = g[r][i];
      for (let c = 0; c < n; c += 1) { g[r][c] -= f * g[i][c]; inv[r][c] -= f * inv[i][c]; }
    }
  }
  return fromNumericGrid(inv);
}

export function matPinv(m: ScriptMatrixData): ScriptMatrixVal | null {
  if (m.rows === 0 || m.cols === 0) return null;
  if (m.rows === m.cols) { const exact = matInv(m); if (exact) return exact; }
  const t = matTranspose(m).__matrix;
  if (m.rows >= m.cols) {
    const ata = matMultMatrix(t, m);
    const ataInv = ata ? matInv(ata.__matrix) : null;
    return ataInv ? matMultMatrix(ataInv.__matrix, t) : null;
  }
  const aat = matMultMatrix(m, t);
  const aatInv = aat ? matInv(aat.__matrix) : null;
  return aatInv ? matMultMatrix(t, aatInv.__matrix) : null;
}

export function matRank(m: ScriptMatrixData): number {
  const g = toNumericGrid(m);
  if (!g) return 0;
  let rank = 0;
  for (let c = 0; c < m.cols && rank < m.rows; c += 1) {
    let pivot = rank;
    for (let r = rank + 1; r < m.rows; r += 1) if (Math.abs(g[r][c]) > Math.abs(g[pivot][c])) pivot = r;
    if (Math.abs(g[pivot][c]) < EPS) continue;
    [g[rank], g[pivot]] = [g[pivot], g[rank]];
    for (let r = rank + 1; r < m.rows; r += 1) {
      const f = g[r][c] / g[rank][c];
      for (let k = c; k < m.cols; k += 1) g[r][k] -= f * g[rank][k];
    }
    rank += 1;
  }
  return rank;
}

export function matPow(m: ScriptMatrixData, rawExp: number): ScriptMatrixVal | null {
  if (m.rows !== m.cols || m.rows === 0) return null;
  const exp = Math.trunc(rawExp);
  if (exp < 0) { const inv = matInv(m); return inv ? matPow(inv.__matrix, -exp) : null; }
  const n = m.rows;
  let acc = fromNumericGrid(Array.from({ length: n }, (_, r) => Array.from({ length: n }, (__, c) => (r === c ? 1 : 0))));
  let base: ScriptMatrixVal = makeMatrix(n, n, [...m.data]);
  let e = Math.min(exp, 64);
  while (e > 0) {
    if (e & 1) { const p = matMultMatrix(acc.__matrix, base.__matrix); if (!p) return null; acc = p; }
    e >>= 1;
    if (e > 0) { const p = matMultMatrix(base.__matrix, base.__matrix); if (!p) return null; base = p; }
  }
  return acc;
}

export function matKron(a: ScriptMatrixData, b: ScriptMatrixData, maxCells: number): ScriptMatrixVal | null {
  const rows = a.rows * b.rows, cols = a.cols * b.cols;
  if (rows * cols > maxCells) return null;
  const data = new Array<ScriptRuntimeVal>(rows * cols);
  for (let r1 = 0; r1 < a.rows; r1 += 1) {
    for (let c1 = 0; c1 < a.cols; c1 += 1) {
      const av = asNum(a.data[r1 * a.cols + c1]);
      for (let r2 = 0; r2 < b.rows; r2 += 1) {
        for (let c2 = 0; c2 < b.cols; c2 += 1) {
          const bv = asNum(b.data[r2 * b.cols + c2]);
          data[(r1 * b.rows + r2) * cols + (c1 * b.cols + c2)] = av !== null && bv !== null ? av * bv : null;
        }
      }
    }
  }
  return makeMatrix(rows, cols, data);
}

/** Jacobi eigenvalue/eigenvector decomposition for symmetric real matrices (and exact 2x2 fallback). */
export function matEigen(m: ScriptMatrixData): { values: number[]; vectors: number[][] } | null {
  if (m.rows !== m.cols || m.rows === 0 || m.rows > 40) return null;
  const g = toNumericGrid(m);
  if (!g) return null;
  const n = m.rows;
  const v: number[][] = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (__, c) => (r === c ? 1 : 0)));
  for (let iter = 0; iter < 80; iter += 1) {
    let p = 0, q = 1, maxOff = 0;
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
      const val = Math.abs(g[i][j]);
      if (val > maxOff) { maxOff = val; p = i; q = j; }
    }
    if (maxOff < EPS) break;
    const diff = g[q][q] - g[p][p];
    const t = Math.abs(g[p][q]) < EPS ? 0 : (diff === 0 ? 1 : Math.sign(diff / (2 * g[p][q])) / (Math.abs(diff / (2 * g[p][q])) + Math.hypot(1, diff / (2 * g[p][q]))));
    const c = 1 / Math.hypot(1, t), s = t * c;
    const app = g[p][p], aqq = g[q][q], apq = g[p][q];
    g[p][p] = app - t * apq; g[q][q] = aqq + t * apq; g[p][q] = 0; g[q][p] = 0;
    for (let k = 0; k < n; k += 1) {
      if (k === p || k === q) continue;
      const gkp = g[k][p], gkq = g[k][q];
      g[k][p] = g[p][k] = c * gkp - s * gkq;
      g[k][q] = g[q][k] = s * gkp + c * gkq;
    }
    for (let k = 0; k < n; k += 1) {
      const vkp = v[k][p], vkq = v[k][q];
      v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
    }
  }
  return { values: Array.from({ length: n }, (_, i) => g[i][i]), vectors: v };
}

export function checkMatrixPredicate(fn: string, m: ScriptMatrixData): boolean {
  const sq = m.rows === m.cols && m.rows > 0;
  if (fn === 'is_square') return sq;
  if (fn === 'is_zero') return m.data.every((v) => (asNum(v) ?? 0) === 0);
  if (fn === 'is_binary') return m.data.every((v) => { const n = asNum(v); return n === 0 || n === 1; });
  if (fn === 'is_stochastic') {
    if (m.rows === 0 || m.cols === 0) return false;
    for (let r = 0; r < m.rows; r += 1) {
      let s = 0;
      for (let c = 0; c < m.cols; c += 1) { const n = asNum(m.data[r * m.cols + c]); if (n === null || n < 0) return false; s += n; }
      if (Math.abs(s - 1) > 1e-6) return false;
    }
    return true;
  }
  if (!sq) return false;
  const n = m.rows, at = (r: number, c: number) => asNum(m.data[r * n + c]) ?? 0;
  if (fn === 'is_identity') { for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (Math.abs(at(r, c) - (r === c ? 1 : 0)) > EPS) return false; return true; }
  if (fn === 'is_diagonal') { for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (r !== c && Math.abs(at(r, c)) > EPS) return false; return true; }
  if (fn === 'is_antidiagonal') { for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (r + c !== n - 1 && Math.abs(at(r, c)) > EPS) return false; return true; }
  if (fn === 'is_symmetric') { for (let r = 0; r < n; r += 1) for (let c = r + 1; c < n; c += 1) if (Math.abs(at(r, c) - at(c, r)) > EPS) return false; return true; }
  if (fn === 'is_antisymmetric') { for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (Math.abs(at(r, c) + at(c, r)) > EPS) return false; return true; }
  const isUpper = () => { for (let r = 1; r < n; r += 1) for (let c = 0; c < r; c += 1) if (Math.abs(at(r, c)) > EPS) return false; return true; };
  const isLower = () => { for (let r = 0; r < n; r += 1) for (let c = r + 1; c < n; c += 1) if (Math.abs(at(r, c)) > EPS) return false; return true; };
  return fn === 'is_upper_triangular' ? isUpper() : fn === 'is_lower_triangular' ? isLower() : isUpper() || isLower();
}

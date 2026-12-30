import { asNum } from './script-ta';
import type { ScriptMatrixData } from './script.types';

const EPS = 1e-10;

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

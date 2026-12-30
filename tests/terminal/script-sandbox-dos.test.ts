import { describe, expect, it } from 'vitest';
import { dispatchArrayExtraCall } from '@/lib/script/script-array-extra';
import { dispatchMatrixCall } from '@/lib/script/script-matrix';
import { makeMatrix, matDet, matInv, matMultMatrix, matPow, matRank } from '@/lib/script/script-matrix-linalg';
import { evalStrCall } from '@/lib/script/script-str';
import { ScriptFailure } from '@/lib/script/script.types';
import type { ScriptRuntimeVal } from '@/lib/script/script.types';

const LOC = { line: 1, col: 1 };

function makeGetter(args: ScriptRuntimeVal[]) {
  return (idx: number) => args[idx];
}

describe('Pine Script sandbox DoS hardening', () => {
  it('blocks OOM matrix.mult output explosion and linalg dimension DoS', () => {
    const colVec = makeMatrix(500, 1, new Array<ScriptRuntimeVal>(500).fill(1)).__matrix;
    const rowVec = makeMatrix(1, 500, new Array<ScriptRuntimeVal>(500).fill(1)).__matrix;
    expect(() => matMultMatrix(colVec, rowVec, 100_000)).toThrow(ScriptFailure);

    const bigSquare = makeMatrix(65, 65, new Array<ScriptRuntimeVal>(65 * 65).fill(1)).__matrix;
    expect(() => matDet(bigSquare)).toThrow(ScriptFailure);
    expect(() => matInv(bigSquare)).toThrow(ScriptFailure);
    expect(() => matRank(bigSquare)).toThrow(ScriptFailure);
    expect(() => matPow(bigSquare, 2)).toThrow(ScriptFailure);
  });

  it('handles large matrices and arrays without call-stack overflow from spread operators', () => {
    const size = 90_000;
    const vals = new Array<ScriptRuntimeVal>(size);
    for (let i = 0; i < size; i += 1) vals[i] = i;
    const mat = makeMatrix(1, size, vals);
    expect(dispatchMatrixCall('min', makeGetter([mat]), LOC)).toBe(0);
    expect(dispatchMatrixCall('max', makeGetter([mat]), LOC)).toBe(size - 1);

    const arr = { __array: vals };
    expect(dispatchArrayExtraCall('range', arr, makeGetter([arr]), 100_000)).toBe(size - 1);
  });

  it('aborts str.replace_all, str.format, and array.join incrementally before oversized allocation', () => {
    const chunk = 'a'.repeat(4000);
    const bigRep = 'b'.repeat(4000);
    expect(() => evalStrCall('replace_all', [chunk, 'a', bigRep], 0.01)).toThrow(ScriptFailure);

    const tpl = '{0}'.repeat(200);
    expect(() => evalStrCall('format', [tpl, 'x'.repeat(1000)], 0.01)).toThrow(ScriptFailure);

    const arr = { __array: new Array<ScriptRuntimeVal>(1000).fill('z'.repeat(200)) };
    expect(() => dispatchArrayExtraCall('join', arr, makeGetter([arr, ',']), 20_000)).toThrow(ScriptFailure);
  });
});

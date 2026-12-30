import { validatePineScriptLocally } from '@/lib/script/script-validate-utils';
import { runStrategyBacktest } from './strategy-backtest-runner';
import type { PineValidationReport } from '@/lib/script/script-validate-utils';
import type { BacktestReport } from './backtest.types';
import type { BacktestWorkerRequest, BacktestWorkerResponse, ValidatePineScriptParams } from './backtest.worker';
import type { RunStrategyBacktestParams } from './strategy-backtest-runner';

const BACKTEST_TIMEOUT_MS = 15_000;
const VALIDATE_TIMEOUT_MS = 5_000;

interface PendingJob {
  timer: ReturnType<typeof setTimeout>;
  resolve: (resp: BacktestWorkerResponse) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();

function recycleWorker(reason: string): void {
  const w = workerInstance;
  workerInstance = null;
  if (w) {
    try { w.terminate(); } catch { /* ignore */ }
  }
  const err = new Error(reason);
  for (const [, job] of pendingJobs) {
    clearTimeout(job.timer);
    job.reject(err);
  }
  pendingJobs.clear();
}

function ensureWorker(): Worker {
  if (workerInstance) return workerInstance;
  const w = new Worker(new URL('./backtest.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (ev: MessageEvent<BacktestWorkerResponse>) => {
    const job = pendingJobs.get(ev.data.id);
    if (!job) return;
    clearTimeout(job.timer);
    pendingJobs.delete(ev.data.id);
    job.resolve(ev.data);
  };
  w.onerror = (ev: ErrorEvent) => {
    recycleWorker(ev.message ? `Script worker crashed: ${ev.message}` : 'Script worker crashed unexpectedly.');
  };
  workerInstance = w;
  return w;
}

function dispatchToWorker(req: BacktestWorkerRequest, timeoutMs: number): Promise<BacktestWorkerResponse> {
  const w = ensureWorker();
  return new Promise<BacktestWorkerResponse>((resolve, reject) => {
    const timer = setTimeout(() => {
      recycleWorker(`Script execution timed out after ${Math.round(timeoutMs / 1000)}s and was terminated.`);
    }, timeoutMs);
    pendingJobs.set(req.id, { timer, resolve, reject });
    try {
      w.postMessage(req);
    } catch (err) {
      clearTimeout(timer);
      pendingJobs.delete(req.id);
      reject(err instanceof Error ? err : new Error('Failed dispatching script job to worker.'));
    }
  });
}

/**
 * Runs a strategy backtest off the UI main thread via an isolated Web Worker with hard
 * `worker.terminate()` timeout enforcement. Never falls back to the UI thread in browsers/WebViews;
 * runs synchronously only when `Worker` is absent (Vitest/Node unit tests).
 */
export async function runStrategyBacktestAsync(params: RunStrategyBacktestParams): Promise<BacktestReport> {
  if (typeof Worker === 'undefined') {
    return runStrategyBacktest(params);
  }
  const id = nextJobId++;
  const resp = await dispatchToWorker({ kind: 'backtest', id, params }, BACKTEST_TIMEOUT_MS);
  if (resp.report) return resp.report;
  throw new Error(resp.error ?? 'Backtest worker returned empty result.');
}

/**
 * Validates untrusted Pine scripts (e.g. from AI/MCP tools) inside the isolated Web Worker
 * with a strict 5s kill timeout so pathological scripts can never freeze the main UI thread.
 */
export async function validatePineScriptAsync(params: ValidatePineScriptParams): Promise<PineValidationReport> {
  if (typeof Worker === 'undefined') {
    return validatePineScriptLocally(params);
  }
  const id = nextJobId++;
  try {
    const resp = await dispatchToWorker({ kind: 'validate', id, params }, VALIDATE_TIMEOUT_MS);
    if (resp.validation) return resp.validation;
    throw new Error(resp.error ?? 'Script validation worker returned empty result.');
  } catch (err) {
    return {
      ok: false,
      engine: 'tavi-local-runtime',
      symbol: params.symbol,
      timeframe: params.timeframe,
      barCount: params.bars.length,
      dataSource: params.dataSource,
      isStrategy: false,
      durationMs: VALIDATE_TIMEOUT_MS,
      error: { line: 1, col: 1, message: err instanceof Error ? err.message : 'Script validation worker failed.' },
      warnings: [],
    };
  }
}

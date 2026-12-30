import { validatePineScriptLocally } from '@/lib/script/script-validate-utils';
import { runStrategyBacktest } from './strategy-backtest-runner';
import type { PineValidationReport } from '@/lib/script/script-validate-utils';
import type { BacktestReport } from './backtest.types';
import type { RunStrategyBacktestParams } from './strategy-backtest-runner';

export type ValidatePineScriptParams = Parameters<typeof validatePineScriptLocally>[0];

export type BacktestWorkerRequest =
  | { kind: 'backtest'; id: number; params: RunStrategyBacktestParams }
  | { kind: 'validate'; id: number; params: ValidatePineScriptParams };

export interface BacktestWorkerResponse {
  id: number;
  report?: BacktestReport;
  validation?: PineValidationReport;
  error?: string;
}

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<BacktestWorkerRequest>) => void) | null;
  postMessage: (msg: BacktestWorkerResponse) => void;
};

ctx.onmessage = (ev: MessageEvent<BacktestWorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.kind === 'validate') {
      const validation = validatePineScriptLocally(req.params);
      ctx.postMessage({ id: req.id, validation });
      return;
    }
    const report = runStrategyBacktest(req.params);
    ctx.postMessage({ id: req.id, report });
  } catch (err) {
    ctx.postMessage({
      id: req.id,
      error: err instanceof Error ? err.message : 'Backtest worker failed unexpectedly.',
    });
  }
};

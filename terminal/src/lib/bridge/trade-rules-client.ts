import { isTauriRuntime } from '@/lib/bridge/mt5-client';
import type { PositionTradeRule, TradeRuleFiredEvent } from '@/lib/risk/trade-rule-utils';

/** Strictly manual UI bridge commands for TaviBridge EA v1.50+ trader-armed position rules. */
export async function setBrokerTradeRules(rule: PositionTradeRule): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_broker_trade_rules', {
    input: {
      ticket: rule.ticket,
      autoBeTrigger: rule.autoBeTrigger,
      autoBeOffsetPts: rule.autoBeOffsetPts,
      tp1Price: rule.tp1Price,
      tp1ClosePct: rule.tp1ClosePct,
      tp1MoveBe: rule.tp1MoveBe,
      tp2Price: rule.tp2Price,
      tp2ClosePct: rule.tp2ClosePct,
    },
  });
}

export async function clearBrokerTradeRules(ticket: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('clear_broker_trade_rules', { ticket });
}

export async function subscribeTradeRuleFired(
  onFired: (ev: TradeRuleFiredEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<TradeRuleFiredEvent>('tavi://trade-rule-fired', (e) => {
    if (e.payload) onFired(e.payload);
  });
}

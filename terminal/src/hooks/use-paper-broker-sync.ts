import { useEffect } from 'react';
import { tickBus } from '@/lib/market/tick-bus';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';

/** Subscribes live Market Data API ticks to the local paper broker whenever open positions or pending orders exist. */
export function usePaperBrokerSync(): void {
  const paperMode = useIsPaperMode();
  const activeCount = usePaperTradingStore((s) => s.account.positions.length + s.account.pendingOrders.length);

  useEffect(() => {
    if (!paperMode || activeCount === 0) return;
    return tickBus.subscribeAll((tick) => {
      usePaperTradingStore.getState().processTick(tick);
    });
  }, [paperMode, activeCount]);
}

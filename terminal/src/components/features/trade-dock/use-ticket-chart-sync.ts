import { useEffect } from 'react';
import { useChartOrderStageStore } from '@/stores/chart-order-stage-state';
import type { OrderType, SymbolCode } from '@/lib/market/market.types';

interface UseTicketChartSyncParams {
  symbol: SymbolCode;
  orderType: OrderType;
  precision: number;
  onPickedEntry: (formattedPrice: string) => void;
}

/** Connects the Execution ticket's Crosshair price-picker button to chart clicks. */
export function useTicketChartSync({
  symbol, orderType, precision, onPickedEntry,
}: UseTicketChartSyncParams): { pickArmed: boolean; togglePickOnChart: () => void } {
  const pickTarget = useChartOrderStageStore((s) => s.pickTarget);
  const pickedPrice = useChartOrderStageStore((s) => s.pickedPrice);
  const startPickPrice = useChartOrderStageStore((s) => s.startPickPrice);
  const cancelPickPrice = useChartOrderStageStore((s) => s.cancelPickPrice);
  const clearPickedPrice = useChartOrderStageStore((s) => s.clearPickedPrice);

  const pickArmed = Boolean(pickTarget && pickTarget.symbol === symbol && orderType !== 'MARKET');

  useEffect(() => {
    if (orderType === 'MARKET') cancelPickPrice();
  }, [orderType, cancelPickPrice]);

  useEffect(() => () => { cancelPickPrice(); }, [cancelPickPrice]);

  useEffect(() => {
    if (!pickedPrice || pickedPrice.symbol !== symbol) return;
    onPickedEntry(pickedPrice.price.toFixed(precision));
    clearPickedPrice();
  }, [pickedPrice, symbol, precision, onPickedEntry, clearPickedPrice]);

  const togglePickOnChart = () => {
    if (orderType === 'MARKET') return;
    if (pickArmed) cancelPickPrice();
    else startPickPrice(symbol, orderType);
  };

  return { pickArmed, togglePickOnChart };
}

import { AlarmClockPlus, ChevronDown, ChevronUp, Copy, TrendingUp } from 'lucide-react';
import { tickBus } from '@/lib/market/tick-bus';
import { formatShortcut } from '@/lib/platform';
import {
  formatDirectChartOrderLabel,
  resolveChartOrderOptions,
} from '@/lib/risk/chart-order-level-utils';
import { loadTicketLots } from '@/lib/risk/ticket-storage';
import { useAlertStore } from '@/stores/alert-state';
import { executeChartPendingOrder, stageChartPriceToTicket } from '@/stores/chart-quick-order-action';
import { getReplaySimulatedQuote, useReplayStore } from '@/stores/replay-state';
import { toast } from '@/stores/toast-state';
import type { SymbolCode, SymbolSpec } from '@/lib/market/market.types';
import type { QuickChartOrderOption } from '@/lib/risk/chart-order-level-utils';

interface ChartContextPriceActionsProps {
  symbol: SymbolCode;
  price: number;
  spec: SymbolSpec;
  onRun: (fn: () => void) => void;
}

/** TradingView-style price actions at the top of the right-click chart menu. */
export function ChartContextPriceActions({ symbol, price, spec, onRun }: ChartContextPriceActionsProps) {
  const openCreateAlert = useAlertStore((s) => s.openCreateAlert);
  const replayActive = useReplayStore((s) => s.status === 'active');

  const live = replayActive ? getReplaySimulatedQuote() : tickBus.getLatest(symbol);
  const resolved = resolveChartOrderOptions(price, live?.bid ?? 0, live?.ask ?? 0, spec);
  const lots = loadTicketLots();

  const placeDirect = (opt: QuickChartOrderOption) =>
    onRun(() => {
      executeChartPendingOrder({
        symbol, side: opt.side, orderType: opt.orderType, price: resolved.price, lots, precision: spec.precision,
      });
    });

  const fillTicket = () =>
    onRun(() => {
      stageChartPriceToTicket({
        symbol, side: resolved.natural.side, orderType: resolved.natural.orderType,
        price: resolved.price, lots, precision: spec.precision,
      });
    });

  return (
    <>
      <button
        type="button"
        role="menuitem"
        onClick={() => onRun(() => {
          void navigator.clipboard?.writeText(resolved.priceText).catch(() => {});
          toast.copy(`Copied ${symbol} price`, resolved.priceText);
        })}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-[6px] text-left text-[11.5px] text-ink-secondary transition-colors hover:bg-hover hover:text-ink cursor-pointer"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Copy className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span className="truncate">Copy price {resolved.priceText}</span>
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => onRun(() => openCreateAlert(symbol, resolved.price, spec.precision, live?.bid ?? null))}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-[6px] text-left text-[11.5px] text-ink-secondary transition-colors hover:bg-hover hover:text-ink cursor-pointer"
      >
        <span className="flex min-w-0 items-center gap-2">
          <AlarmClockPlus className="h-3.5 w-3.5 shrink-0 text-[#e5b84b]" />
          <span className="truncate">Add alert on {symbol} at {resolved.priceText}…</span>
        </span>
        <span className="shrink-0 font-num text-[9.5px] text-ink-muted">{formatShortcut('Alt+A')}</span>
      </button>

      {resolved.canPlaceDirect && resolved.options.map((opt) => (
        <button
          key={`${opt.side}-${opt.orderType}`}
          type="button"
          role="menuitem"
          onClick={() => placeDirect(opt)}
          className="flex w-full items-center justify-between gap-2 px-2.5 py-[6px] text-left text-[11.5px] text-ink-secondary transition-colors hover:bg-hover hover:text-ink cursor-pointer"
        >
          <span className="flex min-w-0 items-center gap-2">
            {opt.side === 'LONG'
              ? <ChevronUp className="h-3.5 w-3.5 shrink-0 text-bull-bright" />
              : <ChevronDown className="h-3.5 w-3.5 shrink-0 text-bear-bright" />}
            <span className="truncate font-num text-[11px]">
              {formatDirectChartOrderLabel(opt, lots, symbol, resolved.priceText)}
            </span>
          </span>
        </button>
      ))}

      <button
        type="button"
        role="menuitem"
        onClick={fillTicket}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-[6px] text-left text-[11.5px] text-ink-secondary transition-colors hover:bg-hover hover:text-ink cursor-pointer"
      >
        <span className="flex min-w-0 items-center gap-2">
          <TrendingUp className="h-3.5 w-3.5 shrink-0 text-ink opacity-90" />
          <span className="truncate">Add order on {symbol} at {resolved.priceText}…</span>
        </span>
        <span className="shrink-0 font-num text-[9.5px] text-ink-muted">{formatShortcut('Shift+T')}</span>
      </button>
    </>
  );
}

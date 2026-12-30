import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { StrategyTesterView } from '@/components/features/backtest/strategy-tester-view';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { getSymbolSpec } from '@/constants/symbols';
import { isEaVersionOutdated } from '@/lib/history/performance-calendar-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { cn } from '@/lib/utils';
import { useBacktestStore } from '@/stores/backtest-state';
import { useDataSourceStore } from '@/stores/data-source-state';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { getReplaySimulatedQuote, useReplayStore } from '@/stores/replay-state';
import { executeBulkClosePositions } from '@/stores/workspace-bulk-close';
import { executeClusterClose, executeClusterModifyProtection } from '@/stores/workspace-cluster-actions';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { computeBlotterSummary } from './blotter-summary-utils';
import {
  BridgeLogListView,
  PendingOrdersTableView,
  PositionsTableView,
} from './blotter-tables-view';
import { TradeAccountBento } from './trade-account-bento';
import type { SegmentedTabItem } from '@/components/ui/segmented-tabs';
import type { BlotterTab } from '@/lib/market/market.types';

export function BlotterView() {
  const open = useWorkspaceStore((s) => s.blotterOpen);
  const height = useWorkspaceStore((s) => s.blotterHeight);
  const rawTab = useWorkspaceStore((s) => s.blotterTab);
  const tab: BlotterTab = rawTab === 'positions' || rawTab === 'pending' || rawTab === 'backtest' || rawTab === 'mt5-log'
    ? rawTab
    : 'positions';
  const livePositions = useWorkspaceStore((s) => s.positions);
  const closingPositionIds = useWorkspaceStore((s) => s.closingPositionIds);
  const livePendingOrders = useWorkspaceStore((s) => s.pendingOrders);
  const replayActive = useReplayStore((s) => s.status === 'active');
  const replayCursor = useReplayStore((s) => s.cursorIndex);
  const replayPaper = useReplayStore((s) => s.paper);
  const paperMode = useIsPaperMode();
  const livePaper = usePaperTradingStore((s) => s.account);
  const paperRealizedDayPnl = usePaperTradingStore((s) => s.realizedDayPnl);
  const backtestTradeCount = useBacktestStore((s) => s.report?.trades.length ?? 0);
  const positions = replayActive ? replayPaper.positions : paperMode ? livePaper.positions : livePositions;
  const pendingOrders = replayActive ? replayPaper.pendingOrders : paperMode ? livePaper.pendingOrders : livePendingOrders;
  const replayMark = replayActive ? (getReplaySimulatedQuote()?.mid ?? null) : null;
  const logs = useWorkspaceStore((s) => s.logs);
  const symbol = useWorkspaceStore((s) => s.symbol);
  const wsBalance = useWorkspaceStore((s) => s.balance);
  const wsLiveEquity = useWorkspaceStore((s) => s.equity);
  const wsConnected = useWorkspaceStore((s) => s.bridge.connected);
  const balance = paperMode ? livePaper.balance : wsBalance;
  const liveEquity = paperMode ? null : wsLiveEquity;
  const connected = paperMode ? true : wsConnected;
  const activeSource = useDataSourceStore((s) => s.config.activeSource);
  const eaVersion = useWorkspaceStore((s) => s.bridge.eaVersion);
  const bundledEaVersion = useWorkspaceStore((s) => s.bridge.bundledEaVersion);
  const wsRealizedDayPnl = useWorkspaceStore((s) => s.realizedDayPnl);
  const realizedDayPnl = paperMode ? paperRealizedDayPnl : wsRealizedDayPnl;
  const maxDd = useWorkspaceStore((s) => s.maxDailyDrawdownPct);
  const setTab = useWorkspaceStore((s) => s.setBlotterTab);
  const setBlotterHeight = useWorkspaceStore((s) => s.setBlotterHeight);
  const toggleBlotter = useWorkspaceStore((s) => s.toggleBlotter);
  const setConnectModalOpen = useWorkspaceStore((s) => s.setConnectModalOpen);
  const eaOutdated = connected && isEaVersionOutdated(eaVersion, 1, 40);
  const moveToBe = useWorkspaceStore((s) => s.movePositionToBreakeven);
  const closePosition = useWorkspaceStore((s) => s.closePosition);
  const cancelPending = useWorkspaceStore((s) => s.cancelPendingOrder);

  const ddLabelRef = useRef<HTMLSpanElement>(null);
  const ddBarRef = useRef<HTMLDivElement>(null);
  const showDdPill = !open || tab !== 'positions';

  useEffect(() => {
    if (!showDdPill) return;
    const updateDd = () => {
      const snap = computeBlotterSummary({
        replayActive, replayPaper, positions, balance, liveEquity, connected, realizedDayPnl, maxDd,
      });
      if (ddLabelRef.current) ddLabelRef.current.textContent = snap.ddLabelText;
      if (ddBarRef.current) ddBarRef.current.style.width = `${snap.ddBarWidthPct}%`;
    };
    updateDd();
    if (replayActive) return;
    return tickBus.subscribeAll(updateDd);
  }, [showDdPill, positions, balance, liveEquity, connected, realizedDayPnl, maxDd, replayActive, replayCursor, replayPaper]);

  const handleBe = (id: string) => {
    if (replayActive) {
      const pos = positions.find((p) => p.id === id);
      if (pos) useReplayStore.getState().modifyPaperPosition(id, pos.entry, pos.tp);
      return;
    }
    if (paperMode) { usePaperTradingStore.getState().moveToBreakeven(id); return; }
    moveToBe(id);
  };

  const closeByFraction = (id: string, fraction: number) => {
    if (replayActive) { useReplayStore.getState().closePaperPosition(id, fraction); return; }
    const pos = positions.find((p) => p.id === id);
    if (!pos) return;
    const mark = tickBus.getLatest(pos.symbol)?.mid ?? pos.entry;
    if (paperMode) { usePaperTradingStore.getState().closePosition(id, mark, fraction); return; }
    closePosition(id, mark, fraction);
  };

  const handleGroupBe = (ids: string[], avgEntry: number, grpSymbol: string) => {
    const first = positions.find((p) => ids.includes(p.id));
    if (!first) return;
    const spec = getSymbolSpec(grpSymbol);
    const targetSl = Number(avgEntry.toFixed(spec.precision));
    const q = replayActive ? getReplaySimulatedQuote() : tickBus.getLatest(grpSymbol);
    const valid = !q || (first.side === 'LONG' ? targetSl < q.bid : targetSl > q.ask);
    if (!valid) {
      if (paperMode) usePaperTradingStore.setState({ error: 'AVG BE requires the stack to be in net profit', notice: null });
      else if (replayActive) useReplayStore.setState({ paperError: 'AVG BE requires the stack to be in net profit', paperNotice: null });
      else useWorkspaceStore.setState({ guardError: 'AVG BE requires the stack to be in net profit' });
      return;
    }
    void executeClusterModifyProtection(ids, { sl: targetSl });
  };

  const handleCancelPending = (id: string) => {
    if (replayActive) { useReplayStore.getState().cancelPaperOrder(id); return; }
    if (paperMode) { usePaperTradingStore.getState().cancelPendingOrder(id); return; }
    cancelPending(id);
  };

  const tabs: SegmentedTabItem<BlotterTab>[] = [
    { id: 'positions', label: replayActive ? 'Sim Trade' : 'Trade', badge: positions.length },
    { id: 'pending', label: replayActive ? 'Sim Pend' : 'Pending', badge: pendingOrders.length },
    { id: 'backtest', label: 'Backtest', badge: backtestTradeCount > 0 ? backtestTradeCount : undefined },
    { id: 'mt5-log', label: activeSource === 'mt5' ? 'MT5 Log' : 'Feed Log' },
  ];

  return (
    <section
      className={cn(
        'flex shrink-0 flex-col overflow-hidden bg-surface',
        !open && 'border-t border-line',
      )}
    >
      <div className="flex h-[32px] shrink-0 items-center justify-between gap-2 border-b border-line px-2.5">
        <SegmentedTabs
          items={tabs}
          value={tab}
          onChange={(next) => {
            setTab(next);
            if (next === 'backtest' && height < 240) setBlotterHeight(276);
          }}
          layoutGroup="blotter-tabs"
          itemClassName="py-1.5 text-[10.5px]"
        />

        <div className="flex shrink-0 items-center gap-2.5 font-num text-[10.5px] whitespace-nowrap">
          {replayActive && (
            <span className="rounded-[5px] border border-amber-500/55 bg-amber-500/14 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-amber-300">
              REPLAY SIM
            </span>
          )}
          {paperMode && (
            <span className="rounded-[5px] border border-line-focus bg-elevated px-1.5 py-0.5 text-[9px] font-semibold uppercase text-ink-secondary">
              PAPER
            </span>
          )}
          {showDdPill && (
            <div className="hidden sm:flex items-center gap-1.5 text-ink-muted">
              <span>
                DD <span ref={ddLabelRef} className="text-ink-secondary">0.0% / {maxDd.toFixed(1)}%</span>
              </span>
              <div className="h-1.5 w-10 overflow-hidden rounded-full border border-line bg-surface-deep">
                <div ref={ddBarRef} className="h-full bg-bear transition-[width]" style={{ width: '0%' }} />
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={toggleBlotter}
            aria-label={open ? 'Collapse blotter' : 'Expand blotter'}
            aria-expanded={open}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-ink-muted transition-colors duration-150 hover:bg-hover/85 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
          >
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {open && (
        <div
          style={{ height: Math.max(76, height - 32) }}
          className={tab === 'backtest' || tab === 'positions' ? 'overflow-hidden' : 'overflow-auto'}
        >
          {tab === 'positions' && (
            <div className="flex h-full min-w-0 gap-1.5 bg-surface-deep/45 p-1.5">
              <TradeAccountBento
                replayActive={replayActive}
                replayPaper={replayPaper}
                replayCursor={replayCursor}
                positions={positions}
                balance={balance}
                liveEquity={liveEquity}
                connected={connected}
                realizedDayPnl={realizedDayPnl}
                maxDd={maxDd}
              />
              <div className="min-w-0 flex-1 overflow-auto rounded-[8px] border border-line bg-surface">
                <PositionsTableView
                  positions={positions}
                  activeSymbol={symbol}
                  closingIds={replayActive || paperMode ? [] : closingPositionIds}
                  replayMark={replayMark}
                  onBe={handleBe}
                  onHalf={(id) => closeByFraction(id, 0.5)}
                  onClose={(id) => closeByFraction(id, 1)}
                  onCloseScope={(scope) => void executeBulkClosePositions(scope, symbol)}
                  onGroupBe={handleGroupBe}
                  onGroupHalf={(ids) => void executeClusterClose(ids, { fraction: 0.5 })}
                  onGroupClose={(ids) => void executeClusterClose(ids, { fraction: 1 })}
                />
              </div>
            </div>
          )}
          {tab === 'pending' && (
            <PendingOrdersTableView
              orders={pendingOrders}
              eaOutdated={replayActive || paperMode ? false : eaOutdated}
              bundledEaVersion={bundledEaVersion}
              onCancel={handleCancelPending}
              onUpdateEa={() => setConnectModalOpen(true)}
            />
          )}
          {tab === 'mt5-log' && <BridgeLogListView logs={logs} />}
          {tab === 'backtest' && <StrategyTesterView />}
        </div>
      )}
    </section>
  );
}

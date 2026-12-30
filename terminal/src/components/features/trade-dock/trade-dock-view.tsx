import { useEffect, useState } from 'react';
import { ArrowUpDown, List } from 'lucide-react';
import { AgentDockView } from '@/components/features/agent/agent-dock-view';
import { ObjectTreeDockView } from '@/components/features/object-tree/object-tree-dock-view';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { MiniWatchlistCard } from './mini-watchlist-card';
import { OrderTicketCard } from './order-ticket-card';
import { PaperAccountBanner } from './paper-account-banner';
import { PropChallengeHud } from './prop-challenge-hud';
import { ReplaySimBanner } from './replay-sim-banner';
import { TradeChecklistCard } from './trade-checklist-card';
import { TradeGuardsCard } from './trade-guards-card';
import type { RightDockTab } from '@/lib/market/market.types';

export function TradeDockView() {
  const tab = useWorkspaceStore((s) => s.rightDockTab);
  const [visited, setVisited] = useState<Partial<Record<RightDockTab, true>>>(() => ({ [tab]: true }));

  useEffect(() => {
    setVisited((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  }, [tab]);

  const showTrade = tab === 'trade';
  const showWatchlist = tab === 'watchlist';
  const showObjects = tab === 'objects';
  const showAgent = tab === 'agent';

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface">
      {(showTrade || showWatchlist) && (
        <div className="flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-line px-3">
          <div className="flex items-center gap-2 text-[11.5px] font-semibold tracking-[-0.01em] text-ink">
            {showTrade ? (
              <ArrowUpDown className="h-3.5 w-3.5 text-ink-secondary" />
            ) : (
              <List className="h-3.5 w-3.5 text-ink-secondary" />
            )}
            <span>{showTrade ? 'Execution' : 'Watchlist'}</span>
          </div>
        </div>
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {(showTrade || visited.trade) && (
          <div
            aria-hidden={!showTrade}
            className={cn('h-full flex-col overflow-y-auto', showTrade ? 'flex' : 'hidden')}
          >
            <ReplaySimBanner />
            <PaperAccountBanner />
            <PropChallengeHud />
            <OrderTicketCard />
            <div className="mx-3 h-px shrink-0 bg-line" />
            <TradeGuardsCard />
            <div className="mx-3 h-px shrink-0 bg-line" />
            <TradeChecklistCard />
          </div>
        )}

        {(showWatchlist || visited.watchlist) && (
          <div
            aria-hidden={!showWatchlist}
            className={cn('h-full flex-col overflow-hidden', showWatchlist ? 'flex' : 'hidden')}
          >
            <MiniWatchlistCard expanded />
          </div>
        )}

        {(showObjects || visited.objects) && (
          <div
            aria-hidden={!showObjects}
            className={cn('h-full flex-col overflow-hidden', showObjects ? 'flex' : 'hidden')}
          >
            <ObjectTreeDockView />
          </div>
        )}

        {(showAgent || visited.agent) && (
          <div
            aria-hidden={!showAgent}
            className={cn('h-full flex-col overflow-hidden', showAgent ? 'flex' : 'hidden')}
          >
            <AgentDockView />
          </div>
        )}
      </div>
    </div>
  );
}

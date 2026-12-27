import { beforeEach, describe, expect, it } from 'vitest';
import { API_DEFAULT_WATCHLIST } from '@/constants/symbols';

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => { store.set(key, String(val)); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
}

describe('watchlist-state data source isolation', () => {
  beforeEach(() => {
    (globalThis as unknown as { window: { localStorage: ReturnType<typeof makeMemoryStorage> } }).window = {
      localStorage: makeMemoryStorage(),
    };
  });

  it('isolates Market Data API watchlist from MT5 broker watchlists', async () => {
    const { useWatchlistStore } = await import('@/stores/watchlist-state');
    const store = useWatchlistStore.getState();

    // Seed MT5 watchlist
    store.resetDefaults();
    store.syncForBrokerServer('Broker-Live', ['GOLDm', 'EURUSDm'], {});
    expect(useWatchlistStore.getState().symbols).toEqual(['GOLDm', 'EURUSDm']);

    // Switch to API mode -> starts with API crypto defaults, zero MT5 symbols
    store.syncForDataSourceMode(true, 'Broker-Live');
    expect(useWatchlistStore.getState().symbols).toEqual([...API_DEFAULT_WATCHLIST]);

    // Modify API watchlist
    useWatchlistStore.getState().addSymbol('AAPL');
    expect(useWatchlistStore.getState().symbols).toContain('AAPL');

    // Switch back to MT5 mode -> restores Broker-Live watchlist without AAPL
    useWatchlistStore.getState().syncForDataSourceMode(false, 'Broker-Live');
    expect(useWatchlistStore.getState().symbols).toEqual(['GOLDm', 'EURUSDm']);

    // Switch back to API mode -> restores AAPL in API watchlist
    useWatchlistStore.getState().syncForDataSourceMode(true, 'Broker-Live');
    expect(useWatchlistStore.getState().symbols).toContain('AAPL');
    expect(useWatchlistStore.getState().symbols).not.toContain('GOLDm');
  });
});

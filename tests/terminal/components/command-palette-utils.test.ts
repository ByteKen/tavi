import { describe, expect, it } from 'vitest';
import {
  buildSymbolCommandItems,
  describeEmptyPaletteState,
  filterPaletteItems,
} from '@/components/features/terminal/command-palette-utils';
import type { BrokerSymbolInfo } from '@/lib/bridge/mt5-mappers';

const BINANCE_BTC: BrokerSymbolInfo = {
  name: 'BTCUSDT',
  description: 'BTC / USDT Spot',
  path: 'Crypto\\Binance Spot',
  digits: 2,
  point: 0.01,
  tickSize: 0.01,
  tickValue: 1,
  contractSize: 1,
  volMin: 0.001,
  volMax: 1000,
  volStep: 0.001,
  selected: true,
};

describe('command-palette-utils', () => {
  it('never emits hardcoded placeholder symbols when disconnected', () => {
    const items = buildSymbolCommandItems({
      hasLiveCatalog: false,
      watchlist: ['EURUSD', 'XAUUSD'],
      brokerSymbols: [],
      remoteResults: null,
      query: '',
      onSelect: () => {},
    });
    const watchSet = new Set(['EURUSD', 'XAUUSD']);

    const fxItems = filterPaletteItems({
      items,
      query: '',
      tab: 'FX',
      watchSet,
      hasLiveCatalog: false,
      hasRemoteResults: false,
      brokerAliases: {},
    });
    expect(fxItems).toHaveLength(0);

    const allItems = filterPaletteItems({
      items,
      query: '',
      tab: 'ALL',
      watchSet,
      hasLiveCatalog: false,
      hasRemoteResults: false,
      brokerAliases: {},
    });
    expect(allItems).toHaveLength(0);

    const wlItems = filterPaletteItems({
      items,
      query: '',
      tab: 'WATCHLIST',
      watchSet,
      hasLiveCatalog: false,
      hasRemoteResults: false,
      brokerAliases: {},
    });
    expect(wlItems.map((i) => i.symbolCode)).toEqual(['EURUSD', 'XAUUSD']);
  });

  it('does not leak unbacked watchlist Forex pairs into Forex tab in API mode', () => {
    const watchlist = ['EURUSD', 'GBPUSD', 'BTCUSDT'];
    const items = buildSymbolCommandItems({
      hasLiveCatalog: true,
      watchlist,
      brokerSymbols: [],
      remoteResults: [BINANCE_BTC],
      query: '',
      onSelect: () => {},
    });
    const watchSet = new Set(watchlist);

    const fxItems = filterPaletteItems({
      items,
      query: '',
      tab: 'FX',
      watchSet,
      hasLiveCatalog: true,
      hasRemoteResults: true,
      brokerAliases: {},
    });
    expect(fxItems).toHaveLength(0);

    const cryptoItems = filterPaletteItems({
      items,
      query: '',
      tab: 'CRYPTO',
      watchSet,
      hasLiveCatalog: true,
      hasRemoteResults: true,
      brokerAliases: {},
    });
    expect(cryptoItems.map((i) => i.symbolCode)).toEqual(['BTCUSDT']);
    expect(cryptoItems[0]?.hint).toBe('BINANCE · CRYPTO');
  });

  it('provides actionable empty states for unavailable categories and offline MT5', () => {
    const fxEmpty = describeEmptyPaletteState({
      searching: false,
      query: '',
      tab: 'FX',
      apiCatalogActive: true,
      hasLiveCatalog: true,
    });
    expect(fxEmpty.message).toContain('OANDA');
    expect(fxEmpty.primaryAction?.target).toBe('data-sources');

    const stocksEmpty = describeEmptyPaletteState({
      searching: false,
      query: '',
      tab: 'STOCKS',
      apiCatalogActive: true,
      hasLiveCatalog: true,
    });
    expect(stocksEmpty.message).toContain('Alpaca');
    expect(stocksEmpty.primaryAction?.target).toBe('data-sources');

    const offlineMt5 = describeEmptyPaletteState({
      searching: false,
      query: '',
      tab: 'FX',
      apiCatalogActive: false,
      hasLiveCatalog: false,
    });
    expect(offlineMt5.primaryAction?.target).toBe('connect-mt5');
    expect(offlineMt5.secondaryAction?.target).toBe('data-sources');
  });
});

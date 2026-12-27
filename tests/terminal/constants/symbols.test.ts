import { describe, expect, it } from 'vitest';
import { getSymbolSpec, stripBrokerSuffix } from '@/constants/symbols';
import { backtestSeriesKey } from '@/stores/backtest-state';

describe('Market Data API symbol specs and backtest series isolation', () => {
  it('strips venue prefixes and delimiters when inferring FX, Gold, and Crypto specs', () => {
    expect(stripBrokerSuffix('TWELVEDATA:XAU/USD')).toBe('XAUUSD');
    expect(stripBrokerSuffix('OANDA:EUR_USD')).toBe('EURUSD');
    expect(stripBrokerSuffix('COINBASE:BTC-USD')).toBe('BTCUSD');
    expect(stripBrokerSuffix('OKX:ETH-USDT')).toBe('ETHUSDT');

    const eur = getSymbolSpec('EUR/USD');
    expect(eur.precision).toBe(5);
    expect(eur.pipSize).toBe(0.0001);
    expect(eur.pipValuePerLot).toBe(10);

    const jpy = getSymbolSpec('TWELVEDATA:USD/JPY');
    expect(jpy.precision).toBe(3);
    expect(jpy.pipSize).toBe(0.01);

    const oandaGold = getSymbolSpec('OANDA:XAU_USD');
    expect(oandaGold.precision).toBe(2);
    expect(oandaGold.pipSize).toBe(0.1);
    expect(oandaGold.pipValuePerLot).toBe(10);

    const paxg = getSymbolSpec('BINANCE:PAXGUSDT');
    expect(paxg.category).toBe('METALS');
    expect(paxg.pipSize).toBe(0.1);

    const btc = getSymbolSpec('COINBASE:BTC-USD');
    expect(btc.category).toBe('CRYPTO');
    expect(btc.pipSize).toBe(1);
    expect(btc.pipValuePerLot).toBe(1);

    const eth = getSymbolSpec('OKX:ETH-USDT');
    expect(eth.category).toBe('CRYPTO');
    expect(eth.pipSize).toBe(1);
    expect(eth.pipValuePerLot).toBe(1);
  });

  it('namespaces backtest warehouse keys by active data source to prevent MT5/API collisions', () => {
    const mt5Key = backtestSeriesKey('mt5', 'GOLD', '15m');
    const autoKey = backtestSeriesKey('auto', 'GOLD', '15m');
    const tdKey = backtestSeriesKey('twelvedata', 'GOLD', '15m');
    expect(mt5Key).not.toBe(autoKey);
    expect(autoKey).not.toBe(tdKey);
  });
});

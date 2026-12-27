import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, TrendingUp, User } from 'lucide-react';
import { exportDataUrlFile } from '@/lib/desktop-export';
import { getBrokerOffsetSec } from '@/lib/market/chart-time-utils';
import { getMarketDataset } from '@/lib/market/market-history-cache';
import { tickBus } from '@/lib/market/tick-bus';
import { getCachedTaviLogoImage, loadTaviLogoImage, SHARE_CARD_H, SHARE_CARD_W } from '@/lib/share/share-card-primitives';
import { copyPngDataUrlToClipboard } from '@/lib/share/share-drawings-codec';
import { paintTradeEntryCard } from '@/lib/share/share-trade-card-renderer';
import { buildShareTradeItems, formatShareTradeOptionLabel } from '@/lib/share/share-trade-card-utils';
import { cn } from '@/lib/utils';
import { useChartAppearanceStore } from '@/stores/chart-appearance-state';
import { useDataSourceStore } from '@/stores/data-source-state';
import { usePaperTradingStore } from '@/stores/paper-trading-state';
import { useShareStore } from '@/stores/share-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { Timeframe } from '@/lib/market/market.types';
import type { TradeCardHeroMetric } from '@/lib/share/share-trade-card-utils';

const METRIC_OPTIONS: ReadonlyArray<{ id: TradeCardHeroMetric; label: string }> = [
  { id: 'account-pct', label: 'ROI %' },
  { id: 'price-pct', label: 'Price %' },
  { id: 'r-multiple', label: 'R-Mult' },
  { id: 'pnl', label: '$ P&L' },
];

function lookupCachedBars(symbol: string, activeTf: Timeframe) {
  const order: Timeframe[] = [activeTf, '15m', '1H', '5m', '1D'];
  for (const tf of order) {
    const ds = getMarketDataset(symbol, tf);
    if (ds.bars.length >= 6) return { bars: ds.bars, tf };
  }
  return { bars: undefined, tf: undefined };
}

export function ShareTradeTab() {
  const wsPositions = useWorkspaceStore((s) => s.positions);
  const wsHistory = useWorkspaceStore((s) => s.history);
  const wsBalance = useWorkspaceStore((s) => s.balance);
  const activeTimeframe = useWorkspaceStore((s) => s.timeframe);
  const wsServerName = useWorkspaceStore((s) => s.bridge.serverName);
  const isPaper = useDataSourceStore((s) => s.config.activeSource !== 'mt5');
  const paper = usePaperTradingStore((s) => s.account);
  const positions = isPaper ? paper.positions : wsPositions;
  const history = isPaper ? paper.history : wsHistory;
  const balance = isPaper ? paper.balance : wsBalance;
  const serverName = isPaper ? 'Paper Account' : wsServerName;
  const timezone = useChartAppearanceStore((s) => s.appearance.timezone);
  const privacyMode = useShareStore((s) => s.privacyMode);
  const setPrivacyMode = useShareStore((s) => s.setPrivacyMode);
  const requestedTradeId = useShareStore((s) => s.selectedTradeId);
  const traderName = useUiPrefsStore((s) => s.prefs.traderName);

  const [selectedId, setSelectedId] = useState<string>('');
  const [metric, setMetric] = useState<TradeCardHeroMetric>('account-pct');
  const [showName, setShowName] = useState(true);
  const [liveTickSeq, setLiveTickSeq] = useState(0);
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(() => getCachedTaviLogoImage());
  const [logoReady, setLogoReady] = useState<boolean>(() => getCachedTaviLogoImage() !== null);
  const [painted, setPainted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (logoReady) return;
    let active = true;
    void loadTaviLogoImage().then((img) => { if (active) { setLogoImg(img); setLogoReady(true); } });
    return () => { active = false; };
  }, [logoReady]);

  const items = useMemo(
    () => buildShareTradeItems(positions, history, (sym) => tickBus.getLatest(sym)?.mid),
    [positions, history, liveTickSeq],
  );

  useEffect(() => {
    if (requestedTradeId && items.some((it) => it.id === requestedTradeId)) {
      setSelectedId(requestedTradeId);
    }
  }, [requestedTradeId, items]);

  const activeItem = useMemo(() => {
    if (items.length === 0) return null;
    return items.find((it) => it.id === selectedId) ?? items[0];
  }, [items, selectedId]);

  useEffect(() => {
    if (!activeItem || activeItem.kind !== 'OPEN') return;
    let lastPush = 0;
    const unsub = tickBus.subscribe(activeItem.symbol, () => {
      const now = Date.now();
      if (now - lastPush < 250) return;
      lastPush = now;
      setLiveTickSeq((n) => n + 1);
    });
    const timer = window.setInterval(() => setLiveTickSeq((n) => n + 1), 15_000);
    return () => { unsub(); window.clearInterval(timer); };
  }, [activeItem?.id, activeItem?.kind, activeItem?.symbol]);

  useEffect(() => {
    if (!logoReady || !canvasRef.current || !activeItem) { setPainted(false); return; }
    const cached = lookupCachedBars(activeItem.symbol, activeTimeframe);
    const ok = paintTradeEntryCard(canvasRef.current, {
      item: activeItem, metric, privacyMode, accountBalance: balance,
      serverName, traderName: showName ? traderName : '',
      bars: cached.bars, timeframeLabel: cached.tf,
      timezone, brokerOffsetSec: getBrokerOffsetSec(), nowMs: Date.now(), logoImg,
    });
    if (ok) setPainted(true);
  }, [activeItem, activeTimeframe, metric, privacyMode, balance, serverName, showName, traderName, timezone, liveTickSeq, logoImg, logoReady]);

  const handleSelectMetric = (next: TradeCardHeroMetric) => {
    if (next === 'pnl' && privacyMode === 'r-pct') setPrivacyMode('full');
    setMetric(next);
  };

  const handleCopy = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !painted) return;
    if (await copyPngDataUrlToClipboard(canvas.toDataURL('image/png'))) { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !painted || !activeItem) return;
    setSaveError(null);
    const filename = `tavi_${activeItem.kind === 'OPEN' ? 'position' : 'trade'}_${activeItem.symbol.toLowerCase()}_${activeItem.side.toLowerCase()}.png`;
    try {
      const res = await exportDataUrlFile(canvas.toDataURL('image/png'), filename);
      if (res.status === 'saved') { setSaved(true); window.setTimeout(() => setSaved(false), 1800); }
      else if (res.status === 'error') setSaveError(res.error ?? 'Could not save PNG file.');
    } catch (err) { setSaveError(err instanceof Error ? err.message : 'Could not export PNG.'); }
  };

  const openItems = useMemo(() => items.filter((it) => it.kind === 'OPEN'), [items]);
  const closedItems = useMemo(() => items.filter((it) => it.kind === 'CLOSED'), [items]);

  if (!activeItem) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-[8px] border border-dashed border-line bg-surface px-6 py-16 text-center">
        <TrendingUp className="h-6 w-6 text-ink-muted" />
        <p className="text-[12.5px] font-semibold text-ink">No open positions or closed deals yet</p>
        <p className="max-w-[380px] text-[11px] text-ink-muted">
          Place a paper trade or connect MetaTrader 5 to generate a shareable position and entry card with live price levels.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          aria-label="Select position or closed trade"
          value={activeItem.id}
          onChange={(e) => setSelectedId(e.target.value)}
          className="h-[28px] max-w-[320px] rounded-[5px] border border-line bg-surface px-2.5 font-num text-[10.5px] text-ink outline-none focus:border-line-focus cursor-pointer"
        >
          {openItems.length > 0 && (
            <optgroup label={`Open Positions (${openItems.length})`} className="bg-elevated">
              {openItems.map((it) => (
                <option key={it.id} value={it.id} className="bg-elevated">
                  {formatShareTradeOptionLabel(it, privacyMode, balance)}
                </option>
              ))}
            </optgroup>
          )}
          {closedItems.length > 0 && (
            <optgroup label={`Closed Deals (${closedItems.length})`} className="bg-elevated">
              {closedItems.slice(0, 80).map((it) => (
                <option key={it.id} value={it.id} className="bg-elevated">
                  {formatShareTradeOptionLabel(it, privacyMode, balance)}
                </option>
              ))}
            </optgroup>
          )}
        </select>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-[5px] border border-line bg-surface p-0.5 text-[10px]">
            {METRIC_OPTIONS.map((opt) => {
              const disabled =
                (opt.id === 'r-multiple' && Math.abs(activeItem.rMultiple) < 0.005)
                || (opt.id === 'account-pct' && balance <= 0);
              const active = metric === opt.id && !(opt.id === 'pnl' && privacyMode === 'r-pct');
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleSelectMetric(opt.id)}
                  className={cn(
                    'rounded-[3px] px-2 py-0.5 font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed',
                    active ? 'bg-elevated text-ink ring-1 ring-inset ring-line-focus/60' : 'text-ink-muted hover:text-ink-secondary',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {traderName.trim() && (
            <button
              type="button"
              aria-pressed={showName}
              onClick={() => setShowName((v) => !v)}
              className={cn(
                'inline-flex h-[28px] items-center gap-1.5 rounded-[5px] border px-2.5 text-[10.5px] font-medium transition-colors cursor-pointer',
                showName
                  ? 'border-line-focus bg-elevated text-ink'
                  : 'border-line bg-surface text-ink-muted hover:text-ink-secondary',
              )}
            >
              <User className="h-3 w-3" />
              <span>{showName ? traderName.trim() : 'Name Hidden'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative overflow-hidden rounded-[8px] border border-line bg-surface-deep shadow-lg">
        <canvas ref={canvasRef} width={SHARE_CARD_W} height={SHARE_CARD_H} aria-label={`${activeItem.symbol} ${activeItem.side} Trade Card`} className="block aspect-video w-full" />
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 truncate text-[10.5px] text-bear-bright">{saveError ?? ''}</div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" disabled={!painted} onClick={() => void handleCopy()} className="inline-flex h-[30px] items-center gap-1.5 rounded-[5px] bg-white px-3.5 text-[11px] font-semibold text-black hover:bg-neutral-200 disabled:opacity-40 cursor-pointer">
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied' : 'Copy Card'}</span>
          </button>
          <button type="button" disabled={!painted} onClick={() => void handleSave()} className="inline-flex h-[30px] items-center gap-1.5 rounded-[5px] border border-line bg-elevated px-3 text-[11px] font-medium text-ink hover:border-line-focus disabled:opacity-40 cursor-pointer">
            {saved ? <Check className="h-3.5 w-3.5 text-bull-bright" /> : <Download className="h-3.5 w-3.5" />}
            <span>{saved ? 'Saved' : 'Save PNG'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

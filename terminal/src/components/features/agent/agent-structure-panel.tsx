import { useMemo, useState } from 'react';
import { Camera, Check, ChevronUp, Copy, Radio, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { StatusDot } from '@/components/ui/status-dot';
import { getSymbolSpec } from '@/constants/symbols';
import { agentClient } from '@/lib/bridge/agent-client';
import { captureActiveChartPng } from '@/lib/bridge/chart-snapshot-utils';
import { getBrokerOffsetSec } from '@/lib/market/chart-time-utils';
import { cn } from '@/lib/utils';
import { useAgentStore } from '@/stores/agent-state';
import { useDrawingStore } from '@/stores/drawing-state';
import { toast } from '@/stores/toast-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { StructureReadoutCard } from './structure-readout-card';

const FEED_CHIPS = [
  { id: 'ohlcv', label: 'Bars' },
  { id: 'ticks', label: 'Quote' },
  { id: 'structure', label: 'Structure' },
  { id: 'drawings', label: 'Drawings' },
  { id: 'account', label: 'Exposure' },
  { id: 'vision', label: 'PNG' },
] as const;

export function AgentStructurePanel() {
  const symbol = useWorkspaceStore((s) => s.symbol);
  const timeframe = useWorkspaceStore((s) => s.timeframe);
  const appendLog = useWorkspaceStore((s) => s.appendBridgeLog);

  const allDrawings = useDrawingStore((s) => s.drawings);
  const context = useAgentStore((s) => s.context);
  const telemetry = useAgentStore((s) => s.telemetry);
  const activeSnapshot = useAgentStore((s) => s.snapshotsBySymbol[symbol.toUpperCase()] ?? null);
  const setConfig = useAgentStore((s) => s.setConfig);
  const setLatestSnapshot = useAgentStore((s) => s.setLatestSnapshot);

  const [feedsOpen, setFeedsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [snapBusy, setSnapBusy] = useState(false);

  const spec = getSymbolSpec(symbol);
  const pinnedDrawings = useMemo(
    () => allDrawings.filter((d) => d.pinnedToAgent && d.symbol === symbol),
    [allDrawings, symbol],
  );
  const activeCtx = context?.symbol === symbol ? context : null;
  const enabledFeeds = telemetry.config.enabledFeeds;
  const schemaVersion = telemetry.config.schemaVersion ?? 'v2';
  const estTokens = context?.estimatedTokens ?? telemetry.lastTokens;

  const toggleFeed = (id: string) => {
    const nextFeeds = enabledFeeds.includes(id)
      ? enabledFeeds.filter((f) => f !== id)
      : [...enabledFeeds, id];
    const nextCfg = { ...telemetry.config, enabledFeeds: nextFeeds };
    setConfig(nextCfg);
    void agentClient.updateConfig(nextCfg);
  };

  const toggleSchemaVersion = () => {
    const nextVer = schemaVersion === 'v2' ? 'v1' : 'v2';
    const nextCfg = { ...telemetry.config, schemaVersion: nextVer } as const;
    setConfig(nextCfg);
    void agentClient.updateConfig(nextCfg);
    void agentClient.getContext(symbol, timeframe, enabledFeeds, nextVer, getBrokerOffsetSec()).then((snap) => {
      if (snap) useAgentStore.getState().setContext(snap);
    });
  };

  const handleCopyContext = async () => {
    const fresh = (await agentClient.getContext(symbol, timeframe, enabledFeeds, schemaVersion, getBrokerOffsetSec())) ?? context;
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(fresh, null, 2));
      setCopied(true);
      toast.copy('Copied market context JSON', `${symbol} · ${timeframe}`);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { toast.error('Clipboard copy unavailable'); }
  };

  const handleCapturePng = async () => {
    setSnapBusy(true);
    try {
      const shot = captureActiveChartPng();
      if (!shot) return;
      const meta = await agentClient.submitSnapshot(shot);
      if (meta) {
        setLatestSnapshot(meta);
        appendLog('INFO', `Chart PNG snapshot saved (${meta.width}x${meta.height}, ${(meta.bytes / 1024).toFixed(0)} KB)`);
      }
    } finally {
      setSnapBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
        <StructureReadoutCard spec={spec} timeframe={timeframe} context={activeCtx} />

        {activeSnapshot && (
          <div className="overflow-hidden rounded-[6px] border border-line bg-surface-deep">
            <img src={activeSnapshot.dataUrl} alt={`${activeSnapshot.symbol} snapshot`} className="h-[88px] w-full object-cover" />
            <div className="flex items-center justify-between px-2.5 py-1 font-num text-[9px] text-ink-muted">
              <span>{activeSnapshot.symbol} {activeSnapshot.timeframe} · {activeSnapshot.width}x{activeSnapshot.height}</span>
              <span>{(activeSnapshot.bytes / 1024).toFixed(0)} KB</span>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-line bg-surface-deep">
        <button
          type="button"
          onClick={() => setFeedsOpen((v) => !v)}
          aria-expanded={feedsOpen}
          className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors duration-150 hover:bg-hover/50 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 text-[9.5px] font-medium text-ink-secondary">
            <SlidersHorizontal className="h-3 w-3 text-ink-muted" />
            <span>AI Context</span>
            <span className="font-num text-[9px] text-ink-muted">
              {enabledFeeds.length}/{FEED_CHIPS.length} · {schemaVersion}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-num text-[9px] text-ink-muted">
            <span>~{estTokens} tok</span>
            <ChevronUp className={cn('h-3 w-3 transition-transform duration-150', feedsOpen && 'rotate-180')} />
          </span>
        </button>

        {feedsOpen && (
          <div className="border-t border-line/70 px-3 py-2">
            <div className="mb-1.5 flex items-center justify-between text-[9px] text-ink-muted">
              <span>Included MCP / AI feeds</span>
              <button
                type="button"
                onClick={toggleSchemaVersion}
                title="Toggle context schema version (v2 enriched / v1 legacy)"
                className="rounded-[4px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[8.5px] font-semibold uppercase text-ink-secondary transition-colors duration-150 hover:border-line-focus hover:text-ink cursor-pointer"
              >
                Schema: {schemaVersion}
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {FEED_CHIPS.map((chip) => {
                const on = enabledFeeds.includes(chip.id);
                const suffix = chip.id === 'drawings' ? ` (${pinnedDrawings.length})` : '';
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => toggleFeed(chip.id)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 font-num text-[9.5px] transition-colors duration-150 cursor-pointer',
                      on
                        ? 'border-line-focus bg-active text-ink font-medium'
                        : 'border-line bg-elevated/60 text-ink-muted hover:text-ink-secondary',
                    )}
                  >
                    {on && <Check className="h-2.5 w-2.5 text-ink-secondary" />}
                    <span>{chip.label}{suffix}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5 border-t border-line/70 p-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyContext()}
              className="inline-flex h-[28px] items-center justify-center gap-1.5 rounded-[6px] border border-line bg-elevated px-2 text-[10px] font-medium text-ink transition-colors duration-150 hover:border-line-focus hover:bg-hover cursor-pointer"
            >
              {copied ? <Check className="h-3 w-3 text-bull-bright" /> : <Copy className="h-3 w-3 text-ink-secondary" />}
              <span>{copied ? 'Copied JSON' : 'Copy JSON'}</span>
            </button>
            <button
              type="button"
              disabled={snapBusy}
              onClick={() => void handleCapturePng()}
              className="inline-flex h-[28px] items-center justify-center gap-1.5 rounded-[6px] border border-line bg-elevated px-2 text-[10px] font-medium text-ink transition-colors duration-150 hover:border-line-focus hover:bg-hover disabled:opacity-50 cursor-pointer"
            >
              <Camera className="h-3 w-3 text-ink-secondary" />
              <span>{snapBusy ? 'Capturing...' : 'Capture PNG'}</span>
            </button>
          </div>
          <div className="flex items-center justify-between font-num text-[9px] text-ink-muted">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3 w-3 text-ink-secondary" />
              Read-only · Ghost only
            </span>
            <span className="inline-flex items-center gap-1">
              <StatusDot tone={telemetry.wsListening ? 'bull' : 'muted'} />
              <Radio className="h-2.5 w-2.5" /> {telemetry.wsClients} ws
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

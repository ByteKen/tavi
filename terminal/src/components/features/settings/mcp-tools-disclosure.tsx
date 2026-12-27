import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Code2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SETTINGS_FOCUS_RING } from './settings-primitives';

interface McpToolSummary {
  name: string;
  readOnly: boolean;
  summary: string;
}

interface RawMcpTool {
  name?: string;
  description?: string;
  annotations?: { readOnlyHint?: boolean };
  inputSchema?: Record<string, unknown>;
}

const FALLBACK_TOOLS: readonly McpToolSummary[] = [
  { name: 'get_market_context', readOnly: true, summary: 'Live v2 market context (OHLCV, MTF, swings, BOS/CHoCH, POIs, sessions).' },
  { name: 'get_multi_symbol_context', readOnly: true, summary: 'Cross-symbol correlation and SMT divergence snapshot.' },
  { name: 'get_volume_profile', readOnly: true, summary: 'Session POC, value area (VAH/VAL), and anchored VWAP levels.' },
  { name: 'get_session_window_stats', readOnly: true, summary: 'Historical range, sweep, and breakout statistics by session.' },
  { name: 'get_economic_calendar', readOnly: true, summary: 'Upcoming and recent high-impact macro releases.' },
  { name: 'get_trade_history_analytics', readOnly: true, summary: 'Win rate, profit factor, expectancy, and drawdown breakdown.' },
  { name: 'get_pinned_drawings', readOnly: true, summary: 'User chart drawings explicitly pinned for AI context.' },
  { name: 'capture_chart_snapshot', readOnly: true, summary: 'PNG screenshot of the live annotated chart canvas.' },
  { name: 'validate_pine_script', readOnly: true, summary: 'Compiles and checks Pine Script v5 indicator/strategy code.' },
  { name: 'draw_chart_plan', readOnly: false, summary: 'Stages chart annotations (levels, zones, arrows) for review.' },
  { name: 'propose_ghost_setup', readOnly: false, summary: 'Stages a non-executing Order Ticket proposal for manual review.' },
];

async function fetchLiveToolsList(mcpUrl: string): Promise<RawMcpTool[] | null> {
  try {
    const res = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: { tools?: RawMcpTool[] } };
    return Array.isArray(data?.result?.tools) ? data.result.tools : null;
  } catch {
    return null;
  }
}

interface McpToolsDisclosureProps {
  mcpUrl: string;
  listening: boolean;
}

export function McpToolsDisclosure({ mcpUrl, listening }: McpToolsDisclosureProps) {
  const [open, setOpen] = useState(false);
  const [liveTools, setLiveTools] = useState<RawMcpTool[] | null>(null);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => { if (timerRef.current !== null) window.clearTimeout(timerRef.current); }, []);

  const ensureLiveTools = async (): Promise<RawMcpTool[] | null> => {
    if (liveTools) return liveTools;
    if (!listening) return null;
    const fetched = await fetchLiveToolsList(mcpUrl);
    if (fetched) setLiveTools(fetched);
    return fetched;
  };

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !liveTools && listening) void ensureLiveTools();
  };

  const handleCopySchema = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const fetched = await ensureLiveTools();
    const payload = fetched
      ? JSON.stringify({ tools: fetched }, null, 2)
      : JSON.stringify({ tools: FALLBACK_TOOLS }, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      setCopiedSchema(true);
      timerRef.current = window.setTimeout(() => { timerRef.current = null; setCopiedSchema(false); }, 1500);
    } catch { /* clipboard unavailable */ }
  };

  const rows: McpToolSummary[] = liveTools
    ? liveTools
        .filter((t): t is RawMcpTool & { name: string } => typeof t.name === 'string')
        .map((t) => {
          const fb = FALLBACK_TOOLS.find((f) => f.name === t.name);
          return {
            name: t.name,
            readOnly: t.annotations?.readOnlyHint ?? fb?.readOnly ?? true,
            summary: fb?.summary ?? (t.description ?? '').split('. ')[0],
          };
        })
    : [...FALLBACK_TOOLS];

  return (
    <div className="mt-3 border-t border-line-muted pt-2.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={handleToggle}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-[4px] py-0.5 text-[10.5px] font-medium text-ink-secondary transition-colors hover:text-ink cursor-pointer',
            SETTINGS_FOCUS_RING,
          )}
        >
          {open ? <ChevronDown className="h-3 w-3 text-ink-muted" /> : <ChevronRight className="h-3 w-3 text-ink-muted" />}
          <span>Exposed Tools</span>
          <span className="rounded-[3px] border border-line bg-elevated px-1.5 py-0.2 font-num text-[9.5px] text-ink-muted">
            {rows.length}
          </span>
        </button>

        <button
          type="button"
          onClick={(e) => void handleCopySchema(e)}
          className={cn(
            'inline-flex h-[24px] items-center gap-1 rounded-[4px] border border-line bg-elevated px-2 text-[10px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer',
            SETTINGS_FOCUS_RING,
          )}
        >
          {copiedSchema ? <Check className="h-2.5 w-2.5 text-bull-bright" /> : <Code2 className="h-2.5 w-2.5" />}
          <span>{copiedSchema ? 'Schema Copied' : 'Copy Schema'}</span>
        </button>
      </div>

      {open && (
        <div className="mt-2 divide-y divide-line-muted/70 rounded-[5px] border border-line bg-surface">
          {rows.map((tool) => (
            <div key={tool.name} className="flex items-baseline justify-between gap-2.5 px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <span className="font-num text-[10.5px] font-medium text-ink">{tool.name}</span>
                <p className="mt-0.5 text-[10px] leading-snug text-ink-muted">{tool.summary}</p>
              </div>
              <span className="shrink-0 rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[8.5px] uppercase text-ink-muted">
                {tool.readOnly ? 'Read' : 'Stage'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

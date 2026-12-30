import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { useDismissOnOutsideClick } from '@/hooks/use-dismiss-on-outside-click';
import { dataSourceClient } from '@/lib/bridge/data-source-client';
import { isTauriRuntime } from '@/lib/tauri-ipc';
import { cn } from '@/lib/utils';
import { useBrokerSymbolsStore } from '@/stores/broker-symbols-state';
import { useWatchlistStore } from '@/stores/watchlist-state';
import type { SymbolCode } from '@/lib/market/market.types';

interface PopoutSymbolPickerProps {
  symbol: SymbolCode;
  onSelect: (symbol: SymbolCode) => void;
}

/** Compact searchable symbol picker inside detached pop-out chart window titlebars. */
export function PopoutSymbolPicker({ symbol, onSelect }: PopoutSymbolPickerProps) {
  const watchlist = useWatchlistStore((s) => s.symbols);
  const brokerSymbols = useBrokerSymbolsStore((s) => s.symbols);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [remoteHits, setRemoteHits] = useState<Array<{ code: string; desc: string }>>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => setOpen(false), []);
  useDismissOnOutsideClick(open, rootRef, close, 'pointerdown');

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open || !isTauriRuntime() || query.trim().length < 2) { setRemoteHits([]); return; }
    let cancelled = false;
    const id = window.setTimeout(() => {
      void dataSourceClient.searchSymbols(query.trim(), 14).then((catalog) => {
        if (!cancelled) {
          setRemoteHits((catalog.symbols ?? []).map((r) => ({ code: r.name, desc: r.description || r.path })));
        }
      }).catch(() => {});
    }, 160);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [open, query]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    const out: Array<{ code: string; desc: string }> = [];
    const push = (code: string, desc: string) => {
      const k = code.toUpperCase();
      if (!code || seen.has(k)) return;
      if (q && !k.includes(q.toUpperCase()) && !desc.toLowerCase().includes(q)) return;
      seen.add(k);
      out.push({ code, desc });
    };
    for (const s of watchlist) push(s, 'Watchlist');
    for (const b of brokerSymbols) push(b.name, b.description || b.path);
    for (const r of remoteHits) push(r.code, r.desc);
    return out.slice(0, 24);
  }, [query, watchlist, brokerSymbols, remoteHits]);

  const pick = (code: string) => {
    onSelect(code as SymbolCode);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={rootRef} data-no-drag="true" className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-[26px] items-center gap-1.5 rounded-[5px] border border-line bg-elevated px-2 text-[11.5px] font-semibold text-ink transition-colors hover:border-line-focus cursor-pointer"
      >
        <SymbolIcon symbol={symbol} size="xs" />
        <span>{symbol}</span>
        <ChevronDown className="h-3 w-3 text-ink-muted" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -3, scale: 0.98 }}
            transition={{ duration: 0.11 }}
            className="absolute top-[32px] left-0 z-50 w-[240px] overflow-hidden rounded-[7px] border border-line bg-elevated shadow-[0_14px_38px_rgba(0,0,0,0.65)]"
          >
            <div className="relative border-b border-line p-2">
              <Search className="pointer-events-none absolute top-1/2 left-4 h-3 w-3 -translate-y-1/2 text-ink-muted" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const target = items[0]?.code ?? query.trim().toUpperCase();
                    if (target) pick(target);
                  }
                }}
                placeholder="Search symbol (e.g. BTCUSD)…"
                className="h-[26px] w-full rounded-[4px] border border-line bg-surface pl-6.5 pr-2 text-[11px] text-ink placeholder:text-ink-muted outline-none focus:border-line-focus"
              />
            </div>
            <div className="max-h-[240px] divide-y divide-line-muted/50 overflow-y-auto py-1">
              {items.length === 0 ? (
                <div className="px-3 py-4 text-center text-[10.5px] text-ink-muted">
                  {query.trim() ? 'Press Enter to load custom symbol' : 'Type a symbol name…'}
                </div>
              ) : (
                items.map((it) => (
                  <button
                    key={it.code}
                    type="button"
                    onClick={() => pick(it.code)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors cursor-pointer',
                      it.code.toUpperCase() === symbol.toUpperCase() ? 'bg-hover text-ink' : 'text-ink-secondary hover:bg-hover/60 hover:text-ink',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <SymbolIcon symbol={it.code} size="xs" />
                      <span className="truncate text-[11px] font-semibold">{it.code}</span>
                    </span>
                    <span className="truncate text-[9.5px] text-ink-muted">{it.desc}</span>
                  </button>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

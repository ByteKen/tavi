import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { StatusDot } from '@/components/ui/status-dot';
import { formatAiModelDisplayName } from '@/lib/chat/ai-model-meta';
import { cn } from '@/lib/utils';
import { useChatStore } from '@/stores/chat-state';
import { AiModelAvatar } from './ai-model-avatar';
import {
  buildActiveProviderModelGroup,
  computeModelPopoverLayout,
  MODEL_SEARCH_MIN_ITEMS,
} from './chat-model-popover-utils';
import { ChatReasoningBar, formatReasoningBadge } from './chat-reasoning-bar';
import type { ReasoningEffort } from '@/lib/chat/chat.types';
import type { ModelPopoverLayout } from './chat-model-popover-utils';

interface ChatModelPickerProps {
  onOpenSettings: () => void;
  compact?: boolean;
  placement?: 'up' | 'down';
}

export function ChatModelPicker({ onOpenSettings, compact = false, placement = 'down' }: ChatModelPickerProps) {
  const reducedMotion = useReducedMotion();
  const config = useChatStore((s) => s.config);
  const presets = useChatStore((s) => s.presets);
  const savedCustomModels = useChatStore((s) => s.savedCustomModels);
  const keyStatuses = useChatStore((s) => s.keyStatuses);
  const updateConfig = useChatStore((s) => s.updateConfig);
  const removeCustomModel = useChatStore((s) => s.removeCustomModel);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<ModelPopoverLayout | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const hasSavedKey = useMemo(
    () => Boolean(keyStatuses.find((k) => k.provider === config.provider)?.configured),
    [keyStatuses, config.provider],
  );

  const activeGroup = useMemo(
    () => buildActiveProviderModelGroup({ config, presets, savedCustomModels, hasSavedKey, query }),
    [config, presets, savedCustomModels, hasSavedKey, query],
  );

  const showSearch = activeGroup.totalModels >= MODEL_SEARCH_MIN_ITEMS;
  const activeLabel = formatAiModelDisplayName(config.model, config.provider);
  const effortBadge = formatReasoningBadge(config.reasoningEffort);
  const isUp = (layout?.dir ?? placement) === 'up';

  const measure = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const anchorEl = compact ? (el.closest('[data-chat-composer-box]') as HTMLElement | null) ?? el : el;
    setLayout(computeModelPopoverLayout(anchorEl.getBoundingClientRect(), window.innerWidth, window.innerHeight, placement));
  }, [compact, placement]);

  useLayoutEffect(() => {
    if (!open) return;
    measure();
  }, [open, measure]);

  useEffect(() => {
    if (!open) { setQuery(''); return; }
    const focusTimer = showSearch ? window.setTimeout(() => searchRef.current?.focus(), 40) : undefined;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('mousedown', onDown); window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', measure); window.addEventListener('scroll', measure, true);
    return () => {
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true);
    };
  }, [open, measure, showSearch]);

  const handleEffortChange = (reasoningEffort: ReasoningEffort) => { void updateConfig({ reasoningEffort }); };
  const handleSelect = (model: string) => {
    setOpen(false);
    if (model === config.model) return;
    void updateConfig({ model });
  };

  return (
    <div ref={rootRef} className={cn('min-w-0', compact ? 'shrink' : 'relative flex-1')}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={`${activeLabel} (${activeGroup.preset.label})`}
        className={cn(
          'flex min-w-0 items-center justify-between gap-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer',
          compact
            ? 'h-7 max-w-[210px] rounded-[7px] border border-transparent bg-transparent px-2 hover:bg-hover'
            : 'h-[28px] w-full rounded-[6px] border border-line bg-surface px-2 hover:border-line-focus',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <AiModelAvatar model={config.model} provider={config.provider} size="sm" />
          <span className={cn('truncate font-medium', compact ? 'text-[12px] text-ink' : 'font-num text-[11.5px] text-ink')}>{activeLabel}</span>
          {effortBadge && (
            <span className="shrink-0 rounded-[4px] border border-line/70 bg-surface/60 px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-ink-muted">
              {effortBadge}
            </span>
          )}
          <StatusDot tone={activeGroup.ready ? 'bull' : 'muted'} />
        </span>
        <ChevronDown className={cn('h-3 w-3 shrink-0 text-ink-muted transition-transform', isUp !== open && 'rotate-180')} />
      </button>

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {open && layout && (
            <motion.div
              ref={menuRef}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: isUp ? 6 : -5, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: isUp ? 6 : -5, scale: 0.985 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              style={{ left: layout.left, width: layout.width, top: layout.top, bottom: layout.bottom, maxHeight: layout.maxHeight }}
              className={cn(
                'fixed z-[70] flex flex-col overflow-hidden rounded-[12px] border border-white/15 bg-elevated shadow-[0_20px_50px_rgba(0,0,0,0.9)]',
                isUp ? 'origin-bottom' : 'origin-top',
              )}
            >
              {showSearch && (
                <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.08] bg-elevated px-3 py-2">
                  <Search className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search ${activeGroup.preset.label} models…`}
                    aria-label="Search models"
                    className="w-full bg-transparent text-[12.5px] text-ink placeholder:text-ink-muted outline-none"
                  />
                  {query && (
                    <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="rounded-[4px] p-0.5 text-ink-muted hover:text-white cursor-pointer">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                <div className="flex items-center justify-between px-2.5 pb-1 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
                  <span>{activeGroup.preset.label}</span>
                  <span className={cn('font-num text-[10px]', activeGroup.ready ? 'text-bull-bright' : 'text-ink-muted')}>
                    {activeGroup.statusLabel}
                  </span>
                </div>
                {activeGroup.models.length === 0 ? (
                  <div className="px-3 py-5 text-center text-[12px] text-ink-muted">No matching models</div>
                ) : (
                  activeGroup.models.map((m) => {
                    const selected = m === config.model;
                    const isSavedCustom = activeGroup.customSet.has(m);
                    return (
                      <div
                        key={`${activeGroup.preset.id}:${m}`}
                        className={cn(
                          'group flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-2 transition-colors',
                          selected ? 'bg-white/[0.11] text-white' : 'text-ink-secondary hover:bg-white/[0.06] hover:text-white',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelect(m)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none cursor-pointer"
                        >
                          <AiModelAvatar model={m} provider={activeGroup.preset.id} size="sm" />
                          <span className={cn('truncate text-[12.5px]', selected ? 'font-semibold' : 'font-normal')}>
                            {formatAiModelDisplayName(m, activeGroup.preset.id)}
                          </span>
                          {isSavedCustom && (
                            <span className="shrink-0 rounded-[4px] border border-white/12 bg-white/[0.04] px-1.5 py-0.5 font-num text-[9.5px] uppercase text-ink-muted">saved</span>
                          )}
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {selected && <Check className="h-4 w-4 text-white" />}
                          {isSavedCustom && (
                            <button
                              type="button"
                              title="Remove saved custom model"
                              onClick={(e) => { e.stopPropagation(); removeCustomModel(activeGroup.preset.id, m); }}
                              className="flex h-5 w-5 items-center justify-center rounded-[4px] text-ink-muted opacity-0 transition-opacity hover:bg-bear/15 hover:text-bear-bright group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="shrink-0"><ChatReasoningBar value={config.reasoningEffort} onChange={handleEffortChange} /></div>

              <div className="shrink-0 border-t border-white/[0.08] bg-elevated p-1.5">
                <button
                  type="button"
                  onClick={() => { setOpen(false); onOpenSettings(); }}
                  className="flex w-full items-center justify-center gap-2 rounded-[7px] px-3 py-2 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/45 cursor-pointer"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Switch Provider &amp; API Keys…</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

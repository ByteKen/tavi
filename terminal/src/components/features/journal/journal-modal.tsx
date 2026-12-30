import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Camera, Plus, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ImageLightboxModal } from '@/components/shared/image-lightbox-modal';
import { formatShortcut } from '@/lib/platform';
import { filterJournalEntries } from '@/lib/history/journal-export-utils';
import { useDrawingStore } from '@/stores/drawing-state';
import { useJournalModalStore } from '@/stores/journal-modal-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { JournalArchiveSidebar } from './journal-archive-sidebar';
import { JournalEntryComposer } from './journal-entry-composer';
import { JournalEntryReader } from './journal-entry-reader';
import type { ImageLightboxData } from '@/components/shared/image-lightbox-modal';
import type { JournalFilterMode } from '@/lib/history/journal-export-utils';

const MODAL_EASE = [0.16, 1, 0.3, 1] as const;

export function JournalModal() {
  const open = useJournalModalStore((s) => s.open);
  const mode = useJournalModalStore((s) => s.mode);
  const selectedId = useJournalModalStore((s) => s.selectedId);
  const draftScreenshot = useJournalModalStore((s) => s.draftScreenshot);
  const openArchive = useJournalModalStore((s) => s.openArchive);
  const openNewEntry = useJournalModalStore((s) => s.openNewEntry);
  const openEntry = useJournalModalStore((s) => s.openEntry);
  const startEdit = useJournalModalStore((s) => s.startEdit);
  const cancelCompose = useJournalModalStore((s) => s.cancelCompose);
  const close = useJournalModalStore((s) => s.close);
  const saveEntry = useJournalModalStore((s) => s.saveEntry);
  const removeEntry = useJournalModalStore((s) => s.removeEntry);

  const entries = useWorkspaceStore((s) => s.journal);
  const symbol = useWorkspaceStore((s) => s.symbol);
  const timeframe = useWorkspaceStore((s) => s.timeframe);
  const pinnedCount = useDrawingStore((s) => s.drawings.filter((d) => d.pinnedToAgent).length);
  const reduced = Boolean(useReducedMotion());

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<JournalFilterMode>('all');
  const [zoomImage, setZoomImage] = useState<ImageLightboxData | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        if (useJournalModalStore.getState().open) close();
        else openArchive();
        return;
      }
      if (e.key === 'Escape' && useJournalModalStore.getState().open && !zoomImage) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, openArchive, zoomImage]);

  const filtered = useMemo(
    () => filterJournalEntries(entries, { query, filter, activeSymbol: symbol }),
    [entries, query, filter, symbol],
  );
  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedId) ?? filtered[0] ?? null,
    [entries, selectedId, filtered],
  );

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0.08 : 0.16, ease: MODAL_EASE }}
            onClick={close}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/62 p-4 backdrop-blur-[2px]"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Trade Journal"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.985, y: 4, transition: { duration: 0.12, ease: MODAL_EASE } }}
              transition={{ duration: reduced ? 0.08 : 0.18, ease: MODAL_EASE }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-[min(720px,88vh)] w-full max-w-[980px] flex-col overflow-hidden rounded-[8px] border border-line bg-surface shadow-[0_24px_64px_rgba(0,0,0,0.72)]"
            >
              <div className="flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-line bg-surface-deep px-4">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-3.5 w-3.5 text-ink-secondary" />
                  <span className="text-[12.5px] font-semibold tracking-[-0.01em] text-ink">Trade Journal</span>
                  <span className="rounded-[4px] border border-line bg-surface px-1.5 py-0.5 font-num text-[9.5px] text-ink-muted">
                    {entries.length}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openNewEntry(true)}
                    className="inline-flex h-[28px] items-center gap-1.5 rounded-[5px] bg-white px-2.5 text-[10.5px] font-semibold text-black transition-colors hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer"
                  >
                    <Camera className="h-3 w-3" /> New + Capture PNG
                  </button>
                  <kbd className="hidden sm:inline rounded-[4px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[9px] text-ink-muted">
                    {formatShortcut('Ctrl+J')}
                  </kbd>
                  <button
                    type="button"
                    aria-label="Close journal"
                    onClick={close}
                    className="flex h-6 w-6 items-center justify-center rounded-[4px] text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
                <JournalArchiveSidebar
                  entries={filtered}
                  totalCount={entries.length}
                  activeSymbol={symbol}
                  selectedId={selectedEntry?.id ?? null}
                  composing={mode === 'compose'}
                  query={query}
                  filter={filter}
                  onQueryChange={setQuery}
                  onFilterChange={setFilter}
                  onSelect={openEntry}
                />

                <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
                  {mode === 'compose' ? (
                    <JournalEntryComposer
                      key={`new-${draftScreenshot ? draftScreenshot.length : 0}`}
                      activeSymbol={symbol}
                      activeTimeframe={timeframe}
                      pinnedCount={pinnedCount}
                      initialScreenshot={draftScreenshot}
                      onSave={saveEntry}
                      onCancel={cancelCompose}
                      onZoomImage={setZoomImage}
                    />
                  ) : mode === 'edit' && selectedEntry ? (
                    <JournalEntryComposer
                      key={`edit-${selectedEntry.id}`}
                      existing={selectedEntry}
                      activeSymbol={symbol}
                      activeTimeframe={timeframe}
                      pinnedCount={pinnedCount}
                      initialScreenshot={null}
                      onSave={saveEntry}
                      onCancel={cancelCompose}
                      onZoomImage={setZoomImage}
                    />
                  ) : selectedEntry ? (
                    <JournalEntryReader
                      entry={selectedEntry}
                      onEdit={() => startEdit(selectedEntry.id)}
                      onDelete={() => removeEntry(selectedEntry.id)}
                      onZoomImage={setZoomImage}
                    />
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
                      <BookOpen className="h-5 w-5 text-ink-muted/60" />
                      <p className="text-[12.5px] font-semibold text-ink">Start your trading journal</p>
                      <p className="max-w-[300px] text-[11px] leading-relaxed text-ink-muted">
                        Capture a chart PNG with your drawings, tag the setup and execution, and export journal cards anytime.
                      </p>
                      <button
                        type="button"
                        onClick={() => openNewEntry(true)}
                        className="mt-1 inline-flex h-[30px] items-center gap-1.5 rounded-[5px] bg-white px-3.5 text-[11px] font-semibold text-black transition-colors hover:bg-neutral-200 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" /> New Entry + Capture Chart
                      </button>
                    </div>
                  )}
                </main>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ImageLightboxModal image={zoomImage} onClose={() => setZoomImage(null)} />
    </>
  );
}

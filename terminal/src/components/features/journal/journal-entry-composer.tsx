import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Maximize2, Pin, Trash2, Upload } from 'lucide-react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { formatShortcut } from '@/lib/platform';
import { captureActiveChartPng } from '@/lib/bridge/chart-snapshot-utils';
import { captureTradeChartPng } from '@/lib/bridge/trade-snapshot-utils';
import {
  JOURNAL_BIASES, JOURNAL_GRADES, JOURNAL_OUTCOMES, JOURNAL_TAG_PRESETS, readImageFileAsPngDataUrl,
} from '@/lib/history/journal-export-utils';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { biasToneClass, JournalExecutionTagPicker, outcomeToneClass } from './journal-badges';
import type { ImageLightboxData } from '@/components/shared/image-lightbox-modal';
import type { JournalEntry, JournalOutcome } from '@/lib/drawings/drawing.types';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { JournalDraftInput } from '@/stores/journal-modal-state';

interface JournalEntryComposerProps {
  existing?: JournalEntry | null;
  activeSymbol: SymbolCode;
  activeTimeframe: Timeframe;
  pinnedCount: number;
  initialScreenshot: string | null;
  onSave: (draft: JournalDraftInput, editingId?: string | null) => void;
  onCancel: () => void;
  onZoomImage: (image: ImageLightboxData) => void;
}

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus';

export function JournalEntryComposer({
  existing, activeSymbol, activeTimeframe, pinnedCount, initialScreenshot, onSave, onCancel, onZoomImage,
}: JournalEntryComposerProps) {
  const [title, setTitle] = useState(existing?.title ?? '');
  const [tag, setTag] = useState(existing?.setupTag ?? existing?.tag ?? 'OB Retest');
  const [mistakeTags, setMistakeTags] = useState<string[]>(existing?.mistakeTags ?? []);
  const [grade, setGrade] = useState<JournalEntry['grade']>(existing?.grade ?? 'A');
  const [bias, setBias] = useState<JournalEntry['bias']>(existing?.bias ?? 'BULLISH');
  const [outcome, setOutcome] = useState<JournalOutcome>(existing?.outcome ?? 'OPEN');
  const [note, setNote] = useState(existing?.note ?? '');
  const [screenshot, setScreenshot] = useState<string | null>(existing?.screenshotDataUrl ?? initialScreenshot);
  const [shotStatus, setShotStatus] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const symbol = existing?.symbol ?? activeSymbol;
  const timeframe = existing?.timeframe ?? activeTimeframe;
  const pinned = existing?.pinnedDrawings ?? pinnedCount;
  const canSubmit = note.trim().length > 0 || screenshot !== null;

  const flashStatus = (msg: string) => {
    setShotStatus(msg);
    window.setTimeout(() => setShotStatus((cur) => (cur === msg ? null : cur)), 1800);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          e.preventDefault();
          void readImageFileAsPngDataUrl(file).then((url) => {
            if (url) { setScreenshot(url); flashStatus('Pasted PNG from clipboard'); }
          });
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const handleCaptureChart = () => {
    const linked = existing?.tradeId ? useWorkspaceStore.getState().history.find((t) => t.id === existing.tradeId) : undefined;
    const shot = (linked ? captureTradeChartPng(linked) : null) ?? captureActiveChartPng();
    if (!shot) { flashStatus('Chart canvas unavailable'); return; }
    setScreenshot(shot.dataUrl);
    flashStatus(`Captured ${shot.symbol} ${shot.timeframe} (${shot.width}×${shot.height})`);
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const url = await readImageFileAsPngDataUrl(file).catch(() => null);
    if (url) { setScreenshot(url); flashStatus(`Loaded ${file.name}`); }
  };

  const submit = () => {
    if (!canSubmit) return;
    onSave({
      symbol, timeframe, title, tag, setupTag: tag, mistakeTags, grade, bias, outcome,
      note: note.trim() || `${symbol} ${timeframe} chart snapshot.`,
      pinnedDrawings: pinned, screenshotDataUrl: screenshot ?? undefined,
    }, existing?.id ?? null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SymbolIcon symbol={symbol} size="sm" />
            <span className="text-[13px] font-semibold tracking-[-0.01em] text-ink">{symbol}</span>
            <span className="rounded-[4px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[10px] text-ink-secondary">{timeframe}</span>
            {pinned > 0 && (
              <span className="inline-flex items-center gap-1 font-num text-[10px] text-ink-muted">
                <Pin className="h-2.5 w-2.5" /> {pinned} pinned
              </span>
            )}
          </div>
          <span className="text-[10.5px] font-medium text-ink-muted">
            {existing ? 'Editing Entry' : 'New Entry'}
          </span>
        </div>

        {/* Chart Snapshot Stage */}
        <div className="overflow-hidden rounded-[6px] border border-line bg-surface-deep">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-1.5">
            <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">
              Chart Snapshot {shotStatus && <span className="ml-2 font-num normal-case tracking-normal text-bull-bright">· {shotStatus}</span>}
            </span>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={handleCaptureChart} className={cn('inline-flex h-[25px] items-center gap-1 rounded-[4px] border border-line bg-elevated px-2 text-[10px] font-medium text-ink transition-colors hover:border-line-focus hover:bg-hover cursor-pointer', FOCUS_RING)}>
                <Camera className="h-3 w-3" /> {screenshot ? 'Recapture' : 'Capture Chart'}
              </button>
              <button type="button" onClick={() => fileRef.current?.click()} className={cn('inline-flex h-[25px] items-center gap-1 rounded-[4px] border border-line bg-surface px-2 text-[10px] text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer', FOCUS_RING)}>
                <Upload className="h-3 w-3" /> Upload
              </button>
              {screenshot && (
                <button type="button" onClick={() => setScreenshot(null)} aria-label="Remove screenshot" className={cn('inline-flex h-[25px] items-center justify-center rounded-[4px] border border-line bg-surface px-1.5 text-ink-muted transition-colors hover:border-bear/50 hover:text-bear-bright cursor-pointer', FOCUS_RING)}>
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void handleUploadFile(e)} />
            </div>
          </div>

          {screenshot ? (
            <button
              type="button"
              onClick={() => onZoomImage({ src: screenshot, title: `${symbol} · ${timeframe} Chart Snapshot`, subtitle: title.trim() || tag })}
              className={cn('group relative flex w-full items-center justify-center bg-void/90 p-2 cursor-zoom-in', FOCUS_RING)}
            >
              <img src={screenshot} alt={`${symbol} ${timeframe} snapshot`} className="max-h-[218px] w-auto max-w-full rounded-[4px] border border-line-muted object-contain" />
              <span className="pointer-events-none absolute right-3.5 bottom-3.5 inline-flex items-center gap-1 rounded-[4px] border border-line bg-elevated/95 px-2 py-0.5 text-[10px] font-medium text-ink opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100">
                <Maximize2 className="h-2.5 w-2.5" /> Expand
              </span>
            </button>
          ) : (
            <div className="flex h-[124px] flex-col items-center justify-center gap-1.5 bg-void/40 px-4 text-center">
              <Camera className="h-4.5 w-4.5 text-ink-muted/65" />
              <p className="text-[11px] font-medium text-ink-secondary">No chart snapshot attached</p>
              <p className="text-[10px] text-ink-muted">Click Capture Chart, upload an image, or paste with <span className="font-num">{formatShortcut('Ctrl+V')}</span></p>
            </div>
          )}
        </div>

        {/* Headline & Setup Tag */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.45fr_1fr]">
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">Headline (optional)</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`e.g. ${symbol} NY sweep below PDL`} className="h-[32px] rounded-[5px] border border-line bg-surface-deep px-2.5 text-[11.5px] text-ink placeholder:text-ink-muted outline-none transition-colors focus:border-line-focus" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">Setup Tag</span>
            <input type="text" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="OB Retest" className="h-[32px] rounded-[5px] border border-line bg-surface-deep px-2.5 text-[11.5px] text-ink placeholder:text-ink-muted outline-none transition-colors focus:border-line-focus" />
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {JOURNAL_TAG_PRESETS.map((preset) => (
            <button key={preset} type="button" onClick={() => setTag(preset)} className={cn('rounded-[4px] border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer', FOCUS_RING, tag === preset ? 'border-white bg-white font-semibold text-black' : 'border-line bg-surface-deep text-ink-secondary hover:border-line-focus hover:text-ink')}>
              {preset}
            </button>
          ))}
        </div>

        <JournalExecutionTagPicker value={mistakeTags} onChange={setMistakeTags} />

        {/* Segmented Grade / Bias / Outcome */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">Setup Grade</span>
            <div className="grid grid-cols-4 gap-1">
              {JOURNAL_GRADES.map((g) => (
                <button key={g} type="button" onClick={() => setGrade(g)} className={cn('h-[28px] rounded-[4px] border font-num text-[10.5px] font-semibold transition-colors cursor-pointer', FOCUS_RING, grade === g ? 'border-white bg-white text-black' : 'border-line bg-surface-deep text-ink-secondary hover:border-line-focus hover:text-ink')}>
                  {g}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">Directional Bias</span>
            <div className="grid grid-cols-3 gap-1">
              {JOURNAL_BIASES.map((b) => (
                <button key={b} type="button" onClick={() => setBias(b)} className={cn('h-[28px] rounded-[4px] border text-[10px] font-semibold transition-colors cursor-pointer', FOCUS_RING, bias === b ? biasToneClass(b) : 'border-line bg-surface-deep text-ink-muted hover:border-line-focus hover:text-ink-secondary')}>
                  {b === 'BULLISH' ? 'Bull' : b === 'BEARISH' ? 'Bear' : 'Flat'}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">Outcome</span>
            <div className="grid grid-cols-5 gap-1">
              {JOURNAL_OUTCOMES.map((o) => (
                <button key={o} type="button" onClick={() => setOutcome(o)} className={cn('h-[28px] rounded-[4px] border font-num text-[9px] font-semibold uppercase transition-colors cursor-pointer', FOCUS_RING, outcome === o ? outcomeToneClass(o) : 'border-line bg-surface-deep text-ink-muted hover:border-line-focus hover:text-ink-secondary')}>
                  {o === 'MISSED' ? 'Miss' : o}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Multi-line Notes */}
        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">Thesis, Execution &amp; Lessons</span>
            <span className="font-num text-[9.5px] text-ink-muted">{formatShortcut('Ctrl+Enter')} to save</span>
          </div>
          <textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(); } }} placeholder="Context / HTF narrative, trigger, invalidation, emotions, and post-trade review…" className="min-h-[96px] w-full resize-y rounded-[5px] border border-line bg-surface-deep p-2.5 text-[11.5px] leading-relaxed text-ink placeholder:text-ink-muted outline-none transition-colors focus:border-line-focus" />
        </label>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface-deep px-5 py-2.5">
        <span className="text-[10px] text-ink-muted">Saved locally to SQLite · Linked in Calendar</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onCancel} className={cn('h-[30px] rounded-[5px] border border-line bg-surface px-3 text-[11px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer', FOCUS_RING)}>
            Cancel
          </button>
          <button type="button" disabled={!canSubmit} onClick={submit} className={cn('inline-flex h-[30px] items-center gap-1.5 rounded-[5px] bg-white px-3.5 text-[11px] font-semibold text-black transition-colors hover:bg-neutral-200 disabled:opacity-40 cursor-pointer', FOCUS_RING)}>
            <Check className="h-3.5 w-3.5" /> {existing ? 'Update Entry' : 'Save Entry'}
          </button>
        </div>
      </div>
    </div>
  );
}

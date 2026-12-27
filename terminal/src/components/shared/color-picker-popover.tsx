import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Pipette, Plus } from 'lucide-react';
import {
  computeColorPopoverPos, hexToHsv, hsvToHex, isSwatchLight,
  isValidHexDraft, loadRecentColors, normalizeHexColor, pushRecentColor, SWATCH_PALETTE,
} from '@/lib/color-picker-utils';
import { cn } from '@/lib/utils';
import { ColorPickerSpectrum } from './color-picker-spectrum';

type PickerTab = 'palette' | 'custom';

interface ColorPickerPopoverProps {
  anchorEl: HTMLElement | null;
  value: string;
  initialTab?: PickerTab;
  onChange: (hex: string) => void;
  onClose: () => void;
}

interface EyeDropperCtor {
  new (): { open: () => Promise<{ sRGBHex: string }> };
}

const POPOVER_W = 246;
const POPOVER_H = 266;

export function ColorPickerPopover({ anchorEl, value, initialTab = 'palette', onChange, onClose }: ColorPickerPopoverProps) {
  const norm = normalizeHexColor(value);
  const [tab, setTab] = useState<PickerTab>(initialTab);
  const [hsv, setHsv] = useState(() => hexToHsv(norm));
  const [hexDraft, setHexDraft] = useState(norm);
  const [recent, setRecent] = useState<string[]>(() => loadRecentColors());
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 });

  const popRef = useRef<HTMLDivElement>(null);
  const hsvRef = useRef(hsv);
  hsvRef.current = hsv;

  const hasEyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window;

  useEffect(() => {
    setHexDraft(norm);
    if (hsvToHex(hsvRef.current.h, hsvRef.current.s, hsvRef.current.v) !== norm) {
      setHsv(hexToHsv(norm));
    }
  }, [norm]);

  useLayoutEffect(() => {
    if (!anchorEl) return;
    const sync = () => {
      const rect = anchorEl.getBoundingClientRect();
      const h = popRef.current?.offsetHeight || POPOVER_H;
      setPos(computeColorPopoverPos(rect, POPOVER_W, h, window.innerWidth, window.innerHeight));
    };
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    return () => { window.removeEventListener('resize', sync); window.removeEventListener('scroll', sync, true); };
  }, [anchorEl, tab]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || popRef.current?.contains(target) || anchorEl?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => { window.removeEventListener('pointerdown', onPointerDown, true); window.removeEventListener('keydown', onKeyDown, true); };
  }, [anchorEl, onClose]);

  const emitHex = (hex: string, recordRecent = false) => {
    const clean = normalizeHexColor(hex);
    onChange(clean);
    setHexDraft(clean);
    if (recordRecent) setRecent(pushRecentColor(clean));
  };

  const handleEyeDropper = async () => {
    const Ctor = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
    if (!Ctor) return;
    try {
      const res = await new Ctor().open();
      if (res?.sRGBHex) {
        const picked = normalizeHexColor(res.sRGBHex);
        setHsv(hexToHsv(picked));
        emitHex(picked, true);
      }
    } catch { /* cancelled */ }
  };

  return createPortal(
    <div
      ref={popRef}
      data-color-popover="true"
      role="dialog"
      aria-label="Color picker"
      style={{ top: pos.top, left: pos.left, width: POPOVER_W }}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed z-[140] overflow-hidden rounded-[8px] border border-line bg-surface p-2.5 shadow-[0_20px_54px_rgba(0,0,0,0.55)] select-none"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="grid flex-1 grid-cols-2 rounded-[5px] border border-line bg-surface-deep p-0.5 text-[10.5px]">
          {(['palette', 'custom'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                'rounded-[4px] py-1 font-medium capitalize transition-colors duration-150 cursor-pointer',
                tab === t ? 'bg-active text-ink' : 'text-ink-muted hover:text-ink-secondary',
              )}
            >
              {t}
            </button>
          ))}
        </div>
        {hasEyeDropper && (
          <button
            type="button"
            title="Pick color from screen"
            aria-label="Pick color from screen"
            onClick={() => void handleEyeDropper()}
            className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border border-line bg-elevated text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer"
          >
            <Pipette className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {tab === 'palette' ? (
        <div className="space-y-2.5">
          <div className="grid grid-cols-10 gap-1">
            {SWATCH_PALETTE.map((hex) => {
              const selected = norm === hex;
              const light = isSwatchLight(hex);
              return (
                <button
                  key={hex}
                  type="button"
                  title={hex.toUpperCase()}
                  aria-label={`Select ${hex}`}
                  onClick={() => { emitHex(hex); onClose(); }}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    'relative flex h-[19px] w-[19px] items-center justify-center rounded-[4px] border transition-transform duration-100 hover:scale-110 cursor-pointer',
                    selected ? 'border-accent ring-1 ring-accent/60 scale-105' : 'border-line/70',
                  )}
                >
                  {selected && <Check className={cn('h-2.5 w-2.5 stroke-[3]', light ? 'text-[#111113]' : 'text-white')} />}
                </button>
              );
            })}
          </div>

          <div className="border-t border-line pt-2">
            <div className="mb-1 flex items-center justify-between text-[9.5px] text-ink-muted">
              <span>Custom</span>
              <button
                type="button"
                onClick={() => setTab('custom')}
                className="inline-flex items-center gap-0.5 text-[9.5px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
              >
                <Plus className="h-2.5 w-2.5" /> Spectrum
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {recent.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={hex.toUpperCase()}
                  onClick={() => { emitHex(hex); onClose(); }}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    'h-[18px] w-[18px] rounded-[4px] border transition-transform hover:scale-110 cursor-pointer',
                    norm === hex ? 'border-accent ring-1 ring-accent/60' : 'border-line',
                  )}
                />
              ))}
              <button
                type="button"
                title="Open custom color spectrum"
                onClick={() => setTab('custom')}
                className="flex h-[18px] w-[18px] items-center justify-center rounded-[4px] border border-dashed border-line-focus bg-elevated text-ink-muted hover:text-ink cursor-pointer"
              >
                <Plus className="h-2.5 w-2.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <ColorPickerSpectrum
          hsv={hsv}
          previewHex={norm}
          onHsvChange={(next) => {
            setHsv(next);
            emitHex(hsvToHex(next.h, next.s, next.v));
          }}
          onCommit={(hex) => setRecent(pushRecentColor(hex))}
        />
      )}

      <div className="mt-2.5 flex items-center gap-2 border-t border-line pt-2">
        <span className="h-[24px] w-[24px] shrink-0 rounded-[5px] border border-line" style={{ backgroundColor: norm }} />
        <input
          type="text"
          value={hexDraft.toUpperCase()}
          spellCheck={false}
          aria-label="Hex color code"
          onChange={(e) => {
            const v = e.target.value;
            setHexDraft(v);
            if (isValidHexDraft(v)) {
              const next = normalizeHexColor(v);
              setHsv(hexToHsv(next));
              onChange(next);
            }
          }}
          onBlur={() => {
            if (isValidHexDraft(hexDraft)) emitHex(hexDraft, true);
            else setHexDraft(norm);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isValidHexDraft(hexDraft)) {
              emitHex(hexDraft, true);
              onClose();
            }
          }}
          className="h-[24px] min-w-0 flex-1 rounded-[5px] border border-line bg-surface-deep px-2 font-num text-[11px] uppercase text-ink outline-none focus:border-line-focus"
        />
      </div>
    </div>,
    document.body,
  );
}

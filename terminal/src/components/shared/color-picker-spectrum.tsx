import { useRef } from 'react';
import { hsvToHex } from '@/lib/color-picker-utils';
import type { HsvColor } from '@/lib/color-picker-utils';

interface ColorPickerSpectrumProps {
  hsv: HsvColor;
  previewHex: string;
  onHsvChange: (next: HsvColor) => void;
  onCommit: (hex: string) => void;
}

export function ColorPickerSpectrum({
  hsv,
  previewHex,
  onHsvChange,
  onCommit,
}: ColorPickerSpectrumProps) {
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const hsvRef = useRef(hsv);
  hsvRef.current = hsv;

  const applySvFromClient = (clientX: number, clientY: number) => {
    const box = svRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;
    const s = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - box.top) / box.height));
    onHsvChange({ h: hsvRef.current.h, s, v });
  };

  const applyHueFromClient = (clientX: number) => {
    const bar = hueRef.current?.getBoundingClientRect();
    if (!bar || bar.width <= 0) return;
    const h = Math.max(0, Math.min(359, Math.round(((clientX - bar.left) / bar.width) * 359)));
    onHsvChange({ h, s: hsvRef.current.s, v: hsvRef.current.v });
  };

  const commitCurrent = () => {
    onCommit(hsvToHex(hsvRef.current.h, hsvRef.current.s, hsvRef.current.v));
  };

  const pureHueHex = hsvToHex(hsv.h, 1, 1);

  return (
    <div className="space-y-2.5">
      <div
        ref={svRef}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); applySvFromClient(e.clientX, e.clientY); }}
        onPointerMove={(e) => { if (e.buttons === 1) applySvFromClient(e.clientX, e.clientY); }}
        onPointerUp={commitCurrent}
        style={{ backgroundColor: pureHueHex }}
        className="relative h-[132px] w-full overflow-hidden rounded-[6px] border border-line cursor-crosshair touch-none"
      >
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white to-transparent" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black to-transparent" />
        <span
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, backgroundColor: previewHex }}
          className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
        />
      </div>

      <div
        ref={hueRef}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); applyHueFromClient(e.clientX); }}
        onPointerMove={(e) => { if (e.buttons === 1) applyHueFromClient(e.clientX); }}
        onPointerUp={commitCurrent}
        style={{ background: 'linear-gradient(90deg, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)' }}
        className="relative h-3 w-full rounded-full border border-line/60 cursor-ew-resize touch-none"
      >
        <span
          style={{ left: `${(hsv.h / 359) * 100}%`, backgroundColor: pureHueHex }}
          className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
        />
      </div>
    </div>
  );
}

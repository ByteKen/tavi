import { useRef, useState } from 'react';
import { normalizeHexColor } from '@/lib/color-picker-utils';
import { cn } from '@/lib/utils';
import { ColorPickerPopover } from './color-picker-popover';
import type { ReactNode } from 'react';

interface ColorPickerSwatchProps {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm' | 'md';
  initialTab?: 'palette' | 'custom';
  className?: string;
  children?: ReactNode;
}

const SIZE_CLS = {
  xs: 'h-[20px] w-[24px] rounded-[4px] p-[2px]',
  sm: 'h-[24px] w-[28px] rounded-[5px] p-[2px]',
  md: 'h-[28px] w-[28px] rounded-[5px] p-[2.5px]',
} as const;

export function ColorPickerSwatch({
  value,
  onChange,
  label = 'Choose color',
  disabled = false,
  size = 'md',
  initialTab = 'palette',
  className,
  children,
}: ColorPickerSwatchProps) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const norm = normalizeHexColor(value);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        title={`${label} (${norm.toUpperCase()})`}
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen((v) => !v);
        }}
        className={cn(
          children
            ? 'inline-flex shrink-0 items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus'
            : cn(
                'relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-line-focus/80 bg-surface transition-all focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus',
                SIZE_CLS[size],
              ),
          disabled ? 'opacity-35 pointer-events-none' : 'cursor-pointer hover:border-line-focus',
          className,
        )}
      >
        {children ?? (
          <span className="h-full w-full rounded-[3px]" style={{ backgroundColor: norm }} />
        )}
      </button>

      {open && !disabled && (
        <ColorPickerPopover
          anchorEl={btnRef.current}
          value={norm}
          initialTab={initialTab}
          onChange={onChange}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

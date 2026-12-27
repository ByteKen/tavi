import { ColorPickerSwatch } from '@/components/shared/color-picker-swatch';

interface FibColorPopoverProps {
  color: string;
  disabled?: boolean;
  onChange: (hex: string) => void;
  ariaLabel?: string;
}

export function FibColorPopover({ color, disabled, onChange, ariaLabel = 'Pick color' }: FibColorPopoverProps) {
  return (
    <ColorPickerSwatch
      value={color}
      label={ariaLabel}
      disabled={disabled}
      size="sm"
      onChange={onChange}
    />
  );
}

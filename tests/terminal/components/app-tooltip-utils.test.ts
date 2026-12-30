import { describe, expect, it } from 'vitest';
import { computeTooltipPosition } from '@/components/shared/app-tooltip-utils';

describe('computeTooltipPosition', () => {
  const viewport = { width: 1280, height: 800 };
  const tip = { width: 180, height: 28 };

  it('places tooltips centered above the anchor when there is headroom', () => {
    const pos = computeTooltipPosition(
      { left: 600, top: 400, right: 640, bottom: 428, width: 40, height: 28 },
      tip,
      viewport,
    );
    expect(pos.placement).toBe('top');
    expect(pos.x).toBe(530);
    expect(pos.y).toBe(364);
  });

  it('flips below the anchor near the top header/tab bar and clamps horizontally inside viewport edges', () => {
    const topLeft = computeTooltipPosition(
      { left: 4, top: 6, right: 32, bottom: 32, width: 28, height: 26 },
      tip,
      viewport,
    );
    expect(topLeft.placement).toBe('bottom');
    expect(topLeft.x).toBe(8);
    expect(topLeft.y).toBe(40);

    const topRight = computeTooltipPosition(
      { left: 1250, top: 6, right: 1276, bottom: 32, width: 26, height: 26 },
      tip,
      viewport,
    );
    expect(topRight.placement).toBe('bottom');
    expect(topRight.x).toBe(1092);
  });
});

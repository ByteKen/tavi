export interface AxisLabelCandidate {
  id: string;
  price: number;
  priority: number;
  /** Force-visible (e.g. actively dragged SL/TP line) even when close to last price. */
  alwaysVisible?: boolean;
}

/**
 * Prevents right price-axis label overlap by suppressing lower-priority price-line
 * axis tags that fall within `minGapPx` of the live last-price badge or higher-priority lines.
 */
export function resolveAxisLabelVisibility(
  candidates: readonly AxisLabelCandidate[],
  lastPrice: number | null,
  priceToY: (price: number) => number | null,
  minGapPx = 20,
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (candidates.length === 0) return result;

  const occupiedYs: number[] = [];
  if (lastPrice !== null && Number.isFinite(lastPrice) && lastPrice > 0) {
    const lastY = priceToY(lastPrice);
    if (lastY !== null && Number.isFinite(lastY)) occupiedYs.push(lastY);
  }

  const ordered = [...candidates].sort((a, b) => b.priority - a.priority);
  for (const item of ordered) {
    const y = priceToY(item.price);
    if (y === null || !Number.isFinite(y)) {
      result.set(item.id, true);
      continue;
    }
    if (item.alwaysVisible) {
      result.set(item.id, true);
      occupiedYs.push(y);
      continue;
    }
    const collides = occupiedYs.some((oy) => Math.abs(oy - y) < minGapPx);
    if (collides) {
      result.set(item.id, false);
    } else {
      result.set(item.id, true);
      occupiedYs.push(y);
    }
  }
  return result;
}

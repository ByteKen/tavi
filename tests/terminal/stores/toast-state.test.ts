import { beforeEach, describe, expect, it } from 'vitest';
import { toast, useToastStore } from '@/stores/toast-state';

describe('toast-state (in-app spring micro-interaction queue)', () => {
  beforeEach(() => {
    useToastStore.getState().clear();
    useToastStore.getState().setPaused(false);
  });

  it('pushes typed toasts with tone-aware icons and default durations', () => {
    toast.success('Placed SELL LIMIT #2039509165', '@ 3630.49', { icon: 'order' });
    toast.error('Daily drawdown limit reached');
    toast.copy('Copied GOLD price', '3,611.28');

    const items = useToastStore.getState().toasts;
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ title: 'Placed SELL LIMIT #2039509165', detail: '@ 3630.49', tone: 'success', icon: 'order' });
    expect(items[1]).toMatchObject({ title: 'Daily drawdown limit reached', tone: 'error', icon: 'error' });
    expect(items[2]).toMatchObject({ title: 'Copied GOLD price', detail: '3,611.28', icon: 'copy', dedupeKey: 'clipboard' });
    expect(items[1].durationMs).toBeGreaterThan(items[2].durationMs);
  });

  it('updates matching dedupeKey in-place with incremented spring pulse instead of spamming stack', () => {
    const id1 = toast.info('Magnet Mode: ON', undefined, { dedupeKey: 'magnet' });
    const id2 = toast.info('Magnet Mode: OFF', undefined, { dedupeKey: 'magnet' });

    expect(id2).toBe(id1);
    const items = useToastStore.getState().toasts;
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Magnet Mode: OFF');
    expect(items[0].pulse).toBe(1);
  });

  it('caps stack at 4 toasts and preserves error toasts over older info toasts', () => {
    toast.error('MT5 rejected order');
    toast.info('Info 1');
    toast.info('Info 2');
    toast.info('Info 3');
    toast.success('Order filled');

    const items = useToastStore.getState().toasts;
    expect(items).toHaveLength(4);
    expect(items.some((t) => t.title === 'MT5 rejected order')).toBe(true);
    expect(items.some((t) => t.title === 'Info 1')).toBe(false);
    expect(items[items.length - 1].title).toBe('Order filled');
  });

  it('ignores blank titles and dismisses cleanly by id', () => {
    expect(toast.info('   ')).toBe('');
    const id = toast.sim('SIM Closed 2 layers');
    expect(useToastStore.getState().toasts).toHaveLength(1);
    toast.dismiss(id);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});

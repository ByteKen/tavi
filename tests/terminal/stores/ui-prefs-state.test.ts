import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UI_PREFS,
  resolveMotionPhysics,
  resolveZoomSpeedScale,
  useUiPrefsStore,
} from '@/stores/ui-prefs-state';

describe('ui-prefs-state', () => {
  it('resolves distinct chart and motion physics for relaxed, snappy, and reduced presets', () => {
    const relaxed = resolveMotionPhysics('relaxed', false);
    const snappy = resolveMotionPhysics('snappy', false);
    const reduced = resolveMotionPhysics('reduced', false);
    const osReduced = resolveMotionPhysics('relaxed', true);

    expect(relaxed.reduced).toBe(false);
    expect(snappy.reduced).toBe(false);
    expect(snappy.inertiaFriction).toBeGreaterThan(relaxed.inertiaFriction);
    expect(snappy.glideDurationMs).toBeLessThan(relaxed.glideDurationMs);
    expect(snappy.autoscaleTauMs).toBeLessThan(relaxed.autoscaleTauMs);

    expect(reduced.reduced).toBe(true);
    expect(reduced.motionConfigMode).toBe('always');
    expect(reduced.autoscaleTauMs).toBe(0);
    expect(osReduced.reduced).toBe(true);
    expect(osReduced.motionConfigMode).toBe('always');
  });

  it('scales zoom sensitivity cleanly across gentle, normal, and fast presets', () => {
    expect(resolveZoomSpeedScale('gentle')).toBeLessThan(resolveZoomSpeedScale('normal'));
    expect(resolveZoomSpeedScale('fast')).toBeGreaterThan(resolveZoomSpeedScale('normal'));
  });

  it('updates and resets preferences via store cleanly', () => {
    useUiPrefsStore.getState().resetPrefs();
    expect(useUiPrefsStore.getState().prefs).toEqual(DEFAULT_UI_PREFS);

    useUiPrefsStore.getState().updatePrefs({
      appTheme: 'light', motionPreset: 'reduced', zoomSpeed: 'fast', alertSounds: false, traderName: '  Alex  ', positionDisplayMode: 'net', showClosedTradesOnChart: true, postTradeQuickTag: false,
    });
    expect(useUiPrefsStore.getState().prefs).toEqual({
      appTheme: 'light',
      motionPreset: 'reduced',
      zoomSpeed: 'fast',
      alertSounds: false,
      traderName: 'Alex',
      positionDisplayMode: 'net',
      showClosedTradesOnChart: true,
      postTradeQuickTag: false,
    });

    useUiPrefsStore.getState().resetPrefs();
    expect(useUiPrefsStore.getState().prefs).toEqual(DEFAULT_UI_PREFS);
  });
});

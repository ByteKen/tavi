import { describe, expect, it } from 'vitest';
import {
  diffSettingsSnapshot,
  formatChangedSections,
} from '@/components/features/settings/settings-snapshot-utils';
import { DEFAULT_PROP_SHIELD_CONFIG } from '@/lib/risk/prop-shield.types';
import { DEFAULT_CHART_APPEARANCE } from '@/stores/chart-appearance-state';
import { DEFAULT_UI_PREFS } from '@/stores/ui-prefs-state';
import type { SettingsSnapshot } from '@/components/features/settings/settings-snapshot-utils';

function makeSnapshot(overrides: Partial<SettingsSnapshot> = {}): SettingsSnapshot {
  return {
    appearance: { ...DEFAULT_CHART_APPEARANCE },
    chartPanMode: 'fixed',
    uiPrefs: { ...DEFAULT_UI_PREFS },
    uiScale: 1.0,
    autoBootMt5: false,
    closeToTray: true,
    autostart: false,
    chatConfig: {
      provider: 'openai',
      model: 'gpt-5',
      customBaseUrl: '',
      customInstructions: '',
    },
    mcpTriggers: {
      onBarClose: true,
      onLevelTouch: true,
      onFill: true,
      onSpreadSpike: false,
      onBos: true,
    },
    propShield: {
      ...DEFAULT_PROP_SHIELD_CONFIG,
      challenge: { ...DEFAULT_PROP_SHIELD_CONFIG.challenge },
    },
    ...overrides,
  };
}

describe('settings-snapshot-utils', () => {
  it('returns no changed sections when baseline and current match', () => {
    const base = makeSnapshot();
    expect(diffSettingsSnapshot(base, makeSnapshot())).toEqual([]);
  });

  it('detects changes per section and clears once reverted', () => {
    const base = makeSnapshot();
    const edited = makeSnapshot({
      appearance: { ...DEFAULT_CHART_APPEARANCE, gridMode: 'none' },
      uiScale: 1.15,
      chatConfig: {
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        customBaseUrl: '',
        customInstructions: '- Min 1:2 RR',
      },
    });
    expect(diffSettingsSnapshot(base, edited)).toEqual(['Appearance', 'Workspace', 'AI & Agent']);

    const reverted = makeSnapshot({
      appearance: { ...DEFAULT_CHART_APPEARANCE, gridMode: DEFAULT_CHART_APPEARANCE.gridMode },
    });
    expect(diffSettingsSnapshot(base, reverted)).toEqual([]);

    const motionEdited = makeSnapshot({ uiPrefs: { ...DEFAULT_UI_PREFS, motionPreset: 'reduced' } });
    expect(diffSettingsSnapshot(base, motionEdited)).toEqual(['Workspace']);

    const themeEdited = makeSnapshot({ uiPrefs: { ...DEFAULT_UI_PREFS, appTheme: 'light' } });
    expect(diffSettingsSnapshot(base, themeEdited)).toEqual(['Appearance']);

    const propEdited = makeSnapshot({
      propShield: {
        ...DEFAULT_PROP_SHIELD_CONFIG,
        newsGuardEnabled: true,
        challenge: { ...DEFAULT_PROP_SHIELD_CONFIG.challenge },
      },
    });
    expect(diffSettingsSnapshot(base, propEdited)).toEqual(['Prop & Risk']);
  });

  it('ignores unresolved async autostart baseline (null) and formats section names cleanly', () => {
    const base = makeSnapshot({ autostart: null });
    expect(diffSettingsSnapshot(base, makeSnapshot({ autostart: true }))).toEqual([]);

    const resolvedBase = makeSnapshot({ autostart: false });
    expect(diffSettingsSnapshot(resolvedBase, makeSnapshot({ autostart: true }))).toEqual(['Workspace']);

    expect(formatChangedSections(['Appearance'])).toBe('Appearance');
    expect(formatChangedSections(['Appearance', 'Workspace'])).toBe('Appearance and Workspace');
    expect(formatChangedSections(['Appearance', 'Workspace', 'AI & Agent'])).toBe(
      'Appearance, Workspace, and AI & Agent',
    );
  });
});

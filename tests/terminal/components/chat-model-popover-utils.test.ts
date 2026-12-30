import { describe, expect, it } from 'vitest';
import {
  buildActiveProviderModelGroup,
  computeModelPopoverLayout,
  isLoopbackBaseUrl,
  resolveProviderStatusBadge,
} from '@/components/features/agent/chat-model-popover-utils';
import { FALLBACK_PROVIDER_PRESETS } from '@/lib/chat/chat.types';

describe('computeModelPopoverLayout', () => {
  it('opens downward within remaining viewport height when enough room exists below', () => {
    const res = computeModelPopoverLayout(
      { left: 960, right: 1320, top: 280, bottom: 380, width: 360 },
      1440,
      900,
      'down',
    );
    expect(res.dir).toBe('down');
    expect(res.left).toBe(960);
    expect(res.width).toBe(360);
    expect(res.top).toBe(388);
    expect(res.maxHeight).toBe(410);
  });

  it('caps height cleanly without clipping off the bottom when centered on a shorter window', () => {
    const res = computeModelPopoverLayout(
      { left: 960, right: 1300, top: 340, bottom: 440, width: 340 },
      1366,
      720,
      'down',
    );
    expect(res.dir).toBe('up');
    expect(res.bottom).toBe(720 - 340 + 8);
    expect(res.maxHeight).toBeLessThanOrEqual(340 - 20);
  });

  it('keeps popover horizontally clamped inside viewport bounds', () => {
    const res = computeModelPopoverLayout(
      { left: 1180, right: 1430, top: 580, bottom: 680, width: 340 },
      1440,
      768,
      'up',
    );
    expect(res.dir).toBe('up');
    expect(res.left + res.width).toBeLessThanOrEqual(1440 - 12);
  });
});

describe('isLoopbackBaseUrl & resolveProviderStatusBadge', () => {
  it('detects loopback URLs accurately and rejects remote HTTPS endpoints', () => {
    expect(isLoopbackBaseUrl('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLoopbackBaseUrl('http://localhost:1234/v1')).toBe(true);
    expect(isLoopbackBaseUrl('http://[::1]:8000/v1')).toBe(true);
    expect(isLoopbackBaseUrl('https://www.freeai.com/api/v1')).toBe(false);
    expect(isLoopbackBaseUrl('')).toBe(false);
  });

  it('labels remote custom endpoints as Key ready or Custom instead of Local', () => {
    const custom = FALLBACK_PROVIDER_PRESETS.find((p) => p.id === 'custom')!;
    const ollama = FALLBACK_PROVIDER_PRESETS.find((p) => p.id === 'ollama')!;
    const openai = FALLBACK_PROVIDER_PRESETS.find((p) => p.id === 'openai')!;

    expect(resolveProviderStatusBadge(custom, true, 'https://www.freeai.com/api/v1')).toEqual({
      label: 'Key ready',
      ready: true,
    });
    expect(resolveProviderStatusBadge(custom, false, 'https://www.freeai.com/api/v1')).toEqual({
      label: 'Custom',
      ready: true,
    });
    expect(resolveProviderStatusBadge(custom, false, 'http://127.0.0.1:1234/v1')).toEqual({
      label: 'Local',
      ready: true,
    });
    expect(resolveProviderStatusBadge(ollama, false, '')).toEqual({
      label: 'Local',
      ready: true,
    });
    expect(resolveProviderStatusBadge(openai, false, '')).toEqual({
      label: 'No key',
      ready: false,
    });
    expect(resolveProviderStatusBadge(openai, true, '')).toEqual({
      label: 'Key ready',
      ready: true,
    });
  });
});

describe('buildActiveProviderModelGroup', () => {
  it('lists only the selected Settings provider and hides fallback placeholder on custom when configured', () => {
    const group = buildActiveProviderModelGroup({
      config: {
        provider: 'custom',
        model: 'auto/coding:free',
        customBaseUrl: 'https://www.freeai.com/api/v1',
      },
      presets: FALLBACK_PROVIDER_PRESETS,
      savedCustomModels: { custom: ['auto/coding:free'], ollama: ['qwen3-coder'] },
      hasSavedKey: true,
    });

    expect(group.preset.id).toBe('custom');
    expect(group.statusLabel).toBe('Key ready');
    expect(group.ready).toBe(true);
    expect(group.models).toEqual(['auto/coding:free']);
    expect(group.totalModels).toBe(1);
    expect(group.customSet.has('auto/coding:free')).toBe(true);
  });

  it('keeps custom fallback preset when no user custom model has been configured yet', () => {
    const group = buildActiveProviderModelGroup({
      config: {
        provider: 'custom',
        model: 'gpt-6-luna',
        customBaseUrl: '',
      },
      presets: FALLBACK_PROVIDER_PRESETS,
      savedCustomModels: {},
      hasSavedKey: false,
    });

    expect(group.models).toEqual(['gpt-6-luna']);
    expect(group.statusLabel).toBe('Custom');
  });

  it('filters models within the active provider by search query without leaking other providers', () => {
    const group = buildActiveProviderModelGroup({
      config: {
        provider: 'openai',
        model: 'gpt-6.2-sol',
        customBaseUrl: '',
      },
      presets: FALLBACK_PROVIDER_PRESETS,
      savedCustomModels: { custom: ['auto/coding:free'] },
      hasSavedKey: true,
      query: 'astra',
    });

    expect(group.preset.id).toBe('openai');
    expect(group.totalModels).toBe(5);
    expect(group.models).toEqual(['gpt-6.3-astra']);
  });
});

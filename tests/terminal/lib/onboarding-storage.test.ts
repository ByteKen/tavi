import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acceptLegalConsent, resetLegalConsent } from '@/lib/persistence/legal-consent-storage';
import {
  completeOnboarding,
  hasCompletedOnboarding,
  loadOnboardingRecord,
  resetOnboarding,
} from '@/lib/persistence/onboarding-storage';
import { sanitizeTraderName } from '@/stores/ui-prefs-state';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

describe('onboarding-storage & trader profile helpers', () => {
  const origWindow = globalThis.window;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: makeMemoryStorage() },
    });
    resetLegalConsent();
    resetOnboarding();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
  });

  it('starts incomplete on a fresh install', () => {
    expect(hasCompletedOnboarding()).toBe(false);
    expect(loadOnboardingRecord()).toBeNull();
  });

  it('treats existing legal-consent users as already onboarded on upgrade', () => {
    acceptLegalConsent();
    expect(hasCompletedOnboarding()).toBe(true);
  });

  it('persists and resets onboarding completion with selected source', () => {
    completeOnboarding('binance');
    expect(hasCompletedOnboarding()).toBe(true);
    const rec = loadOnboardingRecord();
    expect(rec?.completed).toBe(true);
    expect(rec?.initialSource).toBe('binance');

    resetOnboarding();
    expect(loadOnboardingRecord()).toBeNull();
  });

  it('sanitizes local trader nickname safely', () => {
    expect(sanitizeTraderName('  Alex\n\t ')).toBe('Alex');
    expect(sanitizeTraderName('A'.repeat(50)).length).toBe(32);
    expect(sanitizeTraderName('   ')).toBe('');
  });
});

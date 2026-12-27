import { hasAcceptedLegalConsent } from '@/lib/persistence/legal-consent-storage';
import type { DataSourceKind } from '@/lib/bridge/data-source-client';

const ONBOARDING_STORAGE_KEY = 'tavi.onboarding.v1';

export type OnboardingInitialSource = DataSourceKind | 'offline';

export interface StoredOnboarding {
  completed: boolean;
  completedAt: number;
  initialSource: OnboardingInitialSource;
}

/**
 * Returns true if the user finished first-run onboarding, or already accepted
 * legal consent in an earlier Tavi release (preventing upgrade disruption).
 */
export function hasCompletedOnboarding(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredOnboarding>;
      if (parsed.completed === true) return true;
    }
  } catch {
    // Fall through to legacy consent migration check
  }
  return hasAcceptedLegalConsent();
}

export function completeOnboarding(initialSource: OnboardingInitialSource): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: StoredOnboarding = {
      completed: true,
      completedAt: Date.now(),
      initialSource,
    };
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOnboardingRecord(): StoredOnboarding | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOnboarding>;
    if (parsed.completed !== true || typeof parsed.completedAt !== 'number') return null;
    return {
      completed: true,
      completedAt: parsed.completedAt,
      initialSource: parsed.initialSource ?? 'mt5',
    };
  } catch {
    return null;
  }
}

export function resetOnboarding(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

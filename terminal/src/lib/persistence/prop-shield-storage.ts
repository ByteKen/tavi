import { DEFAULT_PROP_SHIELD_CONFIG } from '@/lib/risk/prop-shield.types';
import type { PropChallengeConfig, PropShieldConfig } from '@/lib/risk/prop-shield.types';

const STORAGE_KEY = 'tavi.prop-shield.v1';

export interface PersistedPropShield {
  config: PropShieldConfig;
  overrideUtcDay: string | null;
  cooldownOverriddenUntilMs: number;
  overriddenNewsKeys: string[];
}

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

export function createDefaultPersistedPropShield(): PersistedPropShield {
  const def = DEFAULT_PROP_SHIELD_CONFIG;
  return {
    config: { ...def, challenge: { ...def.challenge } },
    overrideUtcDay: null,
    cooldownOverriddenUntilMs: 0,
    overriddenNewsKeys: [],
  };
}

export function loadPersistedPropShield(): PersistedPropShield {
  const fallback = createDefaultPersistedPropShield();
  const def = DEFAULT_PROP_SHIELD_CONFIG;
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<PersistedPropShield>;
    const c = (p.config ?? {}) as Partial<PropShieldConfig>;
    const ch = (c.challenge ?? {}) as Partial<PropChallengeConfig>;
    const acctSize = clampNum(ch.accountSize, def.challenge.accountSize, 100, 100_000_000);
    return {
      config: {
        newsGuardEnabled: c.newsGuardEnabled === true,
        newsWindowMin: clampNum(c.newsWindowMin, def.newsWindowMin, 1, 60),
        newsBlockMode: c.newsBlockMode === 'block' ? 'block' : 'warn',
        maxTradesEnabled: c.maxTradesEnabled === true,
        maxTradesPerDay: Math.round(clampNum(c.maxTradesPerDay, def.maxTradesPerDay, 1, 200)),
        lossStreakEnabled: c.lossStreakEnabled === true,
        lossStreakLimit: Math.round(clampNum(c.lossStreakLimit, def.lossStreakLimit, 1, 20)),
        cooldownMin: Math.round(clampNum(c.cooldownMin, def.cooldownMin, 1, 240)),
        challenge: {
          enabled: ch.enabled === true,
          firmName: typeof ch.firmName === 'string' ? ch.firmName.trim().slice(0, 40) : '',
          accountSize: acctSize,
          dailyDdPct: clampNum(ch.dailyDdPct, def.challenge.dailyDdPct, 0.5, 50),
          maxDdPct: clampNum(ch.maxDdPct, def.challenge.maxDdPct, 1, 80),
          maxDdType: ch.maxDdType === 'trailing' ? 'trailing' : 'static',
          profitTargetPct: clampNum(ch.profitTargetPct, def.challenge.profitTargetPct, 1, 100),
          highWaterMark: clampNum(ch.highWaterMark, acctSize, acctSize, 100_000_000),
        },
      },
      overrideUtcDay: typeof p.overrideUtcDay === 'string' ? p.overrideUtcDay : null,
      cooldownOverriddenUntilMs: clampNum(p.cooldownOverriddenUntilMs, 0, 0, Number.MAX_SAFE_INTEGER),
      overriddenNewsKeys: Array.isArray(p.overriddenNewsKeys)
        ? p.overriddenNewsKeys.filter((k): k is string => typeof k === 'string').slice(-32)
        : [],
    };
  } catch {
    return fallback;
  }
}

export function savePersistedPropShield(state: PersistedPropShield): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

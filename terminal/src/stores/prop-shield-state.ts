import { create } from 'zustand';
import {
  createDefaultPersistedPropShield,
  loadPersistedPropShield,
  savePersistedPropShield,
} from '@/lib/persistence/prop-shield-storage';
import {
  evaluateNewsBlackout,
  evaluateTiltGuard,
} from '@/lib/risk/prop-shield-utils';
import { utcDayKey } from './dd-lockout-state';
import { useEconomicCalendarStore } from './economic-calendar-state';
import { toast } from './toast-state';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { PersistedPropShield } from '@/lib/persistence/prop-shield-storage';
import type {
  PropChallengeConfig,
  PropDrawdownType,
  PropShieldConfig,
} from '@/lib/risk/prop-shield.types';

export interface ActivateFirmInput {
  firmName: string;
  accountSize?: number;
  dailyDdPct?: number;
  maxDdPct?: number;
  maxDdType?: PropDrawdownType;
  profitTargetPct?: number;
}

interface PropShieldStore extends PersistedPropShield {
  updateConfig: (patch: Partial<Omit<PropShieldConfig, 'challenge'>>) => void;
  updateChallenge: (patch: Partial<PropChallengeConfig>) => void;
  replaceConfig: (config: PropShieldConfig) => void;
  activateFirmChallenge: (params: ActivateFirmInput) => void;
  syncHighWaterMark: (liveEquity: number) => void;
  overrideNewsEvent: (eventKey: string) => void;
  relockNewsEvent: (eventKey: string) => void;
  overrideTiltForToday: (day?: string) => void;
  overrideCooldown: (cooldownEndMs: number) => void;
  relockTilt: () => void;
  resetAll: () => void;
}

export const usePropShieldStore = create<PropShieldStore>((set, get) => {
  const persist = (next: PersistedPropShield) => {
    set(next);
    savePersistedPropShield(next);
  };

  return {
    ...loadPersistedPropShield(),

    updateConfig: (patch) => {
      const s = get();
      persist({
        config: { ...s.config, ...patch },
        overrideUtcDay: s.overrideUtcDay,
        cooldownOverriddenUntilMs: s.cooldownOverriddenUntilMs,
        overriddenNewsKeys: s.overriddenNewsKeys,
      });
    },

    updateChallenge: (patch) => {
      const s = get();
      const nextAccountSize = patch.accountSize ?? s.config.challenge.accountSize;
      const nextHwm = patch.accountSize !== undefined
        ? Math.max(nextAccountSize, patch.highWaterMark ?? nextAccountSize)
        : Math.max(nextAccountSize, patch.highWaterMark ?? s.config.challenge.highWaterMark);
      persist({
        config: {
          ...s.config,
          challenge: { ...s.config.challenge, ...patch, accountSize: nextAccountSize, highWaterMark: nextHwm },
        },
        overrideUtcDay: s.overrideUtcDay,
        cooldownOverriddenUntilMs: s.cooldownOverriddenUntilMs,
        overriddenNewsKeys: s.overriddenNewsKeys,
      });
    },

    replaceConfig: (config) => {
      const s = get();
      persist({
        config: { ...config, challenge: { ...config.challenge } },
        overrideUtcDay: s.overrideUtcDay,
        cooldownOverriddenUntilMs: s.cooldownOverriddenUntilMs,
        overriddenNewsKeys: s.overriddenNewsKeys,
      });
    },

    activateFirmChallenge: (params) => {
      const cleanName = params.firmName.trim().slice(0, 40);
      if (!cleanName) return;
      const cur = get().config.challenge;
      const size = params.accountSize && params.accountSize >= 100 ? Math.round(params.accountSize) : cur.accountSize;
      get().updateChallenge({
        enabled: true,
        firmName: cleanName,
        accountSize: size,
        dailyDdPct: params.dailyDdPct ?? cur.dailyDdPct,
        maxDdPct: params.maxDdPct ?? cur.maxDdPct,
        maxDdType: params.maxDdType ?? cur.maxDdType,
        profitTargetPct: params.profitTargetPct ?? cur.profitTargetPct,
        highWaterMark: size,
      });
    },

    syncHighWaterMark: (liveEquity) => {
      const s = get();
      if (!s.config.challenge.enabled || !Number.isFinite(liveEquity)) return;
      if (liveEquity <= s.config.challenge.highWaterMark + 0.01) return;
      persist({
        config: { ...s.config, challenge: { ...s.config.challenge, highWaterMark: Number(liveEquity.toFixed(2)) } },
        overrideUtcDay: s.overrideUtcDay,
        cooldownOverriddenUntilMs: s.cooldownOverriddenUntilMs,
        overriddenNewsKeys: s.overriddenNewsKeys,
      });
    },

    overrideNewsEvent: (eventKey) => {
      const s = get();
      if (s.overriddenNewsKeys.includes(eventKey)) return;
      persist({
        config: s.config,
        overrideUtcDay: s.overrideUtcDay,
        cooldownOverriddenUntilMs: s.cooldownOverriddenUntilMs,
        overriddenNewsKeys: [...s.overriddenNewsKeys, eventKey].slice(-32),
      });
    },

    relockNewsEvent: (eventKey) => {
      const s = get();
      persist({
        config: s.config,
        overrideUtcDay: s.overrideUtcDay,
        cooldownOverriddenUntilMs: s.cooldownOverriddenUntilMs,
        overriddenNewsKeys: s.overriddenNewsKeys.filter((k) => k !== eventKey),
      });
    },

    overrideTiltForToday: (day) => {
      const s = get();
      persist({
        config: s.config,
        overrideUtcDay: day ?? utcDayKey(),
        cooldownOverriddenUntilMs: s.cooldownOverriddenUntilMs,
        overriddenNewsKeys: s.overriddenNewsKeys,
      });
    },

    overrideCooldown: (cooldownEndMs) => {
      const s = get();
      persist({
        config: s.config,
        overrideUtcDay: s.overrideUtcDay,
        cooldownOverriddenUntilMs: Math.max(s.cooldownOverriddenUntilMs, cooldownEndMs),
        overriddenNewsKeys: s.overriddenNewsKeys,
      });
    },

    relockTilt: () => {
      const s = get();
      persist({
        config: s.config,
        overrideUtcDay: null,
        cooldownOverriddenUntilMs: 0,
        overriddenNewsKeys: s.overriddenNewsKeys,
      });
    },

    resetAll: () => persist(createDefaultPersistedPropShield()),
  };
});

export interface PropShieldOrderCheck {
  blockedReason: string | null;
  warning: string | null;
  warningKey?: string;
}

/** Synchronous guard check called during order submission (live MT5 & optional paper tilt guard). */
export function checkPropShieldOrderGuard(params: {
  symbol: string;
  history: readonly TradeHistoryRecord[];
  isPaper: boolean;
  nowMs?: number;
}): PropShieldOrderCheck {
  const nowMs = params.nowMs ?? Date.now();
  const st = usePropShieldStore.getState();

  const tilt = evaluateTiltGuard({
    history: params.history,
    nowMs,
    utcDay: utcDayKey(nowMs),
    config: st.config,
    overrideUtcDay: st.overrideUtcDay,
    cooldownOverriddenUntilMs: st.cooldownOverriddenUntilMs,
  });
  if (tilt.blocked && tilt.reason) {
    return { blockedReason: tilt.reason, warning: null };
  }

  if (params.isPaper) return { blockedReason: null, warning: null };

  const econ = useEconomicCalendarStore.getState();
  const events = [...econ.weeks.this.events, ...econ.weeks.next.events];
  const news = evaluateNewsBlackout({
    events,
    symbol: params.symbol,
    nowMs,
    config: st.config,
    overriddenEventKeys: st.overriddenNewsKeys,
  });
  if (news.blocked && news.reason) {
    return { blockedReason: news.reason, warning: null };
  }
  if (news.state === 'warn' && news.reason) {
    toast.warning('High-impact news window', news.reason, { dedupeKey: news.eventKey ?? 'news-warn' });
    return { blockedReason: null, warning: news.reason, warningKey: news.eventKey ?? 'news-warn' };
  }
  return { blockedReason: null, warning: null };
}

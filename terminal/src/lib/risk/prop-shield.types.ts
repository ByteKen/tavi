import type { EconomicCalendarEvent } from '@/lib/bridge/mt5-mappers';

export type NewsBlockMode = 'warn' | 'block';
export type PropDrawdownType = 'static' | 'trailing';

export interface PropChallengeConfig {
  enabled: boolean;
  firmName: string;
  accountSize: number;
  dailyDdPct: number;
  maxDdPct: number;
  maxDdType: PropDrawdownType;
  profitTargetPct: number;
  highWaterMark: number;
}

export interface PropShieldConfig {
  newsGuardEnabled: boolean;
  newsWindowMin: number;
  newsBlockMode: NewsBlockMode;
  maxTradesEnabled: boolean;
  maxTradesPerDay: number;
  lossStreakEnabled: boolean;
  lossStreakLimit: number;
  cooldownMin: number;
  challenge: PropChallengeConfig;
}

export const PROP_ACCOUNT_SIZES = [10_000, 25_000, 50_000, 100_000, 200_000] as const;
export const NEWS_WINDOW_OPTIONS = [2, 5, 10] as const;

/** All Prop Shield guards default OFF; firmName starts blank so enabling prompts the trader for their own firm/account name. */
export const DEFAULT_PROP_SHIELD_CONFIG: PropShieldConfig = {
  newsGuardEnabled: false,
  newsWindowMin: 5,
  newsBlockMode: 'warn',
  maxTradesEnabled: false,
  maxTradesPerDay: 5,
  lossStreakEnabled: false,
  lossStreakLimit: 2,
  cooldownMin: 15,
  challenge: {
    enabled: false,
    firmName: '',
    accountSize: 100_000,
    dailyDdPct: 5,
    maxDdPct: 10,
    maxDdType: 'static',
    profitTargetPct: 10,
    highWaterMark: 100_000,
  },
};

export interface NewsBlackoutEval {
  state: 'clear' | 'warn' | 'blocked' | 'overridden';
  blocked: boolean;
  event: EconomicCalendarEvent | null;
  eventKey: string | null;
  deltaSec: number | null;
  reason: string | null;
}

export interface TiltGuardEval {
  blocked: boolean;
  overridden: boolean;
  kind: 'max-trades' | 'cooldown' | null;
  tradesToday: number;
  lossStreak: number;
  cooldownRemainingSec: number;
  cooldownEndMs: number | null;
  reason: string | null;
}

export interface PropChallengeProgress {
  liveEquity: number;
  highWaterMark: number;
  dailyDdUsedPct: number;
  dailyDdRemainingUsd: number;
  dailyDdRatio: number;
  maxDdUsedPct: number;
  maxDdRemainingUsd: number;
  maxDdRatio: number;
  profitUsd: number;
  profitPct: number;
  profitTargetUsd: number;
  targetRatio: number;
}

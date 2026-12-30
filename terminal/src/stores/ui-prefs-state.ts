import { create } from 'zustand';
import { applyAppThemeDom, isValidAppThemeId } from '@/constants/app-themes';
import { isValidPositionDisplayMode } from '@/lib/drawings/position-cluster-utils';
import type { AppThemeId } from '@/constants/app-themes';
import type { PositionDisplayMode } from '@/lib/drawings/position-cluster-utils';

export type MotionPreset = 'relaxed' | 'snappy' | 'reduced';
export type ZoomSpeed = 'gentle' | 'normal' | 'fast';

export interface UiPrefsConfig {
  appTheme: AppThemeId;
  motionPreset: MotionPreset;
  zoomSpeed: ZoomSpeed;
  alertSounds: boolean;
  traderName: string;
  positionDisplayMode: PositionDisplayMode;
  showClosedTradesOnChart: boolean;
  postTradeQuickTag: boolean;
}

export function sanitizeTraderName(raw: string): string {
  return raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 32);
}

export interface MotionPhysicsProfile {
  reduced: boolean;
  inertiaFriction: number;
  zoomTauScale: number;
  autoscaleTauMs: number;
  glideDurationMs: number;
  motionConfigMode: 'always' | 'user';
}

const STORAGE_KEY = 'tavi.ui.prefs.v1';
const VALID_MOTION: ReadonlySet<string> = new Set(['relaxed', 'snappy', 'reduced']);
const VALID_ZOOM: ReadonlySet<string> = new Set(['gentle', 'normal', 'fast']);

export const DEFAULT_UI_PREFS: UiPrefsConfig = {
  appTheme: 'soft-dark',
  motionPreset: 'snappy',
  zoomSpeed: 'normal',
  alertSounds: true,
  traderName: '',
  positionDisplayMode: 'auto',
  showClosedTradesOnChart: false,
  postTradeQuickTag: true,
};

export function resolveMotionPhysics(
  preset: MotionPreset,
  osReducedMotion = false,
): MotionPhysicsProfile {
  if (preset === 'reduced' || osReducedMotion) {
    return {
      reduced: true,
      inertiaFriction: 99,
      zoomTauScale: 0,
      autoscaleTauMs: 0,
      glideDurationMs: 0,
      motionConfigMode: 'always',
    };
  }
  if (preset === 'relaxed') {
    return {
      reduced: false,
      inertiaFriction: 2.4,
      zoomTauScale: 1.45,
      autoscaleTauMs: 160,
      glideDurationMs: 340,
      motionConfigMode: 'user',
    };
  }
  return {
    reduced: false,
    inertiaFriction: 8.5,
    zoomTauScale: 0.36,
    autoscaleTauMs: 38,
    glideDurationMs: 110,
    motionConfigMode: 'user',
  };
}

export function resolveZoomSpeedScale(speed: ZoomSpeed): number {
  if (speed === 'gentle') return 0.55;
  if (speed === 'fast') return 1.75;
  return 1.0;
}

export function applyMotionPresetDom(preset: MotionPreset): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.motion = preset;
}

export function loadUiPrefs(): UiPrefsConfig {
  if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_UI_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFS };
    const parsed = JSON.parse(raw) as Partial<UiPrefsConfig>;
    return {
      appTheme: isValidAppThemeId(parsed.appTheme) ? parsed.appTheme : DEFAULT_UI_PREFS.appTheme,
      motionPreset: typeof parsed.motionPreset === 'string' && VALID_MOTION.has(parsed.motionPreset)
        ? parsed.motionPreset as MotionPreset
        : DEFAULT_UI_PREFS.motionPreset,
      zoomSpeed: typeof parsed.zoomSpeed === 'string' && VALID_ZOOM.has(parsed.zoomSpeed)
        ? parsed.zoomSpeed as ZoomSpeed
        : DEFAULT_UI_PREFS.zoomSpeed,
      alertSounds: typeof parsed.alertSounds === 'boolean'
        ? parsed.alertSounds
        : DEFAULT_UI_PREFS.alertSounds,
      traderName: typeof parsed.traderName === 'string'
        ? sanitizeTraderName(parsed.traderName)
        : DEFAULT_UI_PREFS.traderName,
      positionDisplayMode: isValidPositionDisplayMode(parsed.positionDisplayMode)
        ? parsed.positionDisplayMode
        : DEFAULT_UI_PREFS.positionDisplayMode,
      showClosedTradesOnChart: typeof parsed.showClosedTradesOnChart === 'boolean'
        ? parsed.showClosedTradesOnChart
        : DEFAULT_UI_PREFS.showClosedTradesOnChart,
      postTradeQuickTag: typeof parsed.postTradeQuickTag === 'boolean'
        ? parsed.postTradeQuickTag
        : DEFAULT_UI_PREFS.postTradeQuickTag,
    };
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

function saveUiPrefs(cfg: UiPrefsConfig): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

interface UiPrefsStore {
  prefs: UiPrefsConfig;
  updatePrefs: (patch: Partial<UiPrefsConfig>) => void;
  resetPrefs: () => void;
}

const initialPrefs = loadUiPrefs();
applyAppThemeDom(initialPrefs.appTheme);
applyMotionPresetDom(initialPrefs.motionPreset);

export const useUiPrefsStore = create<UiPrefsStore>((set) => ({
  prefs: initialPrefs,
  updatePrefs: (patch) =>
    set((s) => {
      const sanitizedPatch = patch.traderName !== undefined
        ? { ...patch, traderName: sanitizeTraderName(patch.traderName) }
        : patch;
      const next = { ...s.prefs, ...sanitizedPatch };
      saveUiPrefs(next);
      applyAppThemeDom(next.appTheme);
      applyMotionPresetDom(next.motionPreset);
      return { prefs: next };
    }),
  resetPrefs: () => {
    const next = { ...DEFAULT_UI_PREFS };
    saveUiPrefs(next);
    applyAppThemeDom(next.appTheme);
    applyMotionPresetDom(next.motionPreset);
    set({ prefs: next });
  },
}));

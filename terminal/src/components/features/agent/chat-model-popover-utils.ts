import { formatAiModelDisplayName, sortModelsByBrandOrder } from '@/lib/chat/ai-model-meta';
import type { SavedCustomModelsMap } from '@/lib/chat/chat-storage-utils';
import type { AiChatConfig, ProviderPreset } from '@/lib/chat/chat.types';

export interface PopoverRectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
}

export interface ModelPopoverLayout {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  dir: 'up' | 'down';
}

export interface ProviderStatusBadge {
  label: string;
  ready: boolean;
}

export interface ActiveProviderModelGroupInput {
  config: Pick<AiChatConfig, 'provider' | 'model' | 'customBaseUrl'>;
  presets: readonly ProviderPreset[];
  savedCustomModels: SavedCustomModelsMap;
  hasSavedKey: boolean;
  query?: string;
}

export interface ActiveProviderModelGroup {
  preset: ProviderPreset;
  ready: boolean;
  statusLabel: string;
  customSet: Set<string>;
  totalModels: number;
  models: string[];
}

export const MODEL_SEARCH_MIN_ITEMS = 5;

const GAP = 8;
const VIEWPORT_PAD = 12;
const IDEAL_HEIGHT = 410;
const MIN_COMFORTABLE = 310;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0']);

/** Returns true when `rawUrl` points to a local loopback host (localhost / 127.0.0.1 / ::1). */
export function isLoopbackBaseUrl(rawUrl?: string): boolean {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return false;
  try {
    const host = new URL(trimmed).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost');
  } catch {
    return /^(?:localhost|127\.0\.0\.1|\[::1\]|::1|0\.0\.0\.0)(?::\d+)?(?:\/|$)/i.test(trimmed);
  }
}

/** Resolves the header readiness badge for a provider without mislabeling remote custom endpoints as Local. */
export function resolveProviderStatusBadge(
  preset: Pick<ProviderPreset, 'id' | 'requiresKey' | 'defaultBaseUrl'>,
  hasSavedKey: boolean,
  customBaseUrl?: string,
): ProviderStatusBadge {
  if (preset.requiresKey) {
    return hasSavedKey
      ? { label: 'Key ready', ready: true }
      : { label: 'No key', ready: false };
  }
  const effectiveUrl = (customBaseUrl?.trim() || preset.defaultBaseUrl || '').trim();
  if (isLoopbackBaseUrl(effectiveUrl)) {
    return { label: 'Local', ready: true };
  }
  if (hasSavedKey) {
    return { label: 'Key ready', ready: true };
  }
  return { label: preset.id === 'custom' ? 'Custom' : 'Remote', ready: true };
}

/**
 * Builds the model group strictly for the provider currently selected in Settings.
 * On `custom`, hides fallback placeholder presets once the user has configured or saved a custom model.
 */
export function buildActiveProviderModelGroup({
  config,
  presets,
  savedCustomModels,
  hasSavedKey,
  query = '',
}: ActiveProviderModelGroupInput): ActiveProviderModelGroup {
  const preset: ProviderPreset = presets.find((p) => p.id === config.provider) ?? {
    id: config.provider,
    label: config.provider,
    defaultBaseUrl: '',
    defaultModel: config.model,
    models: [],
    requiresKey: config.provider !== 'ollama' && config.provider !== 'custom',
    supportsVision: true,
  };

  const activeModel = config.model.trim();
  const savedList = (savedCustomModels[preset.id] ?? []).map((m) => m.trim()).filter(Boolean);
  const customOnlySaved = savedList.filter((m) => !preset.models.includes(m));
  const customSet = new Set(customOnlySaved);

  const hasUserCustomModel =
    preset.id === 'custom' &&
    (customOnlySaved.length > 0 || (activeModel.length > 0 && !preset.models.includes(activeModel)));

  const baseModels = hasUserCustomModel ? [] : preset.models;
  const uniqueModels = Array.from(
    new Set([...baseModels, ...customOnlySaved, ...(activeModel ? [activeModel] : [])]),
  ).filter(Boolean);

  const allModels = sortModelsByBrandOrder(uniqueModels, preset.id);
  const needle = query.trim().toLowerCase();
  const models = needle.length === 0
    ? allModels
    : allModels.filter(
        (m) =>
          m.toLowerCase().includes(needle) ||
          formatAiModelDisplayName(m, preset.id).toLowerCase().includes(needle),
      );

  const badge = resolveProviderStatusBadge(preset, hasSavedKey, config.customBaseUrl);
  return {
    preset,
    ready: badge.ready,
    statusLabel: badge.label,
    customSet,
    totalModels: allModels.length,
    models,
  };
}

/**
 * Computes fixed viewport bounds for the chat model picker so it stays flush with
 * the composer, never clips off the bottom/top of the window, and flips if needed.
 */
export function computeModelPopoverLayout(
  anchor: PopoverRectLike,
  viewportW: number,
  viewportH: number,
  preferred: 'up' | 'down',
): ModelPopoverLayout {
  const spaceBelow = Math.max(0, viewportH - anchor.bottom - GAP - VIEWPORT_PAD);
  const spaceAbove = Math.max(0, anchor.top - GAP - VIEWPORT_PAD);

  let dir: 'up' | 'down' = preferred;
  if (preferred === 'down' && spaceBelow < MIN_COMFORTABLE && spaceAbove > spaceBelow + 24) {
    dir = 'up';
  } else if (preferred === 'up' && spaceAbove < MIN_COMFORTABLE && spaceBelow > spaceAbove + 24) {
    dir = 'down';
  }

  const avail = dir === 'up' ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(180, Math.min(IDEAL_HEIGHT, Math.floor(avail)));
  const maxW = Math.max(220, viewportW - VIEWPORT_PAD * 2);
  const width = Math.min(maxW, Math.max(256, Math.round(anchor.width)));
  const left = Math.max(VIEWPORT_PAD, Math.min(Math.round(anchor.left), viewportW - width - VIEWPORT_PAD));

  if (dir === 'up') {
    return { left, width, bottom: Math.max(VIEWPORT_PAD, Math.round(viewportH - anchor.top + GAP)), maxHeight, dir };
  }
  return { left, width, top: Math.max(VIEWPORT_PAD, Math.round(anchor.bottom + GAP)), maxHeight, dir };
}

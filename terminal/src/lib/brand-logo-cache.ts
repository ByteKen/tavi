import { isTauriRuntime } from '@/lib/bridge/mt5-client';

const LOGO_CACHE_LS_KEY = 'tavi.brand-logos.v1';
const LOGO_TTL_MS = 14 * 86_400_000;

interface CachedLogoEntry {
  uri: string;
  ts: number;
}

const memCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function readStoredLogo(key: string): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LOGO_CACHE_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, CachedLogoEntry>;
    const hit = parsed?.[key];
    if (hit && typeof hit.uri === 'string' && hit.uri.startsWith('data:image/') && Date.now() - hit.ts < LOGO_TTL_MS) {
      return hit.uri;
    }
  } catch { /* ignore storage errors */ }
  return null;
}

function writeStoredLogo(key: string, uri: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(LOGO_CACHE_LS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, CachedLogoEntry>) : {};
    parsed[key] = { uri, ts: Date.now() };
    window.localStorage.setItem(LOGO_CACHE_LS_KEY, JSON.stringify(parsed));
  } catch { /* ignore quota errors */ }
}

/** Synchronously returns a cached `data:image/...` URI if present in memory or localStorage. */
export function getSyncCachedBrandLogo(rawKey: string): string | null | undefined {
  const key = rawKey.trim().toLowerCase();
  if (!key) return null;
  if (memCache.has(key)) return memCache.get(key);
  const stored = readStoredLogo(key);
  if (stored) {
    memCache.set(key, stored);
    return stored;
  }
  return undefined;
}

/** Fetches a brand logo via the unified Rust disk cache (`get_brand_logo`), deduplicating concurrent requests. */
export function loadBrandLogoOnce(rawKey: string): Promise<string | null> {
  const key = rawKey.trim().toLowerCase();
  if (!key) return Promise.resolve(null);
  const syncHit = getSyncCachedBrandLogo(key);
  if (syncHit !== undefined) return Promise.resolve(syncHit);
  if (!isTauriRuntime()) return Promise.resolve(null);

  const pending = inflight.get(key);
  if (pending) return pending;

  const task = import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke<string | null>('get_brand_logo', { brand: key }))
    .then((uri) => {
      if (uri) {
        memCache.set(key, uri);
        writeStoredLogo(key, uri);
      } else {
        memCache.set(key, null);
      }
      return uri ?? null;
    })
    .catch(() => {
      memCache.set(key, null);
      return null;
    })
    .finally(() => { inflight.delete(key); });

  inflight.set(key, task);
  return task;
}

/** Clears a broken cached logo entry so the caller falls back cleanly. */
export function invalidateBrandLogo(rawKey: string): void {
  const key = rawKey.trim().toLowerCase();
  if (!key) return;
  memCache.set(key, null);
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(LOGO_CACHE_LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedLogoEntry>;
    if (key in parsed) {
      delete parsed[key];
      window.localStorage.setItem(LOGO_CACHE_LS_KEY, JSON.stringify(parsed));
    }
  } catch { /* ignore */ }
}

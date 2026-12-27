import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { getSyncCachedBrandLogo, invalidateBrandLogo, loadBrandLogoOnce } from '@/lib/brand-logo-cache';
import { isTauriRuntime } from '@/lib/bridge/mt5-client';
import {
  getAiBrandIconSpec,
  isAiIconUrlFailed,
  markAiIconUrlFailed,
  resolveAiBrand,
} from '@/lib/chat/ai-model-meta';
import { cn } from '@/lib/utils';
import type { AiProviderId } from '@/lib/chat/chat.types';

interface AiModelAvatarProps {
  model?: string;
  provider?: AiProviderId;
  size?: 'xs' | 'sm' | 'md';
  /** Set true when rendered directly on a light/white surface (keeps monochrome logos dark instead of white). */
  onLightBg?: boolean;
  /** Render bare icon without circular container pill (ideal inside compact buttons). */
  bare?: boolean;
  className?: string;
}

const PILL_SIZE = { xs: 'h-4 w-4', sm: 'h-[18px] w-[18px]', md: 'h-5 w-5' } as const;
const IMG_SIZE = { xs: 'h-3 w-3', sm: 'h-3.5 w-3.5', md: 'h-4 w-4' } as const;

/** Displays AI brand logos via the unified Rust disk cache (with browser-preview CDN + offline Sparkles fallback). */
export function AiModelAvatar({
  model,
  provider,
  size = 'sm',
  onLightBg = false,
  bare = false,
  className,
}: AiModelAvatarProps) {
  const brand = resolveAiBrand(model, provider);
  const spec = getAiBrandIconSpec(brand);
  const [cachedUri, setCachedUri] = useState<string | null>(() => (brand === 'generic' ? null : getSyncCachedBrandLogo(brand) ?? null));
  const [cdnIdx, setCdnIdx] = useState(() => {
    const first = spec.urls.findIndex((u) => !isAiIconUrlFailed(u));
    return first >= 0 ? first : spec.urls.length;
  });

  useEffect(() => {
    const first = spec.urls.findIndex((u) => !isAiIconUrlFailed(u));
    setCdnIdx(first >= 0 ? first : spec.urls.length);
    if (brand === 'generic') { setCachedUri(null); return; }

    const syncHit = getSyncCachedBrandLogo(brand);
    if (syncHit !== undefined) { setCachedUri(syncHit); return; }
    setCachedUri(null);
    let alive = true;
    void loadBrandLogoOnce(brand).then((uri) => {
      if (alive && uri) setCachedUri(uri);
    });
    return () => { alive = false; };
  }, [brand, spec.urls.length]);

  const fallbackUrl = !isTauriRuntime() && cdnIdx < spec.urls.length ? spec.urls[cdnIdx] : null;
  const activeSrc = cachedUri ?? fallbackUrl;
  const isSvgSrc = Boolean(activeSrc && (activeSrc.startsWith('data:image/svg+xml') || activeSrc.endsWith('.svg')));
  const imgCls = cn(
    IMG_SIZE[size],
    'shrink-0 object-contain select-none',
    spec.monochrome && isSvgSrc && !onLightBg && 'brightness-0 invert',
    spec.monochrome && isSvgSrc && onLightBg && 'brightness-0',
  );

  const inner = activeSrc ? (
    <img
      src={activeSrc}
      alt=""
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => {
        if (cachedUri && activeSrc === cachedUri) {
          invalidateBrandLogo(brand);
          setCachedUri(null);
        } else if (fallbackUrl) {
          markAiIconUrlFailed(fallbackUrl);
          setCdnIdx((cur) => {
            let next = cur + 1;
            while (next < spec.urls.length && isAiIconUrlFailed(spec.urls[next])) next += 1;
            return next;
          });
        }
      }}
      className={imgCls}
    />
  ) : (
    <Sparkles className={cn(IMG_SIZE[size], 'shrink-0')} style={{ color: onLightBg ? '#18181b' : spec.accent }} />
  );

  if (bare) {
    return (
      <span aria-hidden="true" className={cn('inline-flex shrink-0 items-center justify-center', className)}>
        {inner}
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border',
        onLightBg ? 'border-black/15 bg-black/5' : 'border-white/12 bg-elevated',
        PILL_SIZE[size],
        className,
      )}
    >
      {inner}
    </span>
  );
}

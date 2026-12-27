import { useEffect, useState } from 'react';
import { getSyncCachedBrandLogo, invalidateBrandLogo, loadBrandLogoOnce } from '@/lib/brand-logo-cache';
import { cn } from '@/lib/utils';
import type { DataSourceKind } from '@/lib/bridge/data-source-client';

const FALLBACK_MONOGRAM: Record<DataSourceKind, { text: string; bg: string; fg: string }> = {
  mt5: { text: 'MT5', bg: '#1E293B', fg: '#E2E8F0' },
  binance: { text: 'BN', bg: '#F0B90B', fg: '#181A20' },
  coinbase: { text: 'CB', bg: '#0052FF', fg: '#FFFFFF' },
  okx: { text: 'OKX', bg: '#111113', fg: '#FFFFFF' },
  oanda: { text: 'OA', bg: '#00214A', fg: '#00D37E' },
  alpaca: { text: 'AL', bg: '#FCD72B', fg: '#111111' },
  twelvedata: { text: '12', bg: '#2469F0', fg: '#FFFFFF' },
  auto: { text: 'API', bg: '#18181B', fg: '#E4E4E7' },
};

const BOX_CLS = {
  xs: 'h-3.5 w-3.5 rounded-[3.5px]',
  sm: 'h-[18px] w-[18px] rounded-[4.5px]',
  md: 'h-[22px] w-[22px] rounded-[5px]',
} as const;

const TEXT_CLS = {
  xs: 'text-[6.5px]',
  sm: 'text-[7.5px]',
  md: 'text-[8.5px]',
} as const;

interface DataProviderLogoProps {
  provider: DataSourceKind;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

/** Displays each Market Data provider's official website logo from the unified Rust disk cache. */
export function DataProviderLogo({ provider, size = 'sm', className }: DataProviderLogoProps) {
  const [logoUri, setLogoUri] = useState<string | null>(() => getSyncCachedBrandLogo(provider) ?? null);

  useEffect(() => {
    const syncHit = getSyncCachedBrandLogo(provider);
    if (syncHit !== undefined) {
      setLogoUri(syncHit);
      return;
    }
    let alive = true;
    void loadBrandLogoOnce(provider).then((uri) => {
      if (alive && uri) setLogoUri(uri);
    });
    return () => { alive = false; };
  }, [provider]);

  if (logoUri) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden border border-line/80 bg-white/[0.06] select-none',
          BOX_CLS[size],
          className,
        )}
      >
        <img
          src={logoUri}
          alt=""
          draggable={false}
          onError={() => {
            invalidateBrandLogo(provider);
            setLogoUri(null);
          }}
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  const fb = FALLBACK_MONOGRAM[provider] ?? FALLBACK_MONOGRAM.auto;
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: fb.bg, color: fb.fg }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden border border-white/15 font-num font-bold leading-none select-none',
        BOX_CLS[size],
        TEXT_CLS[size],
        className,
      )}
    >
      {fb.text}
    </span>
  );
}

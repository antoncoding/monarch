'use client';

import Image from 'next/image';
import { useState } from 'react';
import { TokenIcon } from '@/components/shared/token-icon';
import { getVaultKey } from '@/constants/vaults/known_vaults';
import logos from '@/constants/vaults/vault-logos.json';
import { getTrustedVaultImageSrc } from '@/utils/vaults';

// Previously synced vault artwork, including vaults no longer listed on Morpho.
// These are display fallbacks only. They never confer trust or identify a curator.
const fallbackLogos = new Map<string, string>();
for (const [url, keys] of Object.entries(logos)) {
  for (const key of keys) fallbackLogos.set(key, url);
}

type VaultIconProps = {
  address: string;
  asset: string;
  chainId: number;
  imageSrc?: string;
  curatorImage?: string;
  size: number;
  alt: string;
};

export function VaultIcon({ address, asset, chainId, imageSrc, curatorImage, size, alt }: VaultIconProps) {
  const [failed, setFailed] = useState<string[]>([]);
  const fallback = fallbackLogos.get(getVaultKey(address, chainId));
  const src = [curatorImage, imageSrc, fallback].map(getTrustedVaultImageSrc).find((url) => url && !failed.includes(url));

  if (!src) {
    return (
      <span
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        className="inline-flex shrink-0"
        style={{ width: size, height: size }}
      >
        <TokenIcon
          address={asset}
          chainId={chainId}
          width={size}
          height={size}
          disableTooltip
        />
      </span>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      width={size}
      height={size}
      className="shrink-0 rounded-full bg-surface object-contain"
      unoptimized
      onError={() => setFailed((urls) => [...urls, src])}
    />
  );
}

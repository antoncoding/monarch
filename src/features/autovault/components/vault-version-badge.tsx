'use client';

import type { TrustedVault } from '@/constants/vaults/known_vaults';

type VaultVersionBadgeProps = {
  vault: TrustedVault;
};

export function VaultVersionBadge({ vault }: VaultVersionBadgeProps) {
  if (vault.version === 'v2') return null;

  return (
    <span className="inline-flex shrink-0 rounded-sm bg-hovered px-1.5 py-0.5 text-[10px] font-medium leading-none text-secondary">
      {vault.version}
    </span>
  );
}

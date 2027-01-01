'use client';

import { Tooltip } from '@/components/ui/tooltip';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { VaultIdentity } from '@/features/autovault/components/vault-identity';
import { VaultVersionBadge } from '@/features/autovault/components/vault-version-badge';
import type { TrustedVault } from '@/constants/vaults/known_vaults';

const TRUSTED_BY_ICON_SIZE = 16;

type MoreVaultsBadgeProps = {
  count: number;
  badgeSize?: number;
};

export function MoreVaultsBadge({ count, badgeSize = TRUSTED_BY_ICON_SIZE }: MoreVaultsBadgeProps) {
  if (count === 0) return null;

  return (
    <span
      className="ml-1 inline-flex items-center justify-center font-zen text-[11px] leading-none text-secondary"
      style={{
        height: badgeSize,
      }}
    >
      +{count}
    </span>
  );
}

type TrustedByCellProps = {
  vaults: TrustedVault[];
  loading?: boolean;
  incomplete?: boolean;
  badgeSize?: number;
};

function TrustedVaultTooltipRow({ vault }: { vault: TrustedVault }) {
  const showVaultLink = vault.version === 'v2';

  return (
    <div className="flex items-center gap-2">
      <VaultIdentity
        address={vault.address}
        asset={vault.asset}
        chainId={vault.chainId}
        imageSrc={vault.metadataImage}
        vaultName={vault.name}
        variant="inline"
        showLink={showVaultLink}
        showTooltip={false}
      />
      <VaultVersionBadge vault={vault} />
    </div>
  );
}

export function TrustedByCell({ vaults, loading, incomplete, badgeSize = TRUSTED_BY_ICON_SIZE }: TrustedByCellProps) {
  if (!vaults.length) {
    if (incomplete)
      return (
        <span
          className="text-xs text-secondary"
          title="Vault data unavailable"
        >
          N/A
        </span>
      );
    return <span className="text-xs text-secondary">{loading ? '…' : '-'}</span>;
  }

  const preview = vaults.slice(0, 3);
  const hiddenCount = vaults.length - preview.length;

  return (
    <Tooltip
      content={
        <TooltipContent
          title={<span className="monarch-section-label mb-1 block">Morpho listed vaults · {vaults.length}</span>}
          secondaryDetail={incomplete ? 'Some vault allocations could not be refreshed.' : undefined}
          detail={
            <div className="vault-scroll-indicator flex max-h-[min(21rem,55vh)] flex-col gap-2 overflow-y-auto overscroll-contain scroll-smooth">
              {vaults.map((vault) => (
                <TrustedVaultTooltipRow
                  key={`${vault.address}-${vault.chainId}`}
                  vault={vault}
                />
              ))}
            </div>
          }
        />
      }
    >
      <div className="flex items-center justify-center">
        {preview.map((vault, index) => (
          <div
            key={`${vault.address}-${vault.chainId}`}
            className={`relative ${index === 0 ? 'ml-0' : '-ml-2'}`}
            style={{ zIndex: preview.length - index }}
          >
            <VaultIdentity
              address={vault.address}
              asset={vault.asset}
              chainId={vault.chainId}
              imageSrc={vault.metadataImage}
              vaultName={vault.name}
              variant="icon"
              iconSize={badgeSize}
              className="rounded-full border border-background/40 bg-surface transition-transform duration-150 hover:-translate-y-1"
              showLink={vault.version === 'v2'}
              showTooltip={false}
            />
          </div>
        ))}
        {hiddenCount > 0 && (
          <MoreVaultsBadge
            count={hiddenCount}
            badgeSize={badgeSize}
          />
        )}
      </div>
    </Tooltip>
  );
}

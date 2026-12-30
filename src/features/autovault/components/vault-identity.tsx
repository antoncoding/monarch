'use client';

import { ExternalLinkIcon } from '@radix-ui/react-icons';
import { Tooltip } from '@/components/ui/tooltip';
import Link from 'next/link';
import { getExplorerURL } from '@/utils/external';
import { TooltipContent } from '@/components/shared/tooltip-content';
import type { MorphoVaultCurator } from '@/data-sources/morpho-api/vaults';
import { getMonarchVaultHref } from '@/utils/vaults';
import { VaultIcon } from './vault-icon';

type VaultIdentityVariant = 'chip' | 'inline' | 'icon';

type VaultIdentityProps = {
  address: `0x${string}`;
  asset: string;
  curator?: MorphoVaultCurator;
  chainId: number;
  vaultName?: string;
  imageSrc?: string;
  description?: string;
  showLink?: boolean;
  variant?: VaultIdentityVariant;
  showTooltip?: boolean;
  iconSize?: number;
  className?: string;
};

export function VaultIdentity({
  address,
  asset,
  curator,
  chainId,
  vaultName,
  imageSrc,
  description,
  showLink = true,
  variant = 'chip',
  showTooltip = true,
  iconSize = 20,
  className = '',
}: VaultIdentityProps) {
  const formattedAddress = `${address.slice(0, 6)}…${address.slice(-4)}`;
  const displayName = vaultName ?? formattedAddress;
  const icon = (
    <VaultIcon
      address={address}
      asset={asset}
      chainId={chainId}
      imageSrc={imageSrc}
      curatorImage={curator?.image}
      size={iconSize}
      alt={variant === 'icon' ? displayName : ''}
    />
  );

  const baseContent = (() => {
    if (variant === 'icon') {
      return <div className={`inline-flex items-center ${className}`}>{icon}</div>;
    }

    if (variant === 'inline') {
      return (
        <div className={`inline-flex items-center gap-2 ${className}`}>
          {icon}
          <span className="font-zen text-sm leading-tight text-primary">{displayName}</span>
        </div>
      );
    }

    return (
      <div className={`inline-flex items-center gap-2 rounded bg-hovered px-2 py-1 text-xs text-secondary ${className}`}>
        {icon}
        <div className="flex flex-col leading-tight">
          <span className="text-primary">{displayName}</span>
          <span className="font-monospace text-[10px]">{formattedAddress}</span>
        </div>
      </div>
    );
  })();

  const interactiveContent = showLink ? (
    <Link
      href={getMonarchVaultHref(chainId, address)}
      prefetch={false}
      className="no-underline"
      onClick={(e) => e.stopPropagation()}
    >
      {baseContent}
    </Link>
  ) : (
    baseContent
  );

  if (!showTooltip) {
    return interactiveContent;
  }

  const showName = variant === 'icon' && vaultName;
  const curatorName = curator?.name.trim();
  const showCurator = curatorName && !displayName.toLowerCase().includes(curatorName.toLowerCase());
  const explorerLink = (
    <a
      href={getExplorerURL(address, chainId)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`View vault ${address} on block explorer`}
      className="inline-flex items-center gap-1 rounded-sm font-monospace text-xs text-secondary no-underline hover:underline focus-visible:underline"
      onClick={(event) => event.stopPropagation()}
    >
      {formattedAddress}
      <ExternalLinkIcon className="size-3 shrink-0" />
    </a>
  );

  return (
    <Tooltip
      content={
        <TooltipContent
          title={showName ? vaultName : showCurator ? `Curated by ${curatorName}` : undefined}
          detail={explorerLink}
          secondaryDetail={description}
        />
      }
    >
      {interactiveContent}
    </Tooltip>
  );
}

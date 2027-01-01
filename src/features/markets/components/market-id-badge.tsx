'use client';

import Image from 'next/image';
import Link from 'next/link';
import { LuCopy } from 'react-icons/lu';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/utils/components';
import { useStyledToast } from '@/hooks/useStyledToast';
import { getNetworkImg } from '@/utils/networks';

type MarketIdBadgeProps = {
  marketId: string;
  chainId: number;
  showNetworkIcon?: boolean;
  showLink?: boolean;
};

export function MarketIdBadge({ marketId, chainId, showNetworkIcon = false, showLink = true }: MarketIdBadgeProps) {
  const toast = useStyledToast();
  const displayId = marketId.slice(2, 8);
  const chainImg = getNetworkImg(chainId);

  const handleCopy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await navigator.clipboard.writeText(marketId);
    toast.success('Market ID copied', `${marketId.slice(0, 10)}...${marketId.slice(-6)}`);
  };

  const badge = (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {showNetworkIcon && chainImg && (
        <Image
          src={chainImg}
          alt={`Chain ${chainId}`}
          width={15}
          height={15}
        />
      )}
      <span className={cn('font-monospace text-xs', showLink && 'underline decoration-dotted underline-offset-4')}>{displayId}</span>
    </span>
  );

  if (showLink) {
    const tooltipContent = (
      <div className="flex items-center gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-secondary">Market ID</p>
          <span className="font-monospace text-xs">{`${marketId.slice(0, 10)}...`}</span>
        </div>
        <button
          type="button"
          aria-label="Copy market ID"
          onClick={handleCopy}
          className="rounded-sm p-1 text-secondary transition-colors hover:bg-hovered hover:text-primary"
        >
          <LuCopy className="h-4 w-4" />
        </button>
      </div>
    );

    return (
      <Tooltip
        delay={220}
        content={tooltipContent}
      >
        <Link
          prefetch={false}
          href={`/market/${chainId}/${marketId}`}
          className="inline-flex items-center rounded-md py-1 text-secondary no-underline transition-colors hover:text-primary focus-visible:text-primary"
          aria-label={`View market ${displayId} on Monarch, chain ${chainId}`}
          onClick={(e) => e.stopPropagation()}
        >
          {badge}
        </Link>
      </Tooltip>
    );
  }

  return badge;
}

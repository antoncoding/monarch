import { useMemo } from 'react';
import Link from 'next/link';
import type { Address } from 'viem';
import { useReadContracts } from 'wagmi';
import { chainlinkAggregatorV3Abi } from '@/abis/chainlink-aggregator-v3';
import { MonarchVerifiedIcon } from '@/components/shared/monarch-verified-icon';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { Tooltip } from '@/components/ui/tooltip';
import Image from 'next/image';
import { IoIosSwap } from 'react-icons/io';
import { IoHelpCircleOutline } from 'react-icons/io5';
import type { FeedSnapshotByAddress } from '@/hooks/useFeedLastUpdatedByChain';
import type { EnrichedFeed } from '@/hooks/useOracleMetadata';
import {
  detectFeedVendorFromMetadata,
  formatOraclePrice,
  getFeedFreshnessStatus,
  getTruncatedAssetName,
  isMonarchVerifiedFeed,
  OracleVendorIcons,
  PriceFeedVendors,
} from '@/utils/oracle';
import { ChainlinkFeedTooltip } from './ChainlinkFeedTooltip';
import { CompoundFeedTooltip } from './CompoundFeedTooltip';
import { GeneralFeedTooltip } from './GeneralFeedTooltip';
import { PendleFeedTooltip } from './PendleFeedTooltip';
import { RedstoneFeedTooltip } from './RedstoneFeedTooltip';
import { API3FeedTooltip } from './API3FeedTooltip';
import { UnknownFeedTooltip } from './UnknownFeedTooltip';

type FeedEntryProps = {
  feed: EnrichedFeed | null;
  chainId: number;
  feedSnapshotsByAddress?: FeedSnapshotByAddress;
  isSnapshotPending?: boolean;
  metadataOnly?: boolean;
};

export function FeedEntry({
  feed,
  chainId,
  feedSnapshotsByAddress,
  isSnapshotPending = false,
  metadataOnly = false,
}: FeedEntryProps): JSX.Element | null {
  const feedVendorResult = useMemo(() => {
    return detectFeedVendorFromMetadata(feed);
  }, [feed]);

  const directReadContracts = useMemo(() => {
    if (!feed?.address) return [];

    const address = feed.address as Address;

    return [
      {
        address,
        abi: chainlinkAggregatorV3Abi,
        functionName: 'latestAnswer' as const,
        chainId,
      },
      {
        address,
        abi: chainlinkAggregatorV3Abi,
        functionName: 'latestTimestamp' as const,
        chainId,
      },
      {
        address,
        abi: chainlinkAggregatorV3Abi,
        functionName: 'decimals' as const,
        chainId,
      },
    ];
  }, [chainId, feed?.address]);

  const snapshot = feed?.address ? feedSnapshotsByAddress?.[feed.address.toLowerCase()] : undefined;
  // The shared batch owns normal refreshes; legacy reads only fill missing results.
  const needsDirectRead = !isSnapshotPending && (snapshot?.normalizedPrice == null || snapshot.updatedAt == null);
  const { data: directReadResults } = useReadContracts({
    contracts: directReadContracts,
    allowFailure: true,
    query: {
      enabled: !metadataOnly && directReadContracts.length > 0 && feed?.feedType !== 'constant' && needsDirectRead,
      staleTime: 60_000,
      refetchInterval: 60_000,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: false,
    },
  });

  if (!feed) return null;

  const { vendor, assetPair } = feedVendorResult;
  const { baseAsset, quoteAsset } = metadataOnly
    ? assetPair
    : {
        baseAsset: getTruncatedAssetName(assetPair.baseAsset),
        quoteAsset: getTruncatedAssetName(assetPair.quoteAsset),
      };

  const assetClass = metadataOnly ? 'max-w-[7rem] truncate text-xs font-normal' : 'max-w-[2.5rem] truncate text-xs font-normal';
  // Don't show asset pair if it's unknown
  const showAssetPair = !(assetPair.baseAsset === 'Unknown' && assetPair.quoteAsset === 'Unknown');

  const vendorIcon = OracleVendorIcons[vendor];
  const hasKnownVendorIcon = vendor !== PriceFeedVendors.Unknown && Boolean(vendorIcon);
  const isMonarchVerified = isMonarchVerifiedFeed(feed);
  const isConstantFeed = feed.feedType === 'constant';
  const directAnswer =
    directReadResults?.[0]?.status === 'success' && typeof directReadResults[0].result === 'bigint' ? directReadResults[0].result : null;
  const directTimestamp =
    directReadResults?.[1]?.status === 'success' && typeof directReadResults[1].result === 'bigint' && directReadResults[1].result > 0n
      ? Number(directReadResults[1].result)
      : null;
  const directDecimals =
    directReadResults?.[2]?.status === 'success' && Number.isFinite(Number(directReadResults[2].result))
      ? Number(directReadResults[2].result)
      : (feed.decimals ?? null);
  const normalizedPrice =
    snapshot?.normalizedPrice ?? (directAnswer != null && directDecimals != null ? formatOraclePrice(directAnswer, directDecimals) : null);

  const freshness = metadataOnly
    ? undefined
    : getFeedFreshnessStatus(snapshot?.updatedAt ?? directTimestamp, feed.heartbeat, {
        updateKind: snapshot?.updateKind,
        normalizedPrice,
      });

  const getTooltipContent = () => {
    if (isConstantFeed) {
      return (
        <TooltipContent
          title="Scalar"
          detail="Fixed 1× multiplier for oracle scaling."
        />
      );
    }

    switch (vendor) {
      case PriceFeedVendors.Chainlink:
      case PriceFeedVendors.Chronicle:
        return (
          <ChainlinkFeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );

      case PriceFeedVendors.Compound:
        return (
          <CompoundFeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );

      case PriceFeedVendors.Redstone:
        return (
          <RedstoneFeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );

      case PriceFeedVendors.Pendle:
        return (
          <PendleFeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );

      case PriceFeedVendors.API3:
        return (
          <API3FeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );

      case PriceFeedVendors.PythNetwork:
      case PriceFeedVendors.Midas:
      case PriceFeedVendors.Oval:
      case PriceFeedVendors.Lido:
        return (
          <GeneralFeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );

      case PriceFeedVendors.Unknown:
        if (feed.provider || feed.description || feed.pair.length === 2) {
          return (
            <GeneralFeedTooltip
              feed={feed}
              chainId={chainId}
              feedFreshness={freshness}
            />
          );
        }
        return (
          <UnknownFeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );

      default:
        return (
          <UnknownFeedTooltip
            feed={feed}
            chainId={chainId}
            feedFreshness={freshness}
          />
        );
    }
  };

  return (
    <Tooltip
      content={getTooltipContent()}
      className="min-w-[12rem] max-w-[calc(100vw-2rem)] [&>div]:!w-full [&>div]:min-w-[12rem] [&>div]:gap-4"
    >
      <Link
        href={`/feed/${chainId}/${feed.address}`}
        prefetch={metadataOnly ? false : undefined}
        className="bg-hovered flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1 hover:bg-opacity-80 gap-1 no-underline text-primary"
        onClick={(event) => event.stopPropagation()}
      >
        {isConstantFeed ? (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <span className="text-xs font-normal">Scalar</span>
          </div>
        ) : showAssetPair ? (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <span className={assetClass}>{baseAsset}</span>
            <IoIosSwap
              className="flex-shrink-0 text-xs text-gray-500"
              size={10}
            />
            <span className={assetClass}>{quoteAsset}</span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <span className="text-xs font-normal text-gray-500">Unknown Feed</span>
          </div>
        )}

        <div className="flex flex-shrink-0 items-center gap-1">
          {isConstantFeed ? (
            <span className="flex-shrink-0 text-xs tabular-nums text-secondary">1×</span>
          ) : isMonarchVerified ? (
            <MonarchVerifiedIcon size={14} />
          ) : hasKnownVendorIcon ? (
            <Image
              src={vendorIcon}
              alt="Oracle"
              width={12}
              height={12}
              className="flex-shrink-0"
            />
          ) : (
            <IoHelpCircleOutline
              size={14}
              className="flex-shrink-0 text-secondary"
            />
          )}
        </div>
      </Link>
    </Tooltip>
  );
}

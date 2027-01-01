'use client';

import React from 'react';
import Image from 'next/image';
import { IoWarningOutline, IoHelpCircleOutline, IoCheckmarkCircleOutline } from 'react-icons/io5';
import { MonarchVerifiedIcon } from '@/components/shared/monarch-verified-icon';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { OracleTypeInfo } from './oracle/MarketOracle/OracleTypeInfo';
import { getExplorerURL } from '@/utils/external';
import { Tooltip } from '@/components/ui/tooltip';
import { getOracleFromMetadata, getStandardOracleDataFromMetadata, useOracleMetadata } from '@/hooks/useOracleMetadata';
import {
  OracleType,
  OracleVendorIcons,
  getOracleVendorInfo,
  isMonarchVerifiedFeed,
  type PriceFeedVendors,
  getOracleType,
} from '@/utils/oracle';

type OracleVendorBadgeProps = {
  chainId: number;
  oracleAddress?: string;
  useTooltip?: boolean;
  showText?: boolean;
  showBreakdown?: boolean;
};

const renderVendorIcon = (vendor: PriceFeedVendors) =>
  OracleVendorIcons[vendor] ? (
    <Image
      src={OracleVendorIcons[vendor]}
      alt={vendor}
      width={16}
      height={16}
    />
  ) : (
    <IoHelpCircleOutline
      className="text-secondary"
      size={18}
    />
  );

function OracleVendorBadge({ chainId, oracleAddress, showText = false, useTooltip = true, showBreakdown = false }: OracleVendorBadgeProps) {
  const { data: oracleMetadataMap, isLoading, isError } = useOracleMetadata(chainId, { defer: showBreakdown });
  const hasMetadata = Boolean(getOracleFromMetadata(oracleMetadataMap, oracleAddress, chainId));
  const isWaitingForOracleMetadata = isLoading && !hasMetadata;
  const showMetadataStatus = !hasMetadata && (isLoading || isError);
  const standardOracleData = getStandardOracleDataFromMetadata(oracleMetadataMap, oracleAddress, chainId);

  const oracleType = getOracleType(oracleAddress, chainId, oracleMetadataMap);
  const isCustom = oracleType === OracleType.Custom;
  const isRecognizedCustom = getOracleFromMetadata(oracleMetadataMap, oracleAddress, chainId)?.type === 'custom';
  const isMeta = oracleType === OracleType.Meta;

  const isVaultOnly =
    oracleType === OracleType.Standard &&
    !standardOracleData?.baseFeedOne &&
    !standardOracleData?.baseFeedTwo &&
    !standardOracleData?.quoteFeedOne &&
    !standardOracleData?.quoteFeedTwo &&
    (standardOracleData?.baseVault || standardOracleData?.quoteVault);

  const vendorInfo = getOracleVendorInfo(oracleAddress, chainId, oracleMetadataMap);
  const { coreVendors, taggedVendors, hasMonarchVerified, isMonarchVerifiedOracle, hasCompletelyUnknown, hasTaggedUnknown } = vendorInfo;
  const verifiedVendors =
    showBreakdown && hasMonarchVerified && standardOracleData
      ? [
          ...new Set(
            [
              standardOracleData.baseFeedOne,
              standardOracleData.baseFeedTwo,
              standardOracleData.quoteFeedOne,
              standardOracleData.quoteFeedTwo,
            ].flatMap((feed) => (isMonarchVerifiedFeed(feed) && feed?.vendor ? [feed.vendor] : [])),
          ),
        ]
      : [];
  const displayNames = [
    ...(hasMonarchVerified ? ['Monarch verified'] : []),
    ...coreVendors,
    ...verifiedVendors,
    ...taggedVendors,
    ...(hasCompletelyUnknown ? ['Unknown'] : []),
  ];
  const showTaggedFallbackIcon = !isCustom && !isVaultOnly && !hasMonarchVerified && coreVendors.length === 0 && taggedVendors.length > 0;
  const showGenericFallbackIcon =
    !isCustom && !isVaultOnly && !hasMonarchVerified && coreVendors.length === 0 && taggedVendors.length === 0;

  const content = showMetadataStatus ? (
    <div className="flex items-center space-x-1 rounded p-1">
      {showText && <span className="mr-1 text-xs font-medium">Oracle</span>}
      <IoHelpCircleOutline
        className="text-secondary opacity-50"
        size={18}
      />
    </div>
  ) : (
    <div className="flex items-center space-x-1 rounded p-1">
      {showText && <span className="mr-1 text-xs font-medium">{displayNames.join(', ') || 'Oracle'}</span>}
      {isCustom && !hasMonarchVerified && coreVendors.length === 0 ? (
        <IoWarningOutline
          className="text-secondary"
          size={16}
        />
      ) : isVaultOnly ? (
        <IoCheckmarkCircleOutline
          className="text-secondary"
          size={16}
        />
      ) : showTaggedFallbackIcon || showGenericFallbackIcon ? (
        <IoHelpCircleOutline
          className="text-secondary"
          size={18}
        />
      ) : hasCompletelyUnknown ? (
        <>
          {hasMonarchVerified && <MonarchVerifiedIcon size={16} />}
          {coreVendors.map((vendor) => (
            <React.Fragment key={vendor}>{renderVendorIcon(vendor)}</React.Fragment>
          ))}
          <IoHelpCircleOutline
            className="text-secondary"
            size={18}
          />
        </>
      ) : (
        <>
          {hasMonarchVerified && <MonarchVerifiedIcon size={16} />}
          {coreVendors.map((vendor) => (
            <React.Fragment key={vendor}>{renderVendorIcon(vendor)}</React.Fragment>
          ))}
        </>
      )}
    </div>
  );

  if (showBreakdown && oracleAddress) {
    if (!hasMetadata) {
      return (
        <a
          href={getExplorerURL(oracleAddress, chainId)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`View oracle ${oracleAddress} on explorer`}
          className="relative rounded-sm hover:bg-hovered"
        >
          {content}
        </a>
      );
    }

    const vendors = displayNames.join(', ');
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`View oracle details ${oracleAddress}${vendors ? ` · ${vendors}` : ''}`}
            title={vendors || 'Oracle details'}
            className="relative inline-flex cursor-pointer rounded-sm hover:bg-hovered data-[state=open]:bg-hovered"
          >
            {content}
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label="Oracle details"
          side="bottom"
          collisionPadding={8}
          className="max-h-[var(--radix-popover-content-available-height)] w-[min(25rem,calc(100vw-1rem))] overflow-y-auto p-3 text-[13px] leading-5 [&_a]:w-auto"
        >
          <OracleTypeInfo
            oracleAddress={oracleAddress}
            chainId={chainId}
            metadataOnly
          />
        </PopoverContent>
      </Popover>
    );
  }

  if (useTooltip) {
    const getTooltipContent = () => {
      if (showMetadataStatus) {
        return (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-primary font-zen">Oracle metadata</p>
            <p className="text-xs text-secondary font-zen">
              {isWaitingForOracleMetadata ? 'Classification is loading.' : 'Oracle metadata could not be loaded.'}
            </p>
          </div>
        );
      }

      if (isCustom && !isRecognizedCustom) {
        return (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-primary font-zen">Custom Oracle</p>
            <p className="text-xs text-secondary font-zen">Uses an unrecognized oracle contract.</p>
          </div>
        );
      }

      if (isVaultOnly) {
        return (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-primary font-zen">Standard Oracle</p>
            <p className="text-xs text-secondary font-zen">Uses onchain vault contract for price conversion.</p>
          </div>
        );
      }

      const oracleLabel = isCustom ? 'Custom Oracle' : isMeta ? 'Meta Oracle' : 'Standard Oracle';
      const allKnownVendors = [...new Set([...coreVendors, ...verifiedVendors, ...taggedVendors])];

      if (showGenericFallbackIcon && !hasCompletelyUnknown) {
        return (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-primary font-zen">{oracleLabel}</p>
            <p className="text-xs text-secondary font-zen">Vendor classification is not available in oracle metadata.</p>
          </div>
        );
      }

      const feedSummary =
        allKnownVendors.length > 0
          ? hasCompletelyUnknown
            ? `${allKnownVendors.join(', ')} and unknown feeds`
            : allKnownVendors.join(', ')
          : hasCompletelyUnknown
            ? 'unknown feeds'
            : hasMonarchVerified
              ? ''
              : 'unknown or unclassified feeds';

      return (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-primary font-zen">{oracleLabel}</p>
          {feedSummary && <p className="text-xs text-secondary font-zen">Uses feeds from {feedSummary}.</p>}
          {hasMonarchVerified && (
            <p className="text-xs text-secondary font-zen">
              {isMonarchVerifiedOracle ? 'Custom oracle verified by Monarch.' : 'Includes feed metadata verified by Monarch.'}
            </p>
          )}
          {hasTaggedUnknown && (
            <p className="text-xs text-secondary font-zen">
              {taggedVendors.join(', ')} {taggedVendors.length === 1 ? 'is' : 'are'} tagged, but not widely used.
            </p>
          )}
        </div>
      );
    };

    return <Tooltip content={getTooltipContent()}>{content}</Tooltip>;
  }

  return content;
}

export default OracleVendorBadge;

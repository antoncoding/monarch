'use client';

import { useMemo, useState } from 'react';
import Image from 'next/image';
import { formatUnits } from 'viem';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import { FaRegLightbulb } from 'react-icons/fa';
import { GrStatusGood } from 'react-icons/gr';
import { IoWarningOutline, IoEllipsisVertical } from 'react-icons/io5';
import { MdError } from 'react-icons/md';
import { BsArrowUpCircle, BsArrowDownLeftCircle, BsFillLightningFill } from 'react-icons/bs';
import { GoStarFill, GoStar } from 'react-icons/go';
import { TbTrendingUp } from 'react-icons/tb';
import { AiOutlineStop } from 'react-icons/ai';
import { FiExternalLink } from 'react-icons/fi';
import { LuCopy, LuArrowDownToLine, LuRefreshCw, LuUser } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { SplitActionButton } from '@/components/ui/split-action-button';
import { useModal } from '@/hooks/useModal';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';
import { BlacklistConfirmationModal } from '@/features/markets/components/blacklist-confirmation-modal';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { TokenIcon } from '@/components/shared/token-icon';
import { RefetchIcon } from '@/components/ui/refetch-icon';
import { Tooltip } from '@/components/ui/tooltip';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { AddressIdentity } from '@/components/shared/address-identity';
import { APYCell } from '@/features/markets/components/apy-breakdown-tooltip';
import { OracleTypeInfo } from '@/features/markets/components/oracle/MarketOracle/OracleTypeInfo';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useStyledToast } from '@/hooks/useStyledToast';
import { useAppSettings } from '@/stores/useAppSettings';
import {
  MARKET_DISCOVERY_CATEGORIES,
  MARKET_DISCOVERY_CATEGORY_META,
  getMarketDiscoveryKey,
  type MarketDiscoveryCategory,
} from '@/features/markets/market-discovery';
import { useMarketDiscoveryFlagsMap, type MarketDiscoveryFlag } from '@/hooks/queries/useMarketDiscoveryFlagsQuery';
import { formatReadable } from '@/utils/balance';
import { getConfirmedOracleIssue, getMarketReportingView } from '@/utils/markets';
import { getIRMTitle } from '@/utils/morpho';
import { getNetworkImg, getNetworkName, type SupportedNetworks } from '@/utils/networks';
import { hasBorrowSidePosition } from '@/utils/positions';
import { getMarketURL, supportsMorphoAppLinks } from '@/utils/external';
import type { Market, MarketPosition, WarningWithDetail } from '@/utils/types';
import { WarningCategory } from '@/utils/types';
import { getRiskLevel, countWarningsByLevel, ORACLE_RISK_WARNING_CODE, type RiskLevel } from '@/utils/warnings';

// Reusable component for rendering a block of warnings with consistent styling
type WarningBlockProps = {
  warnings: WarningWithDetail[];
  riskLevel: RiskLevel;
};

type MarketDiscoveryItem = {
  category: MarketDiscoveryCategory;
  label: string;
  summary: string;
};

function getDiscoveryFlagForCategory(flags: MarketDiscoveryFlag[], category: MarketDiscoveryCategory): MarketDiscoveryFlag | null {
  switch (category) {
    case 'newOpportunities':
      return (
        flags.find(
          (flag) =>
            flag.reasons.includes('recently_created') ||
            flag.reasons.includes('newly_active') ||
            flag.reasons.includes('morpho_vault_signal'),
        ) ?? null
      );
    case 'trending':
      return flags.find((flag) => flag.reasons.includes('strong_recent_flow')) ?? null;
    case 'popular':
      return flags.find((flag) => flag.reasons.includes('individual_supplier_flow') || flag.reasons.includes('monarch_user_flow')) ?? null;
    default: {
      const exhaustiveCheck: never = category;
      return exhaustiveCheck;
    }
  }
}

function getDiscoveryItems(flags: MarketDiscoveryFlag[], categories: Set<MarketDiscoveryCategory> | undefined): MarketDiscoveryItem[] {
  if (!categories || categories.size === 0) return [];

  const items: MarketDiscoveryItem[] = [];
  for (const category of MARKET_DISCOVERY_CATEGORIES) {
    if (!categories.has(category)) {
      continue;
    }

    const flag = getDiscoveryFlagForCategory(flags, category);
    items.push({
      category,
      label: MARKET_DISCOVERY_CATEGORY_META[category].shortLabel,
      summary: flag?.summary ?? MARKET_DISCOVERY_CATEGORY_META[category].label,
    });
  }

  return items;
}

function DiscoveryIcon({ category, className }: { category: MarketDiscoveryCategory; className: string }): React.ReactNode {
  switch (category) {
    case 'newOpportunities':
      return <FaRegLightbulb className={className} />;
    case 'trending':
      return <TbTrendingUp className={className} />;
    case 'popular':
      return <LuUser className={className} />;
    default: {
      const exhaustiveCheck: never = category;
      return exhaustiveCheck;
    }
  }
}

function DiscoverySummaryBadges({ items }: { items: MarketDiscoveryItem[] }): React.ReactNode {
  if (items.length === 0) return null;

  return (
    <div
      className="flex items-center gap-1.5"
      aria-label="Market discovery indicators"
    >
      {items.map((item) => (
        <Tooltip
          key={item.category}
          content={
            <TooltipContent
              icon={
                <DiscoveryIcon
                  category={item.category}
                  className="h-3.5 w-3.5 text-green-700 dark:text-green-300"
                />
              }
              title={item.label}
              detail={item.summary}
            />
          }
        >
          <button
            type="button"
            aria-label={`${item.label}: ${item.summary}`}
            onClick={(event) => event.stopPropagation()}
            className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm bg-green-100 px-1.5 text-green-700 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-green-700 dark:bg-green-400/10 dark:text-green-300 dark:focus-visible:ring-green-300"
          >
            <DiscoveryIcon
              category={item.category}
              className="h-3.5 w-3.5"
            />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

function DiscoveryInfoBlock({ items }: { items: MarketDiscoveryItem[] }): React.ReactNode {
  if (items.length === 0) return null;

  return (
    <div className="rounded border border-green-200 bg-green-50 p-3 dark:border-green-400/20 dark:bg-green-400/10">
      <div className="space-y-2">
        {items.map((item) => (
          <div
            key={item.category}
            className="flex items-start gap-2"
          >
            <div className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-sm bg-green-100 text-green-700 dark:bg-green-400/15 dark:text-green-300">
              <DiscoveryIcon
                category={item.category}
                className="h-3.5 w-3.5"
              />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-green-800 dark:text-green-300">{item.label}</p>
              <p className="text-xs leading-relaxed text-green-800/80 dark:text-green-200/80">{item.summary}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function WarningBlock({ warnings, riskLevel }: WarningBlockProps): React.ReactNode {
  if (warnings.length === 0) return null;

  const isAlert = riskLevel === 'red';
  const containerClass = isAlert
    ? 'border-red-200 bg-red-50 dark:border-red-400/20 dark:bg-red-400/10'
    : 'border-yellow-200 bg-yellow-50 dark:border-yellow-400/20 dark:bg-yellow-400/10';

  return (
    <div className={`rounded border p-3 ${containerClass}`}>
      <div className="flex items-start gap-2">
        {isAlert ? (
          <MdError className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-600 dark:text-red-300" />
        ) : (
          <IoWarningOutline className="mt-0.5 h-4 w-4 flex-shrink-0 text-yellow-600 dark:text-yellow-300" />
        )}
        <div className="space-y-1">
          {warnings.map((w) => (
            <p
              key={w.code}
              className={`text-sm ${w.level === 'alert' ? 'text-red-800 dark:text-red-300' : 'text-yellow-800 dark:text-yellow-300'}`}
            >
              {w.description}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

// Reusable badge component for warning/alert counts
type StatusBadgeProps = {
  variant: 'success' | 'warning' | 'alert';
  count?: number;
  label: string;
};

function StatusBadge({ variant, count, label }: StatusBadgeProps): React.ReactNode {
  const styles = {
    success: 'bg-green-100 text-green-800 dark:bg-green-400/10 dark:text-green-300',
    warning: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-400/10 dark:text-yellow-300',
    alert: 'bg-red-100 text-red-800 dark:bg-red-400/10 dark:text-red-300',
  };

  const icons = {
    success: <GrStatusGood className="h-3 w-3" />,
    warning: <IoWarningOutline className="h-3 w-3" />,
    alert: <MdError className="h-3 w-3" />,
  };

  const displayLabel = count === undefined ? label : `${count} ${label}${count > 1 ? 's' : ''}`;

  return (
    <span className={`inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-xs ${styles[variant]}`}>
      {icons[variant]}
      {displayLabel}
    </span>
  );
}

// Risk indicator icon component
function RiskIcon({ level }: { level: RiskLevel }): React.ReactNode {
  switch (level) {
    case 'green':
      return <GrStatusGood className="h-3.5 w-3.5 text-green-600 dark:text-green-300" />;
    case 'yellow':
      return <IoWarningOutline className="h-3.5 w-3.5 text-yellow-600 dark:text-yellow-300" />;
    case 'red':
      return <MdError className="h-3.5 w-3.5 text-red-600 dark:text-red-300" />;
    default:
      return null;
  }
}

// Extracted action buttons component for cleaner code
type ActionButtonsProps = {
  market: Market;
  userPosition: MarketPosition | null;
  onSupplyClick: () => void;
  onWithdrawClick: () => void;
  onBorrowClick: () => void;
  onRepayClick: () => void;
  onLeverageClick: () => void;
};

function ActionButtons({
  market,
  userPosition,
  onSupplyClick,
  onWithdrawClick,
  onBorrowClick,
  onRepayClick,
  onLeverageClick,
}: ActionButtonsProps): React.ReactNode {
  // Compute position states once
  const hasSupply = userPosition !== null && BigInt(userPosition.state.supplyShares) > 0n;
  const hasBorrow = userPosition !== null && BigInt(userPosition.state.borrowShares) > 0n;
  const hasCollateral = userPosition !== null && BigInt(userPosition.state.collateral) > 0n;
  const hasBorrowPosition = hasBorrowSidePosition(userPosition);
  const report = getMarketReportingView(market);
  const leverageActionLabel = hasBorrowPosition ? 'Adjust Leverage' : 'Leverage';

  const supplyTooltip =
    hasSupply && userPosition ? (
      <div className="flex items-center gap-3">
        <TokenIcon
          address={market.loanAsset.address}
          chainId={market.morphoBlue.chain.id}
          symbol={market.loanAsset.symbol}
          width={20}
          height={20}
        />
        <div>
          <p className="text-xs text-secondary">Supplied</p>
          <p className="text-sm font-medium tabular-nums">
            {formatReadable(Number(formatUnits(BigInt(userPosition.state.supplyAssets), report.loanAsset.decimals)))}{' '}
            {market.loanAsset.symbol}
          </p>
        </div>
      </div>
    ) : undefined;

  const borrowTooltip =
    hasBorrowPosition && userPosition ? (
      <div className="space-y-2">
        {hasCollateral && (
          <div className="flex items-center gap-3">
            <TokenIcon
              address={market.collateralAsset.address}
              chainId={market.morphoBlue.chain.id}
              symbol={market.collateralAsset.symbol}
              width={20}
              height={20}
            />
            <div>
              <p className="text-xs text-secondary">Collateral</p>
              <p className="text-sm font-medium tabular-nums">
                {formatReadable(Number(formatUnits(BigInt(userPosition.state.collateral), report.collateralAsset.decimals)))}{' '}
                {market.collateralAsset.symbol}
              </p>
            </div>
          </div>
        )}
        {hasBorrow && (
          <div className="flex items-center gap-3">
            <TokenIcon
              address={market.loanAsset.address}
              chainId={market.morphoBlue.chain.id}
              symbol={market.loanAsset.symbol}
              width={20}
              height={20}
            />
            <div>
              <p className="text-xs text-secondary">Borrowed</p>
              <p className="text-sm font-medium tabular-nums">
                {formatReadable(Number(formatUnits(BigInt(userPosition.state.borrowAssets), report.loanAsset.decimals)))}{' '}
                {market.loanAsset.symbol}
              </p>
            </div>
          </div>
        )}
      </div>
    ) : undefined;

  const borrowDropdownItems = [
    {
      label: 'Repay',
      icon: <LuRefreshCw className="h-4 w-4" />,
      onClick: onRepayClick,
      disabled: !hasBorrow,
    },
    {
      label: leverageActionLabel,
      icon: <TbTrendingUp className="h-4 w-4" />,
      onClick: onLeverageClick,
      disabled: false,
    },
  ];

  return (
    <>
      <SplitActionButton
        label="Supply"
        icon={
          <span className="hidden min-[375px]:inline-flex">
            <BsArrowUpCircle className="h-4 w-4" />
          </span>
        }
        onClick={onSupplyClick}
        indicator={{ show: hasSupply, tooltip: supplyTooltip }}
        dropdownItems={[
          {
            label: 'Withdraw',
            icon: <LuArrowDownToLine className="h-4 w-4" />,
            onClick: onWithdrawClick,
            disabled: !hasSupply,
          },
        ]}
      />

      <SplitActionButton
        label="Borrow"
        icon={
          <span className="hidden min-[375px]:inline-flex">
            <BsArrowDownLeftCircle className="h-4 w-4" />
          </span>
        }
        onClick={onBorrowClick}
        indicator={{ show: hasBorrowPosition, tooltip: borrowTooltip }}
        dropdownItems={borrowDropdownItems}
      />
    </>
  );
}

type MarketHeaderProps = {
  market?: Market | null;
  marketId?: string;
  network: SupportedNetworks;
  userPosition?: MarketPosition | null;
  oraclePrice?: string;
  allWarnings?: WarningWithDetail[];
  checkingRisk?: boolean;
  retryRisk?: () => void;
  onSupplyClick?: () => void;
  onWithdrawClick?: () => void;
  onBorrowClick?: () => void;
  onRepayClick?: () => void;
  accrueInterest?: () => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  isLoading?: boolean;
};

function MarketHeaderSkeleton(): React.ReactNode {
  return (
    <div className="mt-6 mb-6 space-y-4">
      <div className="rounded border border-border bg-surface px-3 py-4 shadow-sm sm:px-6">
        <div className="flex flex-col gap-6 pb-1 lg:flex-row lg:items-center lg:justify-between">
          {/* LEFT: Market Identity skeleton */}
          <div className="flex items-center gap-4">
            <div className="flex -space-x-3">
              <div className="h-10 w-10 animate-pulse rounded-full bg-hovered" />
              <div className="h-10 w-10 animate-pulse rounded-full bg-hovered" />
            </div>
            <div>
              <div className="flex items-center gap-2 pt-4">
                <div className="h-8 w-40 animate-pulse rounded bg-hovered" />
                <div className="h-4 w-4 animate-pulse rounded bg-hovered" />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <div className="h-4 w-20 animate-pulse rounded bg-hovered" />
                <span className="h-1 w-1 rounded-full bg-hovered" />
                <div className="h-4 w-16 animate-pulse rounded bg-hovered" />
                <span className="h-1 w-1 rounded-full bg-hovered" />
                <div className="h-4 w-20 animate-pulse rounded bg-hovered" />
              </div>
            </div>
          </div>

          {/* RIGHT: Stats + Actions skeleton */}
          <div className="flex shrink-0 items-center gap-4 xl:gap-6">
            <div className="hidden items-center gap-4 border-r border-border pr-4 lg:flex xl:gap-6 xl:pr-6">
              <div className="space-y-1.5">
                <div className="h-3 w-20 animate-pulse rounded bg-hovered" />
                <div className="h-6 w-16 animate-pulse rounded bg-hovered" />
              </div>
              <div className="space-y-1.5">
                <div className="h-3 w-20 animate-pulse rounded bg-hovered" />
                <div className="h-6 w-16 animate-pulse rounded bg-hovered" />
              </div>
              <div className="space-y-1.5">
                <div className="h-3 w-14 animate-pulse rounded bg-hovered" />
                <div className="h-6 w-16 animate-pulse rounded bg-hovered" />
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-2">
              <div className="h-8 w-24 animate-pulse rounded bg-hovered" />
              <div className="h-8 w-24 animate-pulse rounded bg-hovered" />
              <div className="h-8 w-6 animate-pulse rounded bg-hovered" />
            </div>
          </div>
        </div>

        {/* Mobile stats row placeholder */}
        <div className="mt-4 grid grid-cols-3 gap-4 border-t border-border pt-4 lg:hidden">
          <div className="space-y-1.5">
            <div className="h-3 w-16 animate-pulse rounded bg-hovered" />
            <div className="h-4 w-20 animate-pulse rounded bg-hovered" />
          </div>
          <div className="space-y-1.5">
            <div className="h-3 w-16 animate-pulse rounded bg-hovered" />
            <div className="h-4 w-20 animate-pulse rounded bg-hovered" />
          </div>
          <div className="space-y-1.5">
            <div className="h-3 w-14 animate-pulse rounded bg-hovered" />
            <div className="h-4 w-20 animate-pulse rounded bg-hovered" />
          </div>
        </div>

        {/* Advanced details row placeholder */}
        <div className="mt-4 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <div className="h-5 w-40 animate-pulse rounded bg-hovered" />
            <div className="h-4 w-24 animate-pulse rounded bg-hovered" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function MarketHeader({
  market,
  marketId,
  network,
  userPosition = null,
  oraclePrice,
  allWarnings = [],
  checkingRisk,
  retryRisk,
  onSupplyClick = () => {},
  onWithdrawClick = () => {},
  onBorrowClick = () => {},
  onRepayClick = () => {},
  accrueInterest = () => {},
  onRefresh,
  isRefreshing = false,
  isLoading = false,
}: MarketHeaderProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isBlacklistModalOpen, setIsBlacklistModalOpen] = useState(false);
  const { open: openModal } = useModal();
  const { short: rateLabel } = useRateLabel();
  const { showDeveloperOptions } = useAppSettings();
  const { starredMarkets, starMarket, unstarMarket } = useMarketPreferences();
  const { isCustomBlacklisted, addBlacklistedMarket } = useBlacklistedMarkets();
  const toast = useStyledToast();
  const networkImg = getNetworkImg(network);
  const discoveryKey = market ? getMarketDiscoveryKey(market.morphoBlue.chain.id, market.uniqueKey) : null;
  const {
    flagsByMarket,
    categoriesByMarket,
    data: discoveryFlagsResponse,
  } = useMarketDiscoveryFlagsMap({
    enabled: Boolean(market),
    defer: true,
  });
  const discoveryItems = useMemo(() => {
    if (!discoveryKey || !discoveryFlagsResponse?.flags) {
      return [];
    }

    return getDiscoveryItems(flagsByMarket.get(discoveryKey) ?? [], categoriesByMarket.get(discoveryKey));
  }, [categoriesByMarket, discoveryFlagsResponse?.flags, discoveryKey, flagsByMarket]);

  if (isLoading || !market) {
    return <MarketHeaderSkeleton />;
  }

  const isStarred = starredMarkets.includes(market.uniqueKey);
  const isPersonallyBlacklisted = isCustomBlacklisted(market.uniqueKey);
  const resolvedMarketId = marketId ?? market.uniqueKey;
  const oracleIssue = getConfirmedOracleIssue(market.morphoBlue.chain.id, market.uniqueKey);
  const oracleDisplay = oracleIssue?.oracleStatus ?? Number(oraclePrice ?? '0').toFixed(2);

  const handleToggleStar = () => {
    if (isStarred) {
      unstarMarket(market.uniqueKey);
      toast.success('Market unstarred', 'Removed from favorites');
    } else {
      starMarket(market.uniqueKey);
      toast.success('Market starred', 'Added to favorites');
    }
  };

  const handleConfirmBlacklist = () => {
    addBlacklistedMarket(market.uniqueKey, market.morphoBlue.chain.id);
  };

  const handleOpenLeverage = () => {
    openModal('leverage', {
      market,
      position: userPosition ?? undefined,
      intent: hasBorrowSidePosition(userPosition) ? 'adjust' : undefined,
    });
  };

  const handleCopyMarketId = async () => {
    try {
      await navigator.clipboard.writeText(resolvedMarketId);
      toast.success('Market ID copied', `${resolvedMarketId.slice(0, 10)}...${resolvedMarketId.slice(-6)}`);
    } catch {
      // Clipboard API not available
    }
  };

  const formattedLltv = `${formatUnits(BigInt(market.lltv), 16)}%`;

  // Filter warnings by category
  const assetWarnings = allWarnings.filter((w) => w.category === WarningCategory.asset);
  const oracleWarnings = allWarnings.filter((w) => w.category === WarningCategory.oracle);
  const prominentWarnings = allWarnings.filter((w) => w.code === ORACLE_RISK_WARNING_CODE || w.code === 'blacklisted_market_asset');
  const otherOracleWarnings = oracleWarnings.filter((w) => w.code !== ORACLE_RISK_WARNING_CODE);
  const globalWarnings = allWarnings.filter((w) => w.category === WarningCategory.debt || w.category === WarningCategory.general);

  // Compute risk levels for each category
  const assetRiskLevel = getRiskLevel(assetWarnings);
  const oracleRiskLevel = getRiskLevel(oracleWarnings);
  const globalRiskLevel = getRiskLevel(globalWarnings);
  const { alertCount, warningCount } = countWarningsByLevel(allWarnings);

  // Render summary badges based on warning counts
  const renderSummaryBadges = (): React.ReactNode => {
    if (allWarnings.length === 0) {
      if (checkingRisk) return <span className="text-xs text-secondary">Checking risks…</span>;
      if (retryRisk) return null;
      return (
        <StatusBadge
          variant="success"
          label="All Checks Passed"
        />
      );
    }

    if (alertCount > 0 && warningCount > 0) {
      return (
        <span className="inline-flex items-center gap-2 text-xs">
          <StatusBadge
            variant="warning"
            count={warningCount}
            label="Warning"
          />
          <StatusBadge
            variant="alert"
            count={alertCount}
            label="Alert"
          />
        </span>
      );
    }

    if (alertCount > 0) {
      return (
        <StatusBadge
          variant="alert"
          count={alertCount}
          label="Alert"
        />
      );
    }

    return (
      <StatusBadge
        variant="warning"
        count={warningCount}
        label="Warning"
      />
    );
  };

  return (
    <div className="mt-6 mb-6 space-y-4">
      <WarningBlock
        warnings={prominentWarnings}
        riskLevel={getRiskLevel(prominentWarnings)}
      />
      {/* Main Header */}
      <div className="rounded border border-border bg-surface px-3 py-4 shadow-sm sm:px-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          {/* LEFT: Market Identity */}
          <div className="flex items-center gap-4">
            {/* Overlapping token icons */}
            <div className="flex -space-x-3">
              <TokenIcon
                address={market.loanAsset.address}
                chainId={market.morphoBlue.chain.id}
                symbol={market.loanAsset.symbol}
                width={40}
                height={40}
              />
              <div className="rounded-full bg-surface">
                <TokenIcon
                  address={market.collateralAsset.address}
                  chainId={market.morphoBlue.chain.id}
                  symbol={market.collateralAsset.symbol}
                  width={40}
                  height={40}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2 pt-4 text-2xl [overflow-wrap:anywhere]">
                {market.loanAsset.symbol}/{market.collateralAsset.symbol}
                <button
                  type="button"
                  onClick={handleCopyMarketId}
                  className="text-secondary transition-colors hover:text-primary"
                >
                  <LuCopy className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary">
                {networkImg && (
                  <div className="flex items-center gap-1">
                    <Image
                      src={networkImg}
                      alt={network.toString()}
                      width={14}
                      height={14}
                    />
                    <span>{getNetworkName(network)}</span>
                  </div>
                )}
                <span className="text-border">·</span>
                <span>LLTV {formattedLltv}</span>
                <span className="text-border">·</span>
                <span>{getIRMTitle(market.irmAddress)}</span>
              </div>
            </div>
          </div>

          {/* RIGHT: Stats + Actions */}
          <div className="flex shrink-0 items-center gap-4 xl:gap-6">
            {/* Key Stats - Hidden on small screens */}
            <div className="hidden items-center gap-4 border-r border-border pr-4 lg:flex xl:gap-6 xl:pr-6">
              <div>
                <p className="text-xs uppercase tracking-wider text-secondary">Supply {rateLabel}</p>
                <div className="tabular-nums text-lg">
                  <APYCell
                    showCampaignDetails
                    market={market}
                    mode="supply"
                  />
                </div>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wider text-secondary">Borrow {rateLabel}</p>
                <div className="tabular-nums text-lg">
                  <APYCell
                    showCampaignDetails
                    market={market}
                    mode="borrow"
                  />
                </div>
              </div>
              <div>
                <Tooltip
                  content={
                    <TooltipContent
                      title="Oracle Price"
                      detail={
                        oracleIssue
                          ? oracleIssue.description
                          : `1 ${market.collateralAsset.symbol} = ${Number(oraclePrice ?? '0').toPrecision(6)} ${market.loanAsset.symbol}`
                      }
                    />
                  }
                >
                  <div className="cursor-help">
                    <p className="text-xs uppercase tracking-wider text-secondary">Oracle</p>
                    <p className="tabular-nums text-lg">{oracleDisplay}</p>
                  </div>
                </Tooltip>
              </div>
            </div>

            {/* Action Buttons + Dropdown */}
            <div className="flex items-center gap-1 sm:gap-2">
              <ActionButtons
                market={market}
                userPosition={userPosition}
                onSupplyClick={onSupplyClick}
                onWithdrawClick={onWithdrawClick}
                onBorrowClick={onBorrowClick}
                onRepayClick={onRepayClick}
                onLeverageClick={handleOpenLeverage}
              />

              <Tooltip content="Refresh market rates">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label="Refresh market"
                  onClick={onRefresh}
                  disabled={isRefreshing}
                >
                  <RefetchIcon isLoading={isRefreshing} />
                </Button>
              </Tooltip>

              {/* Advanced Options Dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-6 min-w-0"
                    aria-label="More market actions"
                  >
                    <IoEllipsisVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={handleToggleStar}
                    startContent={isStarred ? <GoStarFill className="h-4 w-4 text-yellow-500" /> : <GoStar className="h-4 w-4" />}
                  >
                    {isStarred ? 'Unstar' : 'Star'}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setIsBlacklistModalOpen(true)}
                    startContent={<AiOutlineStop className="h-4 w-4" />}
                    disabled={isPersonallyBlacklisted}
                  >
                    {isPersonallyBlacklisted ? 'Blacklisted' : 'Blacklist'}
                  </DropdownMenuItem>
                  {showDeveloperOptions && (
                    <DropdownMenuItem
                      onClick={accrueInterest}
                      startContent={<BsFillLightningFill className="h-4 w-4" />}
                    >
                      Accrue Interest
                    </DropdownMenuItem>
                  )}
                  {supportsMorphoAppLinks(network) && (
                    <DropdownMenuItem
                      onClick={() => window.open(getMarketURL(resolvedMarketId, network), '_blank')}
                      startContent={<FiExternalLink className="h-4 w-4" />}
                    >
                      View on Morpho
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        {/* Mobile Stats Row - Visible only on small screens */}
        <div className="mt-4 grid grid-cols-3 gap-4 border-t border-border pt-4 lg:hidden">
          <div>
            <p className="text-xs text-secondary">Supply {rateLabel}</p>
            <div className="tabular-nums">
              <APYCell
                showCampaignDetails
                market={market}
                mode="supply"
              />
            </div>
          </div>
          <div>
            <p className="text-xs text-secondary">Borrow {rateLabel}</p>
            <div className="tabular-nums">
              <APYCell
                showCampaignDetails
                market={market}
                mode="borrow"
              />
            </div>
          </div>
          <div>
            <p className="text-xs text-secondary">Oracle</p>
            <p className="tabular-nums">{oracleDisplay}</p>
          </div>
        </div>

        {/* Advanced Details - Expandable */}
        <div className="mt-4 border-t border-border pt-4">
          <div className="flex w-full flex-wrap items-center justify-between gap-3 text-sm text-secondary">
            <div className="flex flex-wrap items-center gap-2">
              <DiscoverySummaryBadges items={discoveryItems} />
              {renderSummaryBadges()}
              {retryRisk && (
                <button
                  type="button"
                  className="text-xs text-secondary hover:text-primary"
                  onClick={() => void retryRisk()}
                >
                  Morpho risk checks unavailable · Retry
                </button>
              )}
            </div>
            <button
              type="button"
              className="ml-auto flex cursor-pointer items-center gap-2 hover:text-primary"
              onClick={() => setIsExpanded(!isExpanded)}
              aria-expanded={isExpanded}
            >
              <span>Advanced Details</span>
              <ChevronDownIcon className={`h-4 w-4 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
            </button>
          </div>

          <AnimatePresence>
            {isExpanded && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeInOut' }}
                className="overflow-hidden"
              >
                <div className="pt-4 space-y-4">
                  <DiscoveryInfoBlock items={discoveryItems} />

                  {/* Global Warnings (debt + general) at top */}
                  <WarningBlock
                    warnings={globalWarnings}
                    riskLevel={globalRiskLevel}
                  />

                  {/* Two-column grid */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    {/* LEFT: Market Configuration */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs uppercase tracking-wider text-secondary">Market Configuration</h4>
                        <RiskIcon level={assetRiskLevel} />
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-secondary">Loan:</span>
                          <AddressIdentity
                            address={market.loanAsset.address}
                            chainId={market.morphoBlue.chain.id}
                            label={market.loanAsset.symbol}
                            isToken
                            tokenSymbol={market.loanAsset.symbol}
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-secondary">Collateral:</span>
                          <AddressIdentity
                            address={market.collateralAsset.address}
                            chainId={market.morphoBlue.chain.id}
                            label={market.collateralAsset.symbol}
                            isToken
                            tokenSymbol={market.collateralAsset.symbol}
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-secondary">IRM:</span>
                          <AddressIdentity
                            address={market.irmAddress}
                            chainId={market.morphoBlue.chain.id}
                            label={getIRMTitle(market.irmAddress)}
                          />
                        </div>
                      </div>

                      {/* Asset warnings */}
                      <WarningBlock
                        warnings={assetWarnings}
                        riskLevel={assetRiskLevel}
                      />
                    </div>

                    {/* RIGHT: Oracle */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs uppercase tracking-wider text-secondary">Oracle</h4>
                        <RiskIcon level={oracleRiskLevel} />
                      </div>

                      <OracleTypeInfo
                        oracleAddress={market.oracleAddress}
                        chainId={market.morphoBlue.chain.id}
                        useBadge
                        variant="detail"
                      />

                      {/* Oracle warnings */}
                      <WarningBlock
                        warnings={otherOracleWarnings}
                        riskLevel={getRiskLevel(otherOracleWarnings)}
                      />
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <BlacklistConfirmationModal
        isOpen={isBlacklistModalOpen}
        onOpenChange={setIsBlacklistModalOpen}
        onConfirm={handleConfirmBlacklist}
        market={market}
      />
    </div>
  );
}

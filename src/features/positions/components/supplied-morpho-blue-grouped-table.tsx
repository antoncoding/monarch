import { getPositionLoanDecimals, getGroupReportingDecimals } from '@/utils/markets';
import { Fragment, useMemo, useState } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { IconSwitch } from '@/components/ui/icon-switch';
import { FilterRow, FilterSection } from '@/components/ui/filter-components';
import { ClockIcon, MixerHorizontalIcon } from '@radix-ui/react-icons';
import { RefetchIcon } from '@/components/ui/refetch-icon';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import { PulseLoader } from 'react-spinners';
import { useRouter } from 'next/navigation';
import { useConnection } from 'wagmi';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { TbArrowsRightLeft } from 'react-icons/tb';
import { Badge } from '@/components/ui/badge';
import { TokenIcon } from '@/components/shared/token-icon';
import { NetworkIcon } from '@/components/shared/network-icon';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { TableContainerWithHeader } from '@/components/common/table-container-with-header';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/components/common/Modal';
import { useDisclosure } from '@/hooks/useDisclosure';
import { useResolvedTimeZone } from '@/hooks/useResolvedTimeZone';
import { CURRENT_POSITIONS_SETTINGS_VERSION, usePositionsPreferences } from '@/stores/usePositionsPreferences';
import { usePositionsFilters } from '@/stores/usePositionsFilters';
import { useAppSettings } from '@/stores/useAppSettings';
import { useModalStore } from '@/stores/useModalStore';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useStyledToast } from '@/hooks/useStyledToast';
import { formatReadable, formatReadableTokenAmount } from '@/utils/balance';
import { computeAssetUsdValue, formatUsdValueDisplay } from '@/utils/assetDisplay';
import { formatTokenAmountPreview } from '@/utils/token-amount-format';
import { formatDateTimeInTimeZone } from '@/utils/timezone';
import { getNetworkImg } from '@/utils/networks';
import {
  getGroupedEarnings,
  groupPositionsByLoanAsset,
  hasActiveSupplyPosition,
  hasSupplyPositionHistory,
  processCollaterals,
} from '@/utils/positions';
import { convertApyToApr } from '@/utils/rateMath';
import { usePortfolioPrices } from '@/hooks/usePortfolioValue';
import { useMerklCampaignsQuery } from '@/hooks/queries/useMerklCampaignsQuery';
import { isCampaignForMarket } from '@/hooks/useMarketCampaigns';
import { getTokenPriceKey } from '@/data-sources/morpho-api/prices';
import {
  APYCell,
  APYBreakdownTooltip,
  filterCampaignsByMode,
  getDisplayRewardRate,
} from '@/features/markets/components/apy-breakdown-tooltip';
import { MarketIdentity, MarketIdentityFocus, MarketIdentityMode } from '@/features/markets/components/market-identity';
import { MarketRiskIndicators } from '@/features/markets/components/market-risk-indicators';
import { PositionActionsDropdown } from './position-actions-dropdown';
import { SuppliedMarketPositionActionsDropdown } from './supplied-market-position-actions-dropdown';
import { SuppliedMarketsDetail } from './supplied-markets-detail';
import { CollateralIconsDisplay } from './collateral-icons-display';
import { EarningsPeriodRange, getPositionsPeriodShortLabel } from './positions-period-settings';
import { RiArrowRightLine, RiSparklingFill } from 'react-icons/ri';
import type { GroupedPosition, MarketPositionWithEarnings } from '@/utils/types';
import type { SimplifiedCampaign } from '@/utils/merklTypes';
import type { PositionSnapshot } from '@/utils/positions';
import type { Address } from 'viem';
import { PositionAccountCell } from './position-account-cell';

type AccountMarketPosition = MarketPositionWithEarnings & { account?: Address };

type SuppliedMorphoBlueGroupedTableProps = {
  account: string;
  positions: AccountMarketPosition[];
  refetch: (onSuccess?: () => void) => Promise<void>;
  isRefetching: boolean;
  isEarningsLoading: boolean;
  isInterestLoading: boolean;
  actualBlockData: Record<number, { block: number; timestamp: number }>;
  snapshotsByChain: Record<number, Map<string, PositionSnapshot>>;
  earningsRangesByChain: Record<number, { endTimestamp: number }>;
  endSnapshotsByChain?: Record<number, Map<string, PositionSnapshot>>;
  endSnapshotsByAccount?: Record<string, Record<number, Map<string, PositionSnapshot>>>;
  snapshotsByAccount?: Record<string, Record<number, Map<string, PositionSnapshot>>>;
  showAccount?: boolean;
};

type SuppliedMarketPositionsTableProps = {
  positions: AccountMarketPosition[];
  endTimestamps: Record<number, number>;
  isInterestLoading: boolean;
  periodLabel: string;
  rateLabel: string;
  hideEmptyPositions: boolean;
  isEarningsLoading: boolean;
  account: Address;
  connectedAddress?: Address;
  showAccount: boolean;
  showEarningsInUsd: boolean;
  isAprDisplay: boolean;
  prices: Map<string, number>;
  refetch: (onSuccess?: () => void) => Promise<void>;
  actualBlockData: Record<number, { block: number; timestamp: number }>;
};

function FirstDayHint() {
  const timeZone = useResolvedTimeZone();
  const nextDay = new Date((Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000);
  const setPeriod = usePositionsFilters((s) => s.setPeriod);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="When will my earnings and rate appear?"
          className="inline-flex h-8 items-center gap-1 rounded px-2 text-secondary hover:text-primary focus-visible:ring-2"
          onClick={(event) => event.stopPropagation()}
        >
          <span aria-hidden>—</span>
          <ClockIcon aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        collisionPadding={24}
        className="max-w-[calc(100vw-24px)] text-sm"
        aria-label="First day of earnings"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="font-medium">Your deposit is active</p>
        <p className="my-2 text-secondary">
          You supplied during the current UTC day. Check back after {formatDateTimeInTimeZone(nextDay, timeZone)} for your daily earnings
          and annualized rate.
        </p>
        <Button
          size="xs"
          variant="surface"
          onClick={() => setPeriod('day')}
        >
          View last 24 hours
        </Button>
      </PopoverContent>
    </Popover>
  );
}

type InterestAccruedDisplayProps = {
  earnings: bigint;
  awaitingFirstDay?: boolean;
  assetDecimals: number;
  assetSymbol: string;
  assetAddress: string;
  chainId: number;
  isEarningsLoading: boolean;
  showEarningsInUsd: boolean;
  prices: Map<string, number>;
  periodEnd?: number;
  blockData?: { block: number; timestamp: number };
};

function InterestAccruedDisplay({
  earnings,
  awaitingFirstDay,
  assetDecimals,
  assetSymbol,
  assetAddress,
  chainId,
  isEarningsLoading,
  showEarningsInUsd,
  prices,
  blockData,
  periodEnd,
}: InterestAccruedDisplayProps) {
  if (isEarningsLoading) {
    return (
      <div className="flex items-center justify-center">
        <PulseLoader
          size={4}
          color="#f45f2d"
          margin={3}
        />
      </div>
    );
  }

  if (awaitingFirstDay) return <FirstDayHint />;
  if (earnings === 0n) {
    return <span className="font-medium">-</span>;
  }

  const earningsPreview = formatTokenAmountPreview(earnings, assetDecimals);
  const tokenAmount = `${earningsPreview.compact} ${assetSymbol}`;

  return (
    <Tooltip
      className="px-3 py-2.5"
      content={
        <TooltipContent
          title={`${earningsPreview.full} ${assetSymbol}`}
          secondaryDetail={
            blockData ? (
              <EarningsPeriodRange
                startTimestamp={blockData.timestamp}
                endTimestamp={periodEnd ?? Date.now() / 1000}
              />
            ) : (
              'Loading timestamp data...'
            )
          }
        />
      }
    >
      <div className="cursor-help">
        {(() => {
          const priceKey = getTokenPriceKey(assetAddress, chainId);
          const price = prices.get(priceKey);
          const usdValue = computeAssetUsdValue(earnings, assetDecimals, price ?? null);
          const usdDisplay = usdValue == null ? null : formatUsdValueDisplay(usdValue);

          if (showEarningsInUsd && usdDisplay !== null) {
            return (
              <div className="flex flex-col items-center gap-0 font-medium">
                <span>{usdDisplay.display}</span>
                <span className="font-normal opacity-70">{tokenAmount}</span>
              </div>
            );
          }

          return <div className="flex justify-center font-medium">{tokenAmount}</div>;
        })()}
      </div>
    </Tooltip>
  );
}

function NewSettingBadge() {
  return (
    <Badge
      variant="default"
      className="gap-1 bg-yellow-500/15 px-1.5 py-0.5 text-[10px] text-yellow-600 dark:text-yellow-400"
    >
      <RiSparklingFill className="h-3 w-3" />
      New
    </Badge>
  );
}

function GroupedSupplyRateCell({
  groupedPosition,
  isAprDisplay,
  showFullRewardAPY,
}: {
  groupedPosition: GroupedPosition;
  isAprDisplay: boolean;
  showFullRewardAPY: boolean;
}) {
  const { campaigns } = useMerklCampaignsQuery();
  const baseRate = (isAprDisplay ? convertApyToApr(groupedPosition.totalWeightedApy) : groupedPosition.totalWeightedApy) * 100;
  const rewardCampaigns = useMemo(() => {
    if (groupedPosition.totalSupply <= 0) return [];

    // Each campaign contributes only in proportion to the balance supplied to its market.
    const weightedCampaigns: SimplifiedCampaign[] = [];

    for (const position of groupedPosition.markets) {
      const suppliedAmount = Number(position.state.supplyAssets) / 10 ** getPositionLoanDecimals(position.market);
      if (suppliedAmount <= 0) continue;

      const market = position.market;
      const activeCampaigns = campaigns.filter(
        (campaign) =>
          campaign.isActive &&
          isCampaignForMarket(campaign, {
            marketId: market.uniqueKey,
            loanTokenAddress: market.loanAsset.address,
            chainId: market.morphoBlue.chain.id,
            whitelisted: market.whitelisted,
          }),
      );
      const weight = suppliedAmount / groupedPosition.totalSupply;

      for (const campaign of filterCampaignsByMode(activeCampaigns, 'supply')) {
        const weightedRate = getDisplayRewardRate(campaign.apr, isAprDisplay) * weight;
        weightedCampaigns.push({
          ...campaign,
          campaignId: `${market.uniqueKey}:${campaign.campaignId}`,
          apr: isAprDisplay ? weightedRate : convertApyToApr(weightedRate / 100) * 100,
        });
      }
    }

    return weightedCampaigns;
  }, [campaigns, groupedPosition, isAprDisplay]);
  const rewardRate = rewardCampaigns.reduce((sum, campaign) => sum + getDisplayRewardRate(campaign.apr, isAprDisplay), 0);
  const showRewardsInline = showFullRewardAPY && rewardCampaigns.length > 0;
  const displayRate = showRewardsInline ? baseRate + rewardRate : baseRate;
  const rateDisplay = (
    <span className="inline-flex items-center gap-1">
      <span>{formatReadable(displayRate)}%</span>
      {showRewardsInline && (
        <RiSparklingFill
          className="h-3 w-3"
          color="var(--palette-orange)"
        />
      )}
    </span>
  );

  if (rewardCampaigns.length === 0) return rateDisplay;

  return (
    <APYBreakdownTooltip
      baseAPY={groupedPosition.totalWeightedApy * 100}
      activeCampaigns={rewardCampaigns}
    >
      <button
        type="button"
        className="inline-flex cursor-help items-center rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70"
        aria-label="Show weighted supply rate breakdown"
        onClick={(event) => event.stopPropagation()}
      >
        {rateDisplay}
      </button>
    </APYBreakdownTooltip>
  );
}

function SuppliedMarketPositionsTable({
  positions,
  periodLabel,
  endTimestamps,
  isInterestLoading,
  rateLabel,
  hideEmptyPositions,
  isEarningsLoading,
  account,
  connectedAddress,
  showAccount,
  showEarningsInUsd,
  isAprDisplay,
  prices,
  refetch,
  actualBlockData,
}: SuppliedMarketPositionsTableProps) {
  return (
    <Table className="responsive w-full min-w-[960px] table-fixed">
      <TableHeader>
        <TableRow className="w-full justify-center text-secondary">
          <TableHead className="w-16">Network</TableHead>
          {showAccount && <TableHead className="w-16">Account</TableHead>}
          <TableHead className="w-[30%]">Market</TableHead>
          <TableHead className="w-40">Size</TableHead>
          <TableHead>{rateLabel} (now)</TableHead>
          <TableHead>
            {rateLabel} ({periodLabel})
          </TableHead>
          <TableHead>Interest Accrued ({periodLabel})</TableHead>
          <TableHead>Risk Tiers</TableHead>
          <TableHead className="w-20">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="text-sm">
        {positions.length === 0 && (
          <TableRow>
            <TableCell
              colSpan={8 + (showAccount ? 1 : 0)}
              className="py-8 text-center text-secondary"
            >
              {hideEmptyPositions ? 'Empty supply positions are hidden.' : 'You have no supply positions.'}
            </TableCell>
          </TableRow>
        )}
        {positions.map((position) => {
          const rowAccount = position.account ?? account;
          const isOwner = !!connectedAddress && rowAccount.toLowerCase() === connectedAddress.toLowerCase();
          const chainId = position.market.morphoBlue.chain.id;
          const rowKey = `${rowAccount}-${position.market.uniqueKey}-${chainId}`;
          const hasActiveSupply = hasActiveSupplyPosition(position);
          const suppliedAmount = Number(position.state.supplyAssets) / 10 ** getPositionLoanDecimals(position.market);
          const earned = BigInt(position.earned ?? '0');

          return (
            <TableRow
              key={rowKey}
              className="hover:bg-gray-50"
            >
              <TableCell className="w-16">
                <div className="flex items-center justify-center">
                  <NetworkIcon
                    networkId={chainId}
                    size={20}
                  />
                </div>
              </TableCell>

              {showAccount && (
                <PositionAccountCell
                  account={rowAccount}
                  chainId={chainId}
                />
              )}

              <TableCell data-label="Market">
                <MarketIdentity
                  market={position.market}
                  mode={MarketIdentityMode.Focused}
                  focus={MarketIdentityFocus.Collateral}
                  chainId={chainId}
                  showId
                  showOracle
                  showLltv
                />
              </TableCell>

              <TableCell data-label="Size">
                <div className="flex items-center justify-center gap-2">
                  <span className={`font-medium ${hasActiveSupply ? '' : 'text-secondary'}`}>
                    {formatReadableTokenAmount(suppliedAmount)}
                  </span>
                  <span>{position.market.loanAsset.symbol}</span>
                  <TokenIcon
                    address={position.market.loanAsset.address}
                    chainId={chainId}
                    symbol={position.market.loanAsset.symbol}
                    width={16}
                    height={16}
                  />
                </div>
              </TableCell>

              <TableCell data-label={`${rateLabel} (now)`}>
                <div className="flex items-center justify-center font-medium">
                  <APYCell market={position.market} />
                </div>
              </TableCell>

              <TableCell data-label={`${rateLabel} (${periodLabel})`}>
                <div className="flex items-center justify-center">
                  {isEarningsLoading ? (
                    <PulseLoader
                      size={4}
                      color="#f45f2d"
                      margin={3}
                    />
                  ) : position.awaitingFirstDay ? (
                    <FirstDayHint />
                  ) : position.effectiveTime === 0 ? (
                    <span className="font-medium text-secondary">-</span>
                  ) : (
                    <Tooltip
                      content={
                        <TooltipContent
                          title={`Historical ${rateLabel}`}
                          detail={`Annualized yield from this market position for ${periodLabel}.`}
                        />
                      }
                    >
                      <span className="cursor-help font-medium">
                        {formatReadable((isAprDisplay ? convertApyToApr(position.actualApy) : position.actualApy) * 100)}%
                      </span>
                    </Tooltip>
                  )}
                </div>
              </TableCell>

              <TableCell data-label={`Interest Accrued (${periodLabel})`}>
                <div className="flex items-center justify-center gap-2">
                  <InterestAccruedDisplay
                    earnings={earned}
                    awaitingFirstDay={position.awaitingFirstDay}
                    assetDecimals={getPositionLoanDecimals(position.market)}
                    assetSymbol={position.market.loanAsset.symbol}
                    assetAddress={position.market.loanAsset.address}
                    chainId={chainId}
                    isEarningsLoading={isInterestLoading}
                    showEarningsInUsd={showEarningsInUsd}
                    prices={prices}
                    periodEnd={endTimestamps[chainId]}
                    blockData={actualBlockData[chainId]}
                  />
                </div>
              </TableCell>

              <TableCell
                data-label="Risk Tiers"
                className="text-center align-middle"
              >
                <MarketRiskIndicators
                  market={position.market}
                  mode="complex"
                />
              </TableCell>

              <TableCell
                data-label="Actions"
                className="justify-center px-4 py-3"
              >
                <div className="flex items-center justify-center">
                  <SuppliedMarketPositionActionsDropdown
                    position={position}
                    isOwner={isOwner}
                    isActiveSupply={hasActiveSupply}
                    refetch={refetch}
                  />
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function SuppliedMorphoBlueGroupedTable({
  account,
  positions,
  refetch,
  isRefetching,
  isEarningsLoading,
  actualBlockData,
  snapshotsByChain,
  isInterestLoading,
  snapshotsByAccount,
  earningsRangesByChain,
  endSnapshotsByAccount,
  endSnapshotsByChain,
  showAccount = false,
}: SuppliedMorphoBlueGroupedTableProps) {
  const { address } = useConnection();
  const period = usePositionsFilters((s) => s.period);

  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const {
    showEarningsInUsd,
    setShowEarningsInUsd,
    hideClosedPositions,
    setHideClosedPositions,
    suppliedPositionsViewMode,
    setSuppliedPositionsViewMode,
    positionsSettingsSeenVersion,
    markPositionsSettingsSeen,
  } = usePositionsPreferences();
  const { isOpen: isSettingsOpen, onOpen: onSettingsOpen, onOpenChange: onSettingsOpenChange } = useDisclosure();
  const { isAprDisplay, showFullRewardAPY } = useAppSettings();
  const { short: rateLabel } = useRateLabel();
  const { open: openModal } = useModalStore();
  const router = useRouter();

  const toast = useStyledToast();

  const selectedPeriodLabel = getPositionsPeriodShortLabel(period);

  const endTimestamps = useMemo(
    () => Object.fromEntries(Object.entries(earningsRangesByChain).map(([id, range]) => [id, range.endTimestamp])),
    [earningsRangesByChain],
  );
  const supplyPositions = useMemo(() => positions.filter(hasSupplyPositionHistory), [positions]);
  const visiblePositions = useMemo(
    () => (hideClosedPositions ? supplyPositions.filter(hasActiveSupplyPosition) : supplyPositions),
    [supplyPositions, hideClosedPositions],
  );
  const processedPositions = useMemo(() => {
    const positionsByAccount = new Map<string, { account: Address; positions: AccountMarketPosition[] }>();
    for (const position of visiblePositions) {
      const owner = (position.account ?? account) as Address;
      const key = owner.toLowerCase();
      const group = positionsByAccount.get(key) ?? { account: owner, positions: [] };
      group.positions.push(position);
      positionsByAccount.set(key, group);
    }

    return Array.from(positionsByAccount.values()).flatMap(({ account: owner, positions: ownerPositions }) =>
      processCollaterals(groupPositionsByLoanAsset(ownerPositions, actualBlockData, endTimestamps)).map((position) => ({
        ...position,
        account: owner,
      })),
    );
  }, [account, actualBlockData, visiblePositions, endTimestamps]);
  const marketPositions = useMemo(
    () =>
      [...visiblePositions].sort((a, b) => {
        const aActive = hasActiveSupplyPosition(a);
        const bActive = hasActiveSupplyPosition(b);
        if (aActive !== bActive) {
          return bActive ? 1 : -1;
        }

        const aSupply = Number(a.state.supplyAssets) / 10 ** getPositionLoanDecimals(a.market);
        const bSupply = Number(b.state.supplyAssets) / 10 ** getPositionLoanDecimals(b.market);
        if (aSupply !== bSupply) {
          return bSupply - aSupply;
        }

        return (b.market.state.supplyApy ?? 0) - (a.market.state.supplyApy ?? 0);
      }),
    [visiblePositions],
  );

  const { prices } = usePortfolioPrices(showEarningsInUsd ? visiblePositions : []);

  const toggleRow = (rowKey: string) => {
    setExpandedRows((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(rowKey)) {
        newSet.delete(rowKey);
      } else {
        newSet.add(rowKey);
      }
      return newSet;
    });
  };

  const handleManualRefresh = () => {
    refetch(() =>
      toast.info('Data updated', 'Position data updated', {
        icon: <span>🚀</span>,
      }),
    );
  };

  const handleSettingsOpen = () => {
    onSettingsOpen();
  };

  const hasNewSettings = positionsSettingsSeenVersion < CURRENT_POSITIONS_SETTINGS_VERSION;

  const handleSettingsOpenChange = (open: boolean) => {
    if (!open && hasNewSettings) {
      markPositionsSettingsSeen();
    }
    onSettingsOpenChange(open);
  };

  const handleGroupPositionsChange = (groupPositions: boolean) => {
    setSuppliedPositionsViewMode(groupPositions ? 'grouped' : 'market');
  };

  // Header actions (refresh, settings)
  const headerActions = (
    <>
      <Tooltip
        content={
          <TooltipContent
            title="Refresh"
            detail="Fetch latest position data"
          />
        }
      >
        <span>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleManualRefresh}
            disabled={isRefetching}
            className="text-secondary min-w-0 px-2"
          >
            <RefetchIcon isLoading={isRefetching} />
          </Button>
        </span>
      </Tooltip>
      <Tooltip
        content={
          <TooltipContent
            title="View settings"
            detail="Configure Market Supplies display options"
          />
        }
      >
        <Button
          variant="ghost"
          size="sm"
          className="relative text-secondary min-w-0 px-2"
          onClick={handleSettingsOpen}
          aria-label={hasNewSettings ? 'Market Supplies view settings with new options' : 'Market Supplies view settings'}
        >
          <MixerHorizontalIcon className="h-3.5 w-3.5" />
          {hasNewSettings && (
            <span
              aria-hidden="true"
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--palette-orange)] ring-2 ring-[var(--color-background-secondary)]"
            />
          )}
        </Button>
      </Tooltip>
    </>
  );

  return (
    <div className="space-y-6 overflow-x-auto">
      <TableContainerWithHeader
        title="Market Supplies"
        actions={headerActions}
      >
        {suppliedPositionsViewMode === 'grouped' ? (
          <Table className="responsive w-full min-w-[640px]">
            <TableHeader>
              <TableRow className="w-full justify-center text-secondary">
                <TableHead className="w-10">Network</TableHead>
                {showAccount && <TableHead className="w-16">Account</TableHead>}
                <TableHead>Size</TableHead>
                <TableHead>{rateLabel} (now)</TableHead>
                <TableHead>
                  {rateLabel} ({selectedPeriodLabel})
                </TableHead>
                <TableHead>Interest Accrued ({selectedPeriodLabel})</TableHead>
                <TableHead>Collateral</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-sm">
              {processedPositions.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={7 + (showAccount ? 1 : 0)}
                    className="py-8 text-center text-secondary"
                  >
                    {hideClosedPositions ? 'Empty supply positions are hidden.' : 'You have no supply positions.'}
                  </TableCell>
                </TableRow>
              )}
              {processedPositions.map((groupedPosition) => {
                const rowAccount = groupedPosition.account;
                const isOwner = !!address && rowAccount.toLowerCase() === address.toLowerCase();
                const rowKey = `${rowAccount}-${groupedPosition.loanAssetAddress}-${groupedPosition.chainId}`;
                const isClosedSupplyGroup = groupedPosition.totalSupply === 0;

                const earnings = getGroupedEarnings(groupedPosition);
                const awaitingFirstDay =
                  groupedPosition.markets.some((p) => p.awaitingFirstDay) &&
                  groupedPosition.markets.every((p) => !p.effectiveTime && p.totalDeposits === '0' && p.totalWithdraws === '0');

                return (
                  <Fragment key={rowKey}>
                    <TableRow
                      className="cursor-pointer hover:bg-gray-50"
                      onClick={() => toggleRow(rowKey)}
                    >
                      {/* Chain image */}
                      <TableCell className="w-10">
                        <div className="flex items-center justify-center">
                          <Image
                            src={getNetworkImg(groupedPosition.chainId) ?? ''}
                            alt={`Chain ${groupedPosition.chainId}`}
                            width={20}
                            height={20}
                          />
                        </div>
                      </TableCell>

                      {showAccount && (
                        <PositionAccountCell
                          account={rowAccount}
                          chainId={groupedPosition.chainId}
                        />
                      )}

                      {/* Loan asset details */}
                      <TableCell data-label="Size">
                        <div className="flex items-center justify-center gap-2">
                          <span className={`font-medium ${isClosedSupplyGroup ? 'text-secondary' : ''}`}>
                            {formatReadableTokenAmount(groupedPosition.totalSupply)}
                          </span>
                          <span>{groupedPosition.loanAsset}</span>
                          <TokenIcon
                            address={groupedPosition.loanAssetAddress}
                            chainId={groupedPosition.chainId}
                            symbol={groupedPosition.loanAssetSymbol}
                            width={16}
                            height={16}
                          />
                        </div>
                      </TableCell>

                      {/* Current APR/APY  */}
                      <TableCell data-label={`${rateLabel} (now)`}>
                        <div className="flex items-center justify-center">
                          {isClosedSupplyGroup ? (
                            <span className="font-medium text-secondary">-</span>
                          ) : (
                            <span className="font-medium">
                              <GroupedSupplyRateCell
                                groupedPosition={groupedPosition}
                                isAprDisplay={isAprDisplay}
                                showFullRewardAPY={showFullRewardAPY}
                              />
                            </span>
                          )}
                        </div>
                      </TableCell>

                      {/* Actual APY for period */}
                      <TableCell data-label={`${rateLabel} (${selectedPeriodLabel})`}>
                        <div className="flex items-center justify-center">
                          {isEarningsLoading ? (
                            <PulseLoader
                              size={4}
                              color="#f45f2d"
                              margin={3}
                            />
                          ) : awaitingFirstDay ? (
                            <FirstDayHint />
                          ) : groupedPosition.markets.some((position) => position.effectiveTime > 0) ? (
                            <Tooltip
                              content={
                                <TooltipContent
                                  title={`Historical ${rateLabel}`}
                                  detail={`Annualized yield from interest earned for ${selectedPeriodLabel}, weighted by your balance over time.`}
                                />
                              }
                            >
                              <span className="cursor-help font-medium">
                                {formatReadable(
                                  (isAprDisplay ? convertApyToApr(groupedPosition.actualApy) : groupedPosition.actualApy) * 100,
                                )}
                                %
                              </span>
                            </Tooltip>
                          ) : (
                            <span className="font-medium text-secondary">-</span>
                          )}
                        </div>
                      </TableCell>

                      {/* Accrued interest */}
                      <TableCell data-label={`Interest Accrued (${selectedPeriodLabel})`}>
                        <div className="flex items-center justify-center gap-2">
                          <InterestAccruedDisplay
                            earnings={earnings}
                            awaitingFirstDay={awaitingFirstDay}
                            assetDecimals={getGroupReportingDecimals(groupedPosition)}
                            assetSymbol={groupedPosition.loanAsset}
                            assetAddress={groupedPosition.loanAssetAddress}
                            chainId={groupedPosition.chainId}
                            isEarningsLoading={isInterestLoading}
                            showEarningsInUsd={showEarningsInUsd}
                            prices={prices}
                            periodEnd={endTimestamps[groupedPosition.chainId]}
                            blockData={actualBlockData[groupedPosition.chainId]}
                          />
                        </div>
                      </TableCell>

                      {/* Collateral exposure */}
                      <TableCell data-label="Collateral">
                        <CollateralIconsDisplay
                          collaterals={groupedPosition.collaterals}
                          chainId={groupedPosition.chainId}
                          maxDisplay={8}
                          iconSize={20}
                        />
                      </TableCell>

                      {/* Actions button */}
                      <TableCell
                        data-label="Actions"
                        className="justify-center px-4 py-3"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <div className="flex items-center justify-center gap-2">
                          <PositionActionsDropdown
                            isOwner={isOwner}
                            market={groupedPosition.markets.length === 1 ? groupedPosition.markets[0].market : undefined}
                          >
                            <DropdownMenuItem
                              startContent={<TbArrowsRightLeft className="h-4 w-4" />}
                              onClick={() => {
                                if (!isOwner) return;
                                openModal('rebalance', {
                                  groupedPosition,
                                  refetch,
                                  isRefetching,
                                });
                              }}
                            >
                              Rebalance
                            </DropdownMenuItem>
                          </PositionActionsDropdown>
                          <Tooltip
                            content={
                              <TooltipContent
                                title="View Details"
                                detail="Go one level deeper"
                              />
                            }
                          >
                            <Button
                              size="xs"
                              variant="surface"
                              className="text-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                router.push(`/position/${groupedPosition.chainId}/${groupedPosition.loanAssetAddress}/${rowAccount}`);
                              }}
                              aria-label="View position details"
                            >
                              <RiArrowRightLine className="h-3.5 w-3.5" />
                            </Button>
                          </Tooltip>
                        </div>
                      </TableCell>
                    </TableRow>
                    <AnimatePresence>
                      {expandedRows.has(rowKey) && (
                        <TableRow className="bg-surface [&:hover]:border-transparent [&:hover]:bg-surface">
                          <TableCell
                            colSpan={7 + (showAccount ? 1 : 0)}
                            className="bg-surface"
                          >
                            <motion.div
                              initial={{ height: 0 }}
                              animate={{ height: 'auto' }}
                              exit={{ height: 0 }}
                              transition={{ duration: 0.1 }}
                              className="overflow-hidden"
                            >
                              <SuppliedMarketsDetail
                                groupedPosition={groupedPosition}
                                account={rowAccount}
                                snapshotsByChain={
                                  snapshotsByAccount ? (snapshotsByAccount[rowAccount.toLowerCase()] ?? {}) : snapshotsByChain
                                }
                                chainBlockData={actualBlockData}
                                endTimestamp={period === 'yesterday' ? endTimestamps[groupedPosition.chainId] : undefined}
                                endSnapshotsByChain={endSnapshotsByAccount?.[rowAccount.toLowerCase()] ?? endSnapshotsByChain}
                                isEarningsLoading={isEarningsLoading}
                                isOwner={isOwner}
                                useDailyBuckets={period === 'all'}
                              />
                            </motion.div>
                          </TableCell>
                        </TableRow>
                      )}
                    </AnimatePresence>
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <SuppliedMarketPositionsTable
            positions={marketPositions}
            isInterestLoading={isInterestLoading}
            endTimestamps={endTimestamps}
            periodLabel={selectedPeriodLabel}
            rateLabel={rateLabel}
            hideEmptyPositions={hideClosedPositions}
            isEarningsLoading={isEarningsLoading}
            account={account as Address}
            connectedAddress={address}
            showAccount={showAccount}
            showEarningsInUsd={showEarningsInUsd}
            isAprDisplay={isAprDisplay}
            prices={prices}
            refetch={refetch}
            actualBlockData={actualBlockData}
          />
        )}
      </TableContainerWithHeader>
      <Modal
        isOpen={isSettingsOpen}
        onOpenChange={handleSettingsOpenChange}
        size="md"
        backdrop="opaque"
        zIndex="settings"
      >
        {(close) => (
          <>
            <ModalHeader
              variant="compact"
              title="Market Supplies"
              description="Configure how Morpho Blue lending positions are displayed."
              mainIcon={<MixerHorizontalIcon />}
              onClose={close}
            />
            <ModalBody
              variant="compact"
              className="flex flex-col gap-4"
            >
              <FilterSection
                title="Display Options"
                helper="Customize what information is shown in the table"
              >
                <FilterRow
                  title={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      Group Positions
                      {hasNewSettings && <NewSettingBadge />}
                    </span>
                  }
                  description="Group supplies by loan asset; turn off to list each market separately"
                >
                  <IconSwitch
                    selected={suppliedPositionsViewMode === 'grouped'}
                    onChange={handleGroupPositionsChange}
                    size="xs"
                  />
                </FilterRow>
                <FilterRow
                  title="Show Earnings in USD"
                  description="Display accrued interest in USD alongside token amount"
                >
                  <IconSwitch
                    selected={showEarningsInUsd}
                    onChange={setShowEarningsInUsd}
                    size="xs"
                  />
                </FilterRow>
                <FilterRow
                  title={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      Hide Empty Positions
                      {hasNewSettings && <NewSettingBadge />}
                    </span>
                  }
                  description="Hide exited or emptied market positions from the supply list"
                >
                  <IconSwitch
                    selected={hideClosedPositions}
                    onChange={setHideClosedPositions}
                    size="xs"
                  />
                </FilterRow>
              </FilterSection>
            </ModalBody>
            <ModalFooter className="justify-end">
              <Button
                color="primary"
                size="sm"
                onClick={close}
              >
                Done
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </div>
  );
}

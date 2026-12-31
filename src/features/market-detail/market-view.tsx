'use client';

import { useState, useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { refreshMarketWindowRates } from '@/utils/market-rate-enrichment';
import { useParams } from 'next/navigation';
import { RiSparklingFill } from 'react-icons/ri';
import { parseUnits, formatUnits, type Address, encodeFunctionData } from 'viem';
import { useConnection, useSwitchChain } from 'wagmi';
import morphoAbi from '@/abis/morpho';
import { DataNoticeBanner } from '@/components/shared/data-notice-banner';
import { Button } from '@/components/ui/button';
import ButtonGroup, { type ButtonOption } from '@/components/ui/button-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import Header from '@/components/layout/header/Header';
import { Breadcrumbs } from '@/components/shared/breadcrumbs';
import { useModal } from '@/hooks/useModal';
import { useMerklCampaignsQuery } from '@/hooks/queries/useMerklCampaignsQuery';
import { useAppSettings } from '@/stores/useAppSettings';
import { useStyledToast } from '@/hooks/useStyledToast';
import { useMarketData } from '@/hooks/useMarketData';
import { useOraclePrice } from '@/hooks/useOraclePrice';
import { useTransactionFilters } from '@/stores/useTransactionFilters';
import { useMarketDetailPreferences, type MarketDetailActivitiesView, type MarketDetailTab } from '@/stores/useMarketDetailPreferences';
import useUserPosition from '@/hooks/useUserPosition';
import { useTransactionWithToast } from '@/hooks/useTransactionWithToast';
import { supportsHistoricalStateRead, type SupportedNetworks } from '@/utils/networks';
import { BorrowersTable } from '@/features/market-detail/components/borrowers-table';
import { BorrowsTable } from '@/features/market-detail/components/borrows-table';
import BorrowerFiltersModal from '@/features/market-detail/components/filters/borrower-filters-modal';
import { LiquidationsTable } from '@/features/market-detail/components/liquidations-table';
import { SuppliesTable } from '@/features/market-detail/components/supplies-table';
import { SuppliersTable } from '@/features/market-detail/components/suppliers-table';
import SupplierFiltersModal from '@/features/market-detail/components/filters/supplier-filters-modal';
import TransactionFiltersModal from '@/features/market-detail/components/filters/transaction-filters-modal';
import { useMarketWarnings } from '@/hooks/useMarketWarnings';
import { useAllMarketBorrowers, useAllMarketSuppliers } from '@/hooks/useAllMarketPositions';
import { getMetricsKey, useMarketMetricsMap } from '@/hooks/queries/useMarketMetricsQuery';
import { withMarketPriceBadDebtWarning } from '@/features/markets/utils/market-price-debt-risk';
import { getConfirmedOracleIssue, getMarketReportingView, normalizeMarketUniqueKey } from '@/utils/markets';
import { ProActivitiesTable } from './components/pro-activities-table';
import { MarketHeader } from './components/market-header';
import { TokenIcon } from '@/components/shared/token-icon';
import RateChart from './components/charts/rate-chart';
import { RateAtTargetProjection } from './components/charts/rate-at-target-projection';
import VolumeChart, { MarketFlowChart } from './components/charts/volume-chart';
import { SupplierPositionsChart } from './components/charts/supplier-positions-chart';
import { SuppliersPieChart } from './components/charts/suppliers-pie-chart';
import { BorrowersPieChart } from './components/charts/borrowers-pie-chart';
import { DebtAtRiskChart } from './components/charts/debt-at-risk-chart';
import { ConcentrationChart } from './components/charts/concentration-chart';
import { MONARCH_PRIMARY, useChartColors } from '@/constants/chartColors';

const ACTIVITIES_VIEW_OPTIONS: ButtonOption[] = [
  { key: 'basic', label: 'Basic', value: 'basic' },
  {
    key: 'pro',
    label: (
      <span className="inline-flex items-center gap-1">
        <span>Pro</span>
        <RiSparklingFill
          className="h-3 w-3"
          color={MONARCH_PRIMARY}
        />
      </span>
    ),
    value: 'pro',
  },
];

function MarketContent() {
  // 1. Get URL params first
  const { marketid: marketId, chainId } = useParams();
  const marketKey = normalizeMarketUniqueKey(typeof marketId === 'string' ? marketId : undefined);

  // 2. Network setup
  const network = Number(chainId as string) as SupportedNetworks;
  const showSupplierPositionsChart = supportsHistoricalStateRead(network);

  // 3. Consolidated state
  const { open: openModal } = useModal();
  const selectedTab = useMarketDetailPreferences((s) => s.selectedTab);
  const activitiesView = useMarketDetailPreferences((s) => s.activitiesView);
  const setSelectedTab = useMarketDetailPreferences((s) => s.setSelectedTab);
  const setActivitiesView = useMarketDetailPreferences((s) => s.setActivitiesView);
  const [showTransactionFiltersModal, setShowTransactionFiltersModal] = useState(false);
  const [showSupplierFiltersModal, setShowSupplierFiltersModal] = useState(false);
  const [minSupplierShares, setMinSupplierShares] = useState('');
  const [showBorrowerFiltersModal, setShowBorrowerFiltersModal] = useState(false);
  const [minBorrowerShares, setMinBorrowerShares] = useState('');

  // 4. Data fetching hooks - use unified time range
  const {
    data: market,
    isLoading: isMarketLoading,
    isFetching: isFetchingMarket,
    error: marketError,
    refetch: refetchMarket,
    refreshMetadata,
    checkingRisk,
    retryRisk,
  } = useMarketData(marketKey, network);

  const showRewards = useAppSettings((state) => state.showFullRewardAPY);
  const { refetch: refetchRewards } = useMerklCampaignsQuery(false);
  const toast = useStyledToast();
  const queryClient = useQueryClient();
  const [isRefreshingRates, setIsRefreshingRates] = useState(false);
  const refreshMarketRates = async () => {
    setIsRefreshingRates(true);
    try {
      const join = { cancelRefetch: false };
      const [quote, rewards, historyRefreshed] = await Promise.all([
        refetchMarket(join),
        showRewards ? refetchRewards(join) : undefined,
        marketKey
          ? refreshMarketWindowRates(queryClient, network, marketKey).then(
              () => true,
              () => false,
            )
          : true,
        refreshMetadata?.(join),
      ]);
      if (!quote.isSuccess || !quote.data) toast.error('Market rates could not be refreshed');
      else if (rewards && (!rewards.isSuccess || rewards.data.incomplete)) toast.error('Some rewards could not be refreshed');
      else if (historyRefreshed) toast.success('Market rates refreshed');
      else toast.error('Historical rates could not be refreshed');
    } finally {
      setIsRefreshingRates(false);
    }
  };

  // Transaction filters with localStorage persistence (per symbol)
  const { minSupplyAmount, minBorrowAmount, setMinSupplyAmount, setMinBorrowAmount } = useTransactionFilters(
    market?.loanAsset?.symbol ?? '',
  );

  // 5. Oracle price hook - safely handle undefined market
  const { price: oraclePrice } = useOraclePrice({
    oracle: market?.oracleAddress,
    chainId: market?.morphoBlue.chain.id,
  });

  const { address } = useConnection();

  const { position: userPosition, refetch: refetchUserPosition } = useUserPosition(
    address,
    market?.morphoBlue.chain.id === network && market?.uniqueKey.toLowerCase() === marketKey?.toLowerCase() ? market : undefined,
  );

  // Get all warnings for this market (hook handles undefined market)
  const baseWarnings = useMarketWarnings(market);
  const { metricsMap } = useMarketMetricsMap({
    chainId: network,
    enabled: Boolean(market),
    defer: true,
  });
  const marketMetrics = market ? (metricsMap.get(getMetricsKey(market.morphoBlue.chain.id, market.uniqueKey)) ?? null) : null;
  const allWarnings = useMemo(() => withMarketPriceBadDebtWarning(marketMetrics, baseWarnings), [baseWarnings, marketMetrics]);

  // Pre-fetch Public Allocator data eagerly so modals have instant access

  // Get dynamic chart colors
  const chartColors = useChartColors();

  // Fetch position data for concentration charts
  const {
    data: borrowersData,
    isLoading: borrowersLoading,
    totalCount: borrowersTotalCount,
  } = useAllMarketBorrowers(selectedTab === 'analysis' ? market?.uniqueKey : undefined, network, market?.state);
  const {
    data: suppliersData,
    isLoading: suppliersLoading,
    totalCount: suppliersTotalCount,
  } = useAllMarketSuppliers(selectedTab === 'analysis' ? market?.uniqueKey : undefined, network);

  const { mutateAsync: switchChainAsync } = useSwitchChain();

  // Transaction hook for accruing interest
  const { sendTransaction } = useTransactionWithToast({
    toastId: 'accrue-interest',
    pendingText: 'Accruing Interest',
    successText: 'Interest Accrued',
    errorText: 'Failed to accrue interest',
    chainId: market?.morphoBlue.chain.id,
    pendingDescription: 'Updating market interest rates...',
    successDescription: 'Market interest rates have been updated',
    onSuccess: () => {
      void refetchMarket();
    },
  });

  // 6. All memoized values and callbacks

  // Helper to scale user input to token amount
  const scaleToTokenAmount = (value: string, decimals: number): string => {
    if (!value || value === '0' || value === '') return '0';
    try {
      return parseUnits(value, decimals).toString();
    } catch {
      return '0';
    }
  };

  // Helper to convert asset amount to shares: (amount × totalShares) / totalAssets
  const convertAssetToShares = (amount: string, totalAssets: bigint, totalShares: bigint, decimals: number): string => {
    if (!amount || amount === '0' || amount === '' || totalAssets === 0n) return '0';
    try {
      const assetAmount = parseUnits(amount, decimals);
      return ((assetAmount * totalShares) / totalAssets).toString();
    } catch {
      return '0';
    }
  };

  // Oracle price scaled for display (36 decimals is the Morpho oracle price scale)
  const ORACLE_PRICE_SCALE = 36;
  const formattedOraclePrice = useMemo(() => {
    if (!market) return '0';
    const adjusted = (oraclePrice * BigInt(10 ** market.collateralAsset.decimals)) / BigInt(10 ** market.loanAsset.decimals);
    return formatUnits(adjusted, ORACLE_PRICE_SCALE);
  }, [oraclePrice, market]);

  // Only read-only tables, charts and their filters use historical units.
  // All action handlers and the header's leverage modal keep the live market.
  const report = useMemo(() => market && getMarketReportingView(market), [market]);

  // Convert filter amounts to token amounts
  const scaledMinSupplyAmount = useMemo(
    () => (report ? scaleToTokenAmount(minSupplyAmount, report.loanAsset.decimals) : '0'),
    [minSupplyAmount, report],
  );

  const scaledMinBorrowAmount = useMemo(
    () => (report ? scaleToTokenAmount(minBorrowAmount, report.loanAsset.decimals) : '0'),
    [minBorrowAmount, report],
  );

  // Convert user-specified asset amounts to shares for filtering suppliers/borrowers
  const scaledMinSupplierShares = useMemo(
    () =>
      report
        ? convertAssetToShares(
            minSupplierShares,
            BigInt(report.state.supplyAssets),
            BigInt(report.state.supplyShares),
            report.loanAsset.decimals,
          )
        : '1',
    [minSupplierShares, report],
  );

  const scaledMinBorrowerShares = useMemo(
    () =>
      report
        ? convertAssetToShares(
            minBorrowerShares,
            BigInt(report.state.borrowAssets),
            BigInt(report.state.borrowShares),
            report.loanAsset.decimals,
          )
        : '1',
    [minBorrowerShares, report],
  );

  // Prepare concentration data for borrowers
  const borrowerConcentrationData = useMemo(() => {
    if (!borrowersData || borrowersData.length === 0) return null;
    // Calculate total from actual data to ensure percentages sum to 100%
    const totalBorrowAssets = borrowersData.reduce((sum, b) => sum + BigInt(b.borrowAssets), 0n);
    if (totalBorrowAssets === 0n) return null;

    return borrowersData.map((b) => {
      const borrowAssets = BigInt(b.borrowAssets);
      const percentageScaled = (borrowAssets * 10000n) / totalBorrowAssets;
      return { percentage: Number(percentageScaled) / 100 };
    });
  }, [borrowersData]);

  // Prepare concentration data for suppliers
  const supplierConcentrationData = useMemo(() => {
    if (!suppliersData || suppliersData.length === 0) return null;
    // Calculate total from actual data to ensure percentages sum to 100%
    const totalSupplyShares = suppliersData.reduce((sum, s) => sum + BigInt(s.supplyShares), 0n);
    if (totalSupplyShares === 0n) return null;

    return suppliersData.map((s) => {
      const shares = BigInt(s.supplyShares);
      const percentageScaled = (shares * 10000n) / totalSupplyShares;
      return { percentage: Number(percentageScaled) / 100 };
    });
  }, [suppliersData]);

  // Refetch function for both market and user position
  const handleRefresh = useCallback(() => {
    void Promise.all([refetchMarket(), refetchUserPosition()]);
  }, [refetchMarket, refetchUserPosition]);

  // 7. Early returns for loading/error states
  if (!market && !isMarketLoading) {
    const issue = getConfirmedOracleIssue(network, marketKey);
    return (
      <div className="flex flex-col items-center gap-3 py-8">
        {issue && (
          <p
            role="alert"
            className="mx-4 max-w-xl rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-400/20 dark:bg-red-400/10 dark:text-red-300"
          >
            {issue.description}
          </p>
        )}
        <p>{marketError ? 'Market data is unavailable.' : 'Market not found.'}</p>
        <Button
          variant="ghost"
          size="sm"
          disabled={isFetchingMarket}
          onClick={() => void refetchMarket({ cancelRefetch: false })}
        >
          Retry
        </Button>
      </div>
    );
  }

  if (isMarketLoading || !market || !report) {
    const marketIdLabel = marketKey && marketKey.length > 10 ? `${marketKey.slice(0, 6)}...${marketKey.slice(-4)}` : 'Market';

    return (
      <div className="flex flex-col font-zen">
        <Header />
        <div className="container h-full gap-8 pb-12">
          <div className="mt-6">
            <Breadcrumbs
              items={[
                { label: 'Market', href: '/markets' },
                {
                  label: (
                    <span className="inline-flex items-center gap-2 text-primary">
                      <span className="h-3.5 w-3.5 animate-pulse rounded-full bg-hovered" />
                      {marketIdLabel}
                    </span>
                  ),
                  isCurrent: true,
                },
              ]}
            />
          </div>
          <MarketHeader
            market={market}
            marketId={marketKey}
            network={network}
            isLoading={true}
          />

          <Tabs
            value="trend"
            className="mt-8 w-full"
          >
            <TabsList className="pointer-events-none">
              <TabsTrigger value="trend">Trend</TabsTrigger>
              <TabsTrigger value="analysis">Analysis</TabsTrigger>
              <TabsTrigger value="activities">Activities</TabsTrigger>
              <TabsTrigger value="positions">Positions</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>
    );
  }

  // Handlers for supply/borrow actions
  const handleSupplyClick = () => {
    openModal('supply', {
      market,
      position: userPosition,
      isMarketPage: true,
      refetch: handleRefresh,
      defaultMode: 'supply',
    });
  };

  const handleWithdrawClick = () => {
    openModal('supply', {
      market,
      position: userPosition,
      isMarketPage: true,
      refetch: handleRefresh,
      defaultMode: 'withdraw',
    });
  };

  const handleBorrowClick = () => {
    openModal('borrow', { market, refetch: handleRefresh, isMarketPage: true, defaultMode: 'borrow' });
  };

  const handleRepayClick = () => {
    openModal('borrow', { market, refetch: handleRefresh, isMarketPage: true, defaultMode: 'repay' });
  };

  const handleAccrueInterest = async () => {
    const morphoAddress = market.morphoBlue.address as Address;
    await switchChainAsync({ chainId: market.morphoBlue.chain.id });

    sendTransaction({
      to: morphoAddress,
      account: address,
      data: encodeFunctionData({
        abi: morphoAbi,
        functionName: 'accrueInterest',
        args: [
          {
            loanToken: market.loanAsset.address as Address,
            collateralToken: market.collateralAsset.address as Address,
            oracle: market.oracleAddress as Address,
            irm: market.irmAddress as Address,
            lltv: BigInt(market.lltv),
          },
        ],
      }),
      chainId: market.morphoBlue.chain.id,
    });
  };

  return (
    <>
      <Header />
      <div className="font-zen container h-full gap-8 pb-12">
        <div className="mt-6">
          <Breadcrumbs
            items={[
              { label: 'Market', href: '/markets' },
              {
                label: market ? (
                  <span className="inline-flex items-center gap-2 text-primary">
                    <TokenIcon
                      address={market.loanAsset.address}
                      chainId={network}
                      symbol={market.loanAsset.symbol}
                      width={14}
                      height={14}
                    />
                    {`${market.uniqueKey.slice(0, 6)}...${market.uniqueKey.slice(-4)}`}
                  </span>
                ) : (
                  <span className="text-secondary">Market</span>
                ),
                isCurrent: true,
              },
            ]}
          />
        </div>
        {marketError && (
          <DataNoticeBanner
            notices={[
              {
                id: `market-state-${network}-${marketKey}`,
                impact: 'Market data could not be refreshed. Showing the last available rates.',
              },
            ]}
          />
        )}
        {/* Unified Market Header */}
        <MarketHeader
          market={market}
          marketId={marketKey}
          network={network}
          userPosition={userPosition}
          oraclePrice={formattedOraclePrice}
          allWarnings={allWarnings}
          checkingRisk={checkingRisk}
          retryRisk={retryRisk}
          onSupplyClick={handleSupplyClick}
          onWithdrawClick={handleWithdrawClick}
          onBorrowClick={handleBorrowClick}
          onRepayClick={handleRepayClick}
          accrueInterest={handleAccrueInterest}
          onRefresh={refreshMarketRates}
          isRefreshing={isRefreshingRates || isFetchingMarket}
        />

        {showTransactionFiltersModal && (
          <TransactionFiltersModal
            isOpen={showTransactionFiltersModal}
            onOpenChange={setShowTransactionFiltersModal}
            minSupplyAmount={minSupplyAmount}
            minBorrowAmount={minBorrowAmount}
            onMinSupplyChange={setMinSupplyAmount}
            onMinBorrowChange={setMinBorrowAmount}
            loanAssetSymbol={market.loanAsset.symbol}
          />
        )}

        {showSupplierFiltersModal && (
          <SupplierFiltersModal
            isOpen={showSupplierFiltersModal}
            onOpenChange={setShowSupplierFiltersModal}
            minShares={minSupplierShares}
            onMinSharesChange={setMinSupplierShares}
            loanAssetSymbol={market.loanAsset.symbol}
          />
        )}

        {showBorrowerFiltersModal && (
          <BorrowerFiltersModal
            isOpen={showBorrowerFiltersModal}
            onOpenChange={setShowBorrowerFiltersModal}
            minShares={minBorrowerShares}
            onMinSharesChange={setMinBorrowerShares}
            loanAssetSymbol={market.loanAsset.symbol}
          />
        )}

        {/* Tabs Section */}
        <Tabs
          value={selectedTab}
          onValueChange={(value) => setSelectedTab(value as MarketDetailTab)}
          className="mt-8 w-full"
        >
          <TabsList>
            <TabsTrigger value="trend">Trend</TabsTrigger>
            <TabsTrigger value="analysis">Analysis</TabsTrigger>
            <TabsTrigger value="activities">Activities</TabsTrigger>
            <TabsTrigger value="positions">Positions</TabsTrigger>
          </TabsList>

          <TabsContent value="trend">
            <VolumeChart
              marketId={marketKey ?? ''}
              chainId={network}
              market={report}
            />

            <div className="mt-6">
              <MarketFlowChart
                marketId={marketKey ?? ''}
                chainId={network}
                market={report}
              />
            </div>

            <div className="mt-6">
              <RateChart
                marketId={marketKey ?? ''}
                chainId={network}
                market={report}
              />
              <RateAtTargetProjection
                key={market.uniqueKey}
                market={report}
              />
            </div>

            {showSupplierPositionsChart && (
              <div className="mt-6">
                <SupplierPositionsChart
                  marketId={marketKey ?? ''}
                  chainId={network}
                  market={report}
                />
              </div>
            )}
          </TabsContent>

          <TabsContent value="activities">
            <div className="mb-4 flex justify-end">
              <ButtonGroup
                options={ACTIVITIES_VIEW_OPTIONS}
                value={activitiesView}
                onChange={(value) => setActivitiesView(value as MarketDetailActivitiesView)}
                size="sm"
              />
            </div>

            {activitiesView === 'basic' ? (
              <>
                <SuppliesTable
                  chainId={network}
                  market={report}
                  minAssets={scaledMinSupplyAmount}
                  onOpenFiltersModal={() => setShowTransactionFiltersModal(true)}
                />
                <div className="mt-6">
                  <BorrowsTable
                    chainId={network}
                    market={report}
                    minAssets={scaledMinBorrowAmount}
                    onOpenFiltersModal={() => setShowTransactionFiltersModal(true)}
                  />
                </div>
              </>
            ) : (
              <ProActivitiesTable
                chainId={network}
                market={report}
                onSwitchToBasic={() => setActivitiesView('basic')}
              />
            )}

            <div className="mt-6">
              <LiquidationsTable
                chainId={network}
                market={report}
              />
            </div>
          </TabsContent>

          <TabsContent value="positions">
            <div className="mt-6">
              <SuppliersTable
                chainId={network}
                market={report}
                minShares={scaledMinSupplierShares}
                onOpenFiltersModal={() => setShowSupplierFiltersModal(true)}
              />
            </div>
            <div className="mt-6">
              <BorrowersTable
                chainId={network}
                market={report}
                minShares={scaledMinBorrowerShares}
                oraclePrice={oraclePrice}
                onOpenFiltersModal={() => setShowBorrowerFiltersModal(true)}
              />
            </div>
          </TabsContent>

          <TabsContent value="analysis">
            {/* Suppliers row: Pie + Concentration */}
            <div className="grid gap-6 lg:grid-cols-2">
              <SuppliersPieChart
                chainId={network}
                market={report}
              />
              <ConcentrationChart
                positions={supplierConcentrationData}
                totalCount={suppliersTotalCount}
                isLoading={suppliersLoading}
                title="Supplier Concentration"
                color={chartColors.supply.stroke}
              />
            </div>

            {/* Borrowers row: Pie + Concentration */}
            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <BorrowersPieChart
                chainId={network}
                market={report}
                oraclePrice={oraclePrice}
              />
              <ConcentrationChart
                positions={borrowerConcentrationData}
                totalCount={borrowersTotalCount}
                isLoading={borrowersLoading}
                title="Borrower Concentration"
                color={chartColors.borrow.stroke}
              />
            </div>

            {/* Debt at Risk chart */}
            <div className="mt-6">
              <DebtAtRiskChart
                chainId={network}
                market={report}
                oraclePrice={oraclePrice}
              />
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

export default MarketContent;

'use client';

import { useEffect, useMemo } from 'react';
import { useParams } from 'next/navigation';
import type { Address } from 'viem';
import { getVaultReadKey } from '@/utils/vaultAllocation';
import Header from '@/components/layout/header/Header';
import EmptyScreen from '@/components/status/empty-screen';
import LoadingScreen from '@/components/status/loading-screen';
import useUserPositionsSummaryData from '@/hooks/useUserPositionsSummaryData';
import { usePortfolioValue } from '@/hooks/usePortfolioValue';
import { useUserVaultsV2Query } from '@/hooks/queries/useUserVaultsV2Query';
import { useVaultHistoricalApy } from '@/hooks/useVaultHistoricalApy';
import { useVaultAccountIdentity } from '@/hooks/useVaultAccountIdentity';
import { useVaultRegistry } from '@/contexts/VaultRegistryContext';
import { usePositionsFilters } from '@/stores/usePositionsFilters';
import { usePortfolioBookmarks } from '@/stores/usePortfolioBookmarks';
import { useAppSettings } from '@/stores/useAppSettings';
import { useRateLabel } from '@/hooks/useRateLabel';
import { SuppliedMorphoBlueGroupedTable } from './components/supplied-morpho-blue-grouped-table';
import { BorrowedMorphoBlueTable } from './components/borrowed-morpho-blue-table';
import { PortfolioAnalyticsBanner } from './components/portfolio-analytics-banner';
import { UserVaultsTable } from './components/user-vaults-table';
import { VaultManagedExposures } from './components/adapter-managed-exposure';
import { PositionsLoadError } from './components/positions-load-error';
import { PositionBreadcrumbs } from '@/features/position-detail/components/position-breadcrumbs';
import { hasSupplyPositionHistory } from '@/utils/positions';

export default function Positions() {
  const { account } = useParams<{ account: string }>();
  const period = usePositionsFilters((s) => s.period);
  const setPeriod = usePositionsFilters((s) => s.setPeriod);
  const { addVisitedAddress } = usePortfolioBookmarks();
  const { isAprDisplay } = useAppSettings();
  const { short: rateLabel } = useRateLabel();
  const { adapterRelationsLoading } = useVaultRegistry();
  const accountVaultIdentity = useVaultAccountIdentity(account);
  const isV2VaultPage = accountVaultIdentity?.kind === 'vault-v2';
  // Only the Monarch adapter relations determine whether native positions should be shown.
  const shouldFetchNativeAccountData = !isV2VaultPage;
  const showNativeAccountSections = !adapterRelationsLoading && shouldFetchNativeAccountData;

  const {
    isPositionsLoading,
    positions: marketPositions,
    blacklistedPositionCount,
    periodStart,
    periodEnd,
    endSnapshotsByChain,
    error: positionsError,
    holdingsError,
    earningsError,
    refetch: refetchPositions,
    isRefetching: isPositionsRefetching,
    isEarningsLoading,
    isInterestLoading,
    actualBlockData,
    snapshotsByChain,
    earningsRangesByChain,
  } = useUserPositionsSummaryData(account, period, undefined, { enabled: shouldFetchNativeAccountData, allowIndexedBalances: true });

  // Discover vault share holdings for the viewed account.
  const {
    data: vaults = [],
    isLoading: isVaultsLoading,
    error: vaultsError,
    isRefetching: isVaultsRefetching,
    refetch: refetchVaults,
  } = useUserVaultsV2Query({ userAddress: account as Address, enabled: shouldFetchNativeAccountData, includePositions: true });

  const verifiedVaults = useMemo(() => vaults.filter((v) => !v.isIndexed), [vaults]);
  // Fetch historical APY for vaults
  const {
    data: vaultApyData,
    isLoading: isVaultApyLoading,
    error: vaultApyError,
  } = useVaultHistoricalApy(verifiedVaults, periodStart, periodEnd, account as Address);

  // Merge APY data into vaults
  const vaultsWithApy = useMemo(() => {
    if (!vaultApyData) return vaults;
    return vaults.map((vault) => {
      const periodData = vaultApyData.get(getVaultReadKey(vault.address, vault.networkId));

      return {
        ...vault,
        actualApy: periodData?.actualApy,
        earnedAssets: periodData?.earnedAssets,
        periodEndAssets: periodData?.periodEndAssets,
        earningsPeriodSeconds: periodData?.periodSeconds,
      };
    });
  }, [vaults, vaultApyData]);

  // Calculate portfolio value from positions and vaults
  const {
    totalUsd,
    totalDebtUsd,
    vaultsUsd,
    assetBreakdown,
    debtBreakdown,
    portfolioAnalytics,
    isLoading: isPricesLoading,
    error: pricesError,
  } = usePortfolioValue(marketPositions, vaultsWithApy, earningsRangesByChain);

  const loading = adapterRelationsLoading || (showNativeAccountSections && isPositionsLoading);
  const loadingMessage = adapterRelationsLoading ? 'Loading account metadata...' : 'Loading market positions...';

  const hasSuppliedMarkets = showNativeAccountSections && marketPositions.some(hasSupplyPositionHistory);
  const hasBorrowPositions =
    showNativeAccountSections &&
    marketPositions.some((position) => BigInt(position.state.borrowShares) > 0n || BigInt(position.state.collateral) > 0n);
  const hasVaults = showNativeAccountSections && vaults.length > 0;
  const showEmpty =
    showNativeAccountSections &&
    !loading &&
    !isVaultsLoading &&
    !positionsError &&
    !vaultsError &&
    !hasSuppliedMarkets &&
    !hasBorrowPositions &&
    !hasVaults;
  const showHeaderPortfolio = showNativeAccountSections && !loading;

  useEffect(() => {
    if (account) {
      addVisitedAddress(account);
    }
  }, [account, addVisitedAddress]);

  return (
    <div className="flex flex-col justify-between font-zen">
      <Header />
      <div className="container h-full gap-8">
        <div className="mt-6 min-h-10 flex items-center">
          <PositionBreadcrumbs
            userAddress={account}
            showPosition={false}
          />
        </div>
        <div className="mt-3 pb-4">
          <PortfolioAnalyticsBanner
            account={account}
            blacklistedPositionCount={blacklistedPositionCount}
            accountChainId={accountVaultIdentity?.chainId}
            period={period}
            onPeriodChange={setPeriod}
            rateLabel={rateLabel}
            isAprDisplay={isAprDisplay}
            totalUsd={totalUsd}
            totalDebtUsd={totalDebtUsd}
            vaultsUsd={vaultsUsd}
            assetBreakdown={assetBreakdown}
            debtBreakdown={debtBreakdown}
            portfolioAnalytics={portfolioAnalytics}
            isValueLoading={isPricesLoading || isVaultsLoading}
            isEarningsLoading={isEarningsLoading || isVaultApyLoading}
            earningsError={earningsError ?? vaultApyError}
            pricesError={pricesError}
            valueError={holdingsError ?? (hasVaults ? null : vaultsError)}
            showPortfolioStats={showHeaderPortfolio}
          />
        </div>

        {accountVaultIdentity?.kind === 'vault-v2' && (
          <VaultManagedExposures
            vaultAddress={account as Address}
            fallbackAdapterAddress={accountVaultIdentity.adapterAddress}
            fallbackAdapterType={accountVaultIdentity.adapterType}
            chainId={accountVaultIdentity.chainId}
            period={period}
          />
        )}

        <div className="space-y-6 mt-2 pb-20">
          {/* Loading state for initial page load */}
          {loading && (
            <LoadingScreen
              message={loadingMessage}
              className="mt-10"
            />
          )}

          {/* Morpho Blue Positions Section */}
          {showNativeAccountSections && (positionsError || vaultApyError) && (
            <PositionsLoadError
              message={
                vaultApyError || (earningsError && marketPositions.length)
                  ? 'Some earnings may be unavailable or out of date.'
                  : marketPositions.length > 0
                    ? 'Some market positions may be missing or out of date.'
                    : 'Could not load market positions.'
              }
              isRetrying={isPositionsRefetching}
              onRetry={() => void refetchPositions()}
            />
          )}
          {!loading && hasSuppliedMarkets && (
            <SuppliedMorphoBlueGroupedTable
              account={account}
              positions={marketPositions}
              refetch={refetchPositions}
              isRefetching={isPositionsRefetching}
              isEarningsLoading={isEarningsLoading}
              isInterestLoading={isInterestLoading}
              actualBlockData={actualBlockData}
              snapshotsByChain={snapshotsByChain}
              earningsRangesByChain={earningsRangesByChain}
              endSnapshotsByChain={endSnapshotsByChain}
            />
          )}
          {!loading && hasBorrowPositions && (
            <BorrowedMorphoBlueTable
              account={account}
              positions={marketPositions}
              onRefetch={refetchPositions}
              isRefetching={isPositionsRefetching}
            />
          )}

          {/* Vault positions load independently of direct market positions. */}
          {showNativeAccountSections && isVaultsLoading && (
            <LoadingScreen
              message="Loading vaults..."
              className="mt-10"
            />
          )}

          {showNativeAccountSections && vaultsError && (
            <PositionsLoadError
              message={hasVaults ? 'Could not refresh vault positions. Showing last loaded balances.' : 'Could not load vault positions.'}
              isRetrying={isVaultsRefetching}
              onRetry={() => void refetchVaults()}
            />
          )}

          {!isVaultsLoading && hasVaults && (
            <UserVaultsTable
              vaults={vaultsWithApy}
              period={period}
              isEarningsLoading={isVaultApyLoading}
              refetch={() => void refetchVaults()}
              isRefetching={isVaultsRefetching}
            />
          )}

          {/* Empty state (only if both finished loading and both empty) */}
          {showEmpty && (
            <EmptyScreen
              message={blacklistedPositionCount ? 'No visible positions.' : 'No open positions.'}
              className="mt-10"
            />
          )}
        </div>
      </div>
    </div>
  );
}

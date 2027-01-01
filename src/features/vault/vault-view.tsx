'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import type { Address } from 'viem';
import { useConnection } from 'wagmi';
import { Tabs, TabsList, TabsContent, TabsTrigger } from '@/components/ui/tabs';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchUserVaultV2PositionReferences } from '@/data-sources/morpho-api/vaults';
import { fetchCurrentVaultApy } from '@/data-sources/morpho-api/vault-history';
import { isRecognizedMorphoMarketAdapterType } from '@/data-sources/monarch-api/vaults';
import { useVaultOverview } from './hooks/use-vault-overview';
import { useVaultGovernanceData } from './hooks/use-vault-governance';
import { VaultActivity } from './components/vault-activity';
import { VaultGovernance } from './components/vault-governance';
import { VaultSummary } from './components/vault-summary';
import { PositionSkeleton } from './components/vault-position-parts';
import { VaultPositions } from './components/vault-positions';
import { adapterKind, resolveVaultDisplayAsset } from './utils/exposure';
import { Button } from '@/components/ui/button';
import Header from '@/components/layout/header/Header';
import { VaultInitializationModal } from '@/features/autovault/components/vault-detail/modals/vault-initialization-modal';
import { VaultSettingsModal } from '@/features/autovault/components/vault-detail/modals/vault-settings';
import {
  VaultAnalyticsPeriodControl,
  vaultAnalyticsPeriodToTimeframe,
  vaultAnalyticsTimeframeToEarningsPeriod,
} from '@/features/vault/components/vault-analytics-period-control';
import { VaultAdapterPositionOverview } from '@/features/vault/components/vault-adapter-position-overview';
import { VaultHistoryCharts } from '@/features/vault/components/vault-history-charts';
import { useModal } from '@/hooks/useModal';
import { type VaultMarketAdapter, useMorphoMarketAdapters } from '@/hooks/useMorphoMarketAdapters';
import { useListedVaultsV2Query } from '@/hooks/queries/useMorphoVaultV2MetadataQuery';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import { useVaultV2RewardsQuery } from '@/hooks/queries/useVaultV2RewardsQuery';
import useUserPositionsSummaryData from '@/hooks/useUserPositionsSummaryData';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useVaultAllocations } from '@/hooks/useVaultAllocations';
import { useVaultPage } from '@/hooks/useVaultPage';
import { useVaultQueryRefresh } from '@/hooks/useVaultQueryRefresh';
import { useVaultV2 } from '@/hooks/useVaultV2';
import { useVaultV2Data } from '@/hooks/useVaultV2Data';
import { useAppSettings } from '@/stores/useAppSettings';
import { useVaultInitializationModalStore } from '@/stores/vault-initialization-modal-store';
import { useMarketDetailChartState } from '@/stores/useMarketDetailChartState';
import type { EarningsPeriod } from '@/stores/usePositionsFilters';
import { useVaultSettingsModalStore } from '@/stores/vault-settings-modal-store';
import { getSlicedAddress } from '@/utils/address';
import { getVaultURL, supportsMorphoAppLinks } from '@/utils/external';
import { parseCapIdParams } from '@/utils/morpho';
import { groupPositionsByLoanAsset, processCollaterals } from '@/utils/positions';
import { convertAprToApy, formatRateAsPercentage, toDisplayRateFromApy } from '@/utils/rateMath';
import { ALL_SUPPORTED_NETWORKS, getNetworkConfig, SupportedNetworks } from '@/utils/networks';
import { formatVaultAdapterType } from '@/utils/vaults';

type VaultAdapterPositionDetailProps = {
  adapterAddress: Address;
  adapterType?: string;
  assetAddress?: Address;
  chainId: SupportedNetworks;
  isResolvingAdapter: boolean;
  period: EarningsPeriod;
  showAdapterLabel?: boolean;
  totalAssets?: bigint;
  vaultAddress: Address;
};

type VaultAdaptersPositionDetailProps = Omit<VaultAdapterPositionDetailProps, 'adapterAddress' | 'adapterType' | 'showAdapterLabel'> & {
  adapters: VaultMarketAdapter[];
};

function VaultAdapterPositionDetail({
  adapterAddress,
  adapterType,
  assetAddress,
  chainId,
  isResolvingAdapter,
  period,
  showAdapterLabel = false,
  totalAssets,
  vaultAddress,
}: VaultAdapterPositionDetailProps) {
  const hasAdapterPositionTarget = Boolean(adapterAddress && assetAddress);
  const { marketAllocations: allAllocations, loading: marketHintsLoading } = useVaultAllocations({
    vaultAddress,
    chainId,
    enabled: hasAdapterPositionTarget,
  });
  const { data } = useVaultV2Data({ vaultAddress, chainId });
  const marketAllocations = useMemo(() => {
    const ids = new Set(
      data?.capsData?.marketCaps
        .filter((cap) => parseCapIdParams(cap.idParams).adapterAddress?.toLowerCase() === adapterAddress?.toLowerCase())
        .map((cap) => cap.capId),
    );
    return allAllocations.filter((allocation) => ids.has(allocation.capId));
  }, [data, adapterAddress, allAllocations]);
  const marketHints = useMemo(
    () =>
      marketAllocations.map((allocation) => ({
        marketUniqueKey: allocation.market.uniqueKey,
        chainId: allocation.market.morphoBlue.chain.id,
        market: allocation.market,
      })),
    [marketAllocations],
  );
  // Keep the period snapshot query anchored; a new array on every live vault update
  // would recalculate its time-based block estimate and restart the chart.
  const positionChainIds = useMemo(() => [chainId], [chainId]);

  const { positions, isPositionsLoading, isEarningsLoading, actualBlockData, snapshotsByChain, loadingStates } =
    useUserPositionsSummaryData(adapterAddress, period, positionChainIds, {
      enabled: hasAdapterPositionTarget && marketHints.length > 0,
      allowIndexedBalances: true,
      marketHints,
      showEmpty: true,
    });

  const groupedPositions = useMemo(() => {
    const grouped = groupPositionsByLoanAsset(positions ?? [], actualBlockData);
    return processCollaterals(grouped);
  }, [positions, actualBlockData]);

  const currentPosition = useMemo(() => {
    if (!assetAddress) return undefined;
    return groupedPositions.find(
      (position) => position.chainId === chainId && position.loanAssetAddress.toLowerCase() === assetAddress.toLowerCase(),
    );
  }, [assetAddress, chainId, groupedPositions]);

  const isLoading = isResolvingAdapter || marketHintsLoading || isPositionsLoading;

  if (!isLoading && !currentPosition) {
    return null;
  }

  return (
    <>
      {isLoading && !currentPosition && <PositionSkeleton label="Loading Blue history…" />}

      {currentPosition && adapterAddress && (
        <div className="space-y-3">
          {showAdapterLabel && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
              <span className="uppercase tracking-wider">{formatVaultAdapterType(adapterType)}</span>
              <span className="rounded-sm bg-hovered px-2 py-1 font-mono">{getSlicedAddress(adapterAddress)}</span>
            </div>
          )}
          <VaultAdapterPositionOverview
            groupedPosition={currentPosition}
            chainId={chainId}
            adapterAddress={adapterAddress}
            isEarningsLoading={isEarningsLoading}
            isSnapshotsLoading={loadingStates.snapshots}
            actualBlockData={actualBlockData}
            period={period}
            snapshotsByChain={snapshotsByChain}
            marketAllocations={marketAllocations}
            assetAddress={assetAddress}
            totalAssets={totalAssets}
          />
        </div>
      )}
    </>
  );
}

function VaultAdaptersPositionDetail({ adapters, ...props }: VaultAdaptersPositionDetailProps) {
  return (
    <div className="space-y-6">
      {adapters.map((adapter) => (
        <VaultAdapterPositionDetail
          key={adapter.id}
          {...props}
          adapterAddress={adapter.adapter}
          adapterType={adapter.adapterType}
          showAdapterLabel={adapters.length > 1}
        />
      ))}
    </div>
  );
}

export default function VaultContent() {
  const { chainId: chainIdParam, vaultAddress } = useParams<{
    chainId: string;
    vaultAddress: string;
  }>();
  const vaultAddressValue = vaultAddress as Address;
  const { address } = useConnection();
  const [hasMounted, setHasMounted] = useState(false);
  const { open: openModal } = useModal();
  const { findToken } = useTokensQuery();
  const { showFullRewardAPY, isAprDisplay } = useAppSettings();
  const { short: rateLabel } = useRateLabel();
  const selectedAnalyticsTimeframe = useMarketDetailChartState((state) => state.selectedTimeframe);
  const setAnalyticsTimeframe = useMarketDetailChartState((state) => state.setTimeframe);
  const analyticsPeriod = vaultAnalyticsTimeframeToEarningsPeriod[selectedAnalyticsTimeframe];

  useEffect(() => {
    setHasMounted(true);
  }, []);

  const handleAnalyticsPeriodChange = useCallback(
    (period: typeof analyticsPeriod) => {
      setAnalyticsTimeframe(vaultAnalyticsPeriodToTimeframe[period]);
    },
    [setAnalyticsTimeframe],
  );

  const connectedAddress = hasMounted ? address : undefined;

  const chainId = useMemo(() => {
    const parsed = Number(chainIdParam);
    if (Number.isFinite(parsed) && ALL_SUPPORTED_NETWORKS.includes(parsed as SupportedNetworks)) {
      return parsed as SupportedNetworks;
    }
    return SupportedNetworks.Base;
  }, [chainIdParam]);

  const networkConfig = useMemo(() => {
    try {
      return getNetworkConfig(chainId);
    } catch (_error) {
      return null;
    }
  }, [chainId]);

  const vaultDataQuery = useVaultV2Data({ vaultAddress: vaultAddressValue, chainId });
  const queryClient = useQueryClient();
  const { allocations, state } = useVaultOverview({ vaultAddress: vaultAddressValue, chainId });
  const apiSupported = supportsMorphoApi(chainId);
  const currentApy = useQuery({
    queryKey: ['vault-current-apy', chainId, vaultAddressValue.toLowerCase()],
    queryFn: ({ signal }) => fetchCurrentVaultApy(chainId, vaultAddressValue, signal),
    enabled: apiSupported,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // Trusted By has already loaded this directory. Reuse its name during navigation
  // without fetching the directory or using the listing for transaction checks.
  const { data: directory } = useListedVaultsV2Query(false);
  const listing = useMemo(
    () => directory?.find((entry) => entry.chain_id === chainId && entry.vault_address.toLowerCase() === vaultAddressValue.toLowerCase()),
    [directory, chainId, vaultAddressValue],
  );
  const vaultData = vaultDataQuery.data;
  const token = vaultData?.assetAddress ? findToken(vaultData.assetAddress, chainId) : undefined;
  const [section, setSection] = useState('positions');
  const { metadata, pending } = useVaultGovernanceData(
    chainId,
    vaultAddressValue,
    section === 'governance' || (allocations.isSuccess && !state.isLoading && !currentApy.isLoading),
  );
  const assetAddress = vaultData?.assetAddress as Address | undefined;
  const { asset, loading: vaultDataLoading } = resolveVaultDisplayAsset({
    assetAddress,
    token,
    morphoAsset: metadata.data?.asset,
    pending: vaultDataQuery.isLoading || metadata.isLoading,
  });
  const adapters = allocations.data?.adapters;
  const { data: vaultRewardsData, refetch: refetchVaultRewards } = useVaultV2RewardsQuery({ vaultAddress: vaultAddressValue, chainId });
  // A public view needs no connected-account reads. Preserve the direct
  // contract path for wallets and when the indexed state is missing.
  const readContract = Boolean(connectedAddress || !apiSupported || state.isError);
  const vaultContract = useVaultV2({
    vaultAddress: readContract ? vaultAddressValue : undefined,
    chainId,
    connectedAddress,
    onTransactionSuccess: vaultDataQuery.refetch,
  });
  // Keep the estimate separate from useVaultV2 and the withdrawal dialog.
  const indexedBalance = useQuery({
    queryKey: ['vault-indexed-balance', chainId, vaultAddressValue.toLowerCase(), connectedAddress?.toLowerCase()],
    enabled: Boolean(apiSupported && connectedAddress && vaultContract.userPositionError && vaultContract.userAssets == null),
    queryFn: async ({ signal }) => {
      if (!connectedAddress) return null;
      const rows = await fetchUserVaultV2PositionReferences(connectedAddress, signal);
      return rows.find((row) => row.chainId === chainId && row.address === vaultAddressValue.toLowerCase())?.assets ?? null;
    },
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const estimatedBalance = vaultContract.userPositionError && vaultContract.userAssets == null ? indexedBalance.data : null;
  const adapterQuery = useMorphoMarketAdapters({ vaultAddress: section === 'performance' ? vaultAddressValue : undefined, chainId });
  // AutoVault setup assumes Blue factory adapters. A live Midnight vault
  // must not be sent through that setup just because it has no Blue caps.
  const blueSetup =
    !apiSupported || (adapters ? adapters.every((a) => adapterKind(a) === 'Blue') : allocations.isError && !vaultData?.adapters?.length);
  const { vaultAPY, isVaultInitialized, needsInitialization } = useVaultPage({
    vaultAddress: vaultAddressValue,
    chainId,
    connectedAddress,
    enabled: !apiSupported || (vaultContract.isOwner && blueSetup),
    includeAllocationApy: !apiSupported,
  });
  const { refetch: refetchVaultQueries } = useVaultQueryRefresh({
    vaultAddress: vaultAddressValue,
    chainId,
  });

  const refreshAfterTransaction = useCallback(() => {
    if (readContract) void vaultContract.refetch();
    void refetchVaultRewards();
    void refetchVaultQueries({ includeRetries: true });
    void queryClient.invalidateQueries({ queryKey: ['vault-overview', chainId, vaultAddressValue.toLowerCase()] });
    void queryClient.invalidateQueries({ queryKey: ['vault-cap-markets', vaultAddressValue.toLowerCase(), chainId] });
    void queryClient.invalidateQueries({ queryKey: ['vault-current-apy', chainId, vaultAddressValue.toLowerCase()] });
    void queryClient.invalidateQueries({ queryKey: ['vault-history', vaultAddressValue.toLowerCase(), chainId] });
  }, [refetchVaultQueries, refetchVaultRewards, vaultContract, queryClient, chainId, vaultAddressValue, readContract]);

  const title = vaultData?.displayName || metadata.data?.name || listing?.name?.trim() || `Vault ${getSlicedAddress(vaultAddressValue)}`;
  const symbolToDisplay = vaultData?.displaySymbol || metadata.data?.symbol || listing?.symbol;
  const tokenDecimals = asset?.decimals;
  const tokenSymbol = asset?.symbol;
  const totalAssets = vaultContract.verifiedTotalAssets ?? state.data?.totalAssets;
  // The transaction path retains the connected vault's own verified asset and permissions.
  const canDeposit = Boolean(assetAddress && token && !vaultDataQuery.isError && !vaultContract.isLoading);
  const positionAdapters = useMemo(() => {
    const blue = adapterQuery.adapters.filter((a) => {
      const record = adapters?.find((r) => r.address === a.adapter.toLowerCase());
      return record ? adapterKind(record) === 'Blue' : isRecognizedMorphoMarketAdapterType(a.adapterType) || a.marketCapCount > 0;
    });
    const configured = blue.filter((a) => a.marketCapCount > 0 || a.hasPositiveAdapterCap);
    return configured.length ? configured : blue;
  }, [adapterQuery.adapters, adapters]);
  const morphoVaultHref = useMemo(() => {
    if (!supportsMorphoAppLinks(chainId)) return undefined;
    return getVaultURL(vaultAddressValue, chainId);
  }, [chainId, vaultAddressValue]);

  const { open: openSettings } = useVaultSettingsModalStore();
  const { isOpen: initializationOpen, open: openInitialization } = useVaultInitializationModalStore();

  const hasNoAllocators = Boolean(vaultData?.capsData) && (vaultData?.allocators ?? []).length === 0;
  const capsUninitialized = vaultData?.capsData?.needSetupCaps === true;

  const vaultRewardRows = useMemo(
    () =>
      (vaultRewardsData?.rewards ?? [])
        .filter((reward) => Number.isFinite(reward.supplyApr) && reward.supplyApr > 0)
        .map((reward) => ({
          assetAddress: reward.asset.address,
          assetSymbol: reward.asset.symbol,
          rate: isAprDisplay ? reward.supplyApr : convertAprToApy(reward.supplyApr),
        })),
    [isAprDisplay, vaultRewardsData?.rewards],
  );

  const vaultRewardRate = useMemo(() => vaultRewardRows.reduce((sum, reward) => sum + reward.rate, 0), [vaultRewardRows]);
  // A Blue-weighted estimate cannot price a mixed or unknown portfolio.
  const baseVaultApy = vaultRewardsData?.apy ?? currentApy.data ?? (apiSupported ? null : vaultAPY);
  const baseVaultRate = useMemo(() => {
    if (baseVaultApy === null || baseVaultApy === undefined) return null;
    return toDisplayRateFromApy(baseVaultApy, isAprDisplay);
  }, [baseVaultApy, isAprDisplay]);

  const displayedVaultRate = useMemo(() => {
    if (baseVaultRate === null || baseVaultRate === undefined) {
      return null;
    }

    return showFullRewardAPY && vaultRewardRows.length > 0 ? baseVaultRate + vaultRewardRate : baseVaultRate;
  }, [baseVaultRate, showFullRewardAPY, vaultRewardRate, vaultRewardRows.length]);

  const apyLabel = useMemo(() => {
    if (displayedVaultRate === null || displayedVaultRate === undefined) return '-';
    return `${(displayedVaultRate * 100).toFixed(2)}%`;
  }, [displayedVaultRate]);

  const baseRateLabel = useMemo(() => {
    if (baseVaultRate === null || baseVaultRate === undefined) return undefined;
    return formatRateAsPercentage(baseVaultRate);
  }, [baseVaultRate]);

  const rateDetail = [
    baseRateLabel && `Base ${rateLabel} ${baseRateLabel}${currentApy.data != null ? ' over the last 6 hours' : ''}`,
    ...vaultRewardRows.map((r) => `${r.assetSymbol} rewards +${formatRateAsPercentage(r.rate)}`),
  ]
    .filter(Boolean)
    .join(' · ');
  const handleDeposit = useCallback(() => {
    if (!assetAddress || !tokenSymbol || tokenDecimals === undefined) return;

    openModal('vaultDeposit', {
      vaultAddress: vaultAddressValue,
      vaultName: title,
      assetAddress,
      assetSymbol: tokenSymbol,
      assetDecimals: tokenDecimals,
      chainId,
      onSuccess: refreshAfterTransaction,
    });
  }, [assetAddress, tokenSymbol, tokenDecimals, vaultAddressValue, title, chainId, openModal, refreshAfterTransaction]);

  const handleWithdraw = useCallback(() => {
    if (!assetAddress || !tokenSymbol || tokenDecimals === undefined) return;

    openModal('vaultWithdraw', {
      vaultAddress: vaultAddressValue,
      vaultName: title,
      assetAddress,
      assetSymbol: tokenSymbol,
      assetDecimals: tokenDecimals,
      chainId,
      onSuccess: refreshAfterTransaction,
    });
  }, [assetAddress, tokenSymbol, tokenDecimals, vaultAddressValue, title, chainId, openModal, refreshAfterTransaction]);

  return (
    <div className="flex w-full flex-col font-zen">
      <Header />
      <div className="container mx-auto min-w-0 flex-1 pb-12 pt-2 sm:pt-4">
        <div className="space-y-5">
          <VaultSummary
            vaultAddress={vaultAddressValue}
            chainId={chainId}
            title={title}
            symbol={symbolToDisplay ?? undefined}
            asset={asset}
            totalAssets={totalAssets}
            available={state.data?.withdrawableAssets}
            idle={state.data?.idleAssets}
            fees={metadata.data}
            feesLoading={metadata.isLoading}
            rateLabel={rateLabel}
            rate={apyLabel}
            rateDetail={rateDetail}
            rewards={showFullRewardAPY && vaultRewardRows.length > 0}
            balance={vaultContract.userAssets ?? estimatedBalance ?? undefined}
            isIndexed={estimatedBalance != null}
            connected={Boolean(connectedAddress)}
            balanceLoading={vaultContract.isUserPositionLoading || indexedBalance.isLoading}
            balanceError={Boolean(vaultContract.userPositionError)}
            stateLoading={vaultDataLoading || state.isLoading}
            rateLoading={currentApy.isLoading}
            canDeposit={canDeposit}
            onDeposit={handleDeposit}
            onWithdraw={handleWithdraw}
            onSettings={() => openSettings('general')}
            morphoHref={morphoVaultHref}
          />

          {needsInitialization && vaultContract.isOwner && networkConfig?.vaultConfig?.marketAdapterFactory && (
            <div className="rounded border border-primary/40 bg-primary/5 p-4 sm:flex sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm text-primary">Complete vault setup</p>
                <p className="text-sm text-secondary">
                  Run the setup multicall to link the adapter, set the registry, and lock required controls.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                className="mt-3 sm:mt-0"
                onClick={openInitialization}
              >
                Start Setup
              </Button>
            </div>
          )}

          {isVaultInitialized && hasNoAllocators && vaultContract.isOwner && (
            <div className="rounded border border-primary/40 bg-primary/5 p-4 sm:flex sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm text-primary">Choose an allocator</p>
                <p className="text-sm text-secondary">Add an allocator to enable automated allocation and rebalancing.</p>
              </div>
              <Button
                variant="primary"
                size="sm"
                className="mt-3 sm:mt-0"
                onClick={() => openSettings('roles')}
              >
                Configure allocator
              </Button>
            </div>
          )}

          {isVaultInitialized && capsUninitialized && vaultContract.isOwner && (
            <div className="rounded border border-primary/40 bg-primary/5 p-4 sm:flex sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm text-primary">Configure allocation caps</p>
                <p className="text-sm text-secondary">
                  Set allocation limits for markets to complete your vault strategy and activate automation.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                className="mt-3 sm:mt-0"
                onClick={() => openSettings('caps')}
              >
                Configure caps
              </Button>
            </div>
          )}

          <Tabs
            key={`${chainId}-${vaultAddressValue}`}
            value={section}
            onValueChange={setSection}
            activationMode="manual"
          >
            <TabsList
              aria-label="Vault sections"
              className="justify-between gap-1 sm:justify-start sm:gap-8"
            >
              {['Positions', 'Activity', 'Performance', 'Governance'].map((label) => (
                <TabsTrigger
                  key={label}
                  className="mr-0 first:mr-0 text-xs min-[360px]:text-sm font-medium data-[state=inactive]:text-secondary data-[state=active]:after:bg-primary focus-visible:outline-2 sm:text-base"
                  value={label.toLowerCase()}
                >
                  {label}
                  {label === 'Governance' && section !== 'governance' && pending.data?.length ? (
                    <span
                      className="ml-2 size-1.5 rounded-full bg-primary"
                      title={`${pending.data.length} pending actions`}
                    >
                      <span className="sr-only">{pending.data.length} pending actions</span>
                    </span>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent
              value="positions"
              className="mt-4"
            >
              <VaultPositions
                chainId={chainId}
                vaultAddress={vaultAddressValue}
                adapters={adapters}
                asset={asset}
                totalAssets={totalAssets}
                idle={state.data?.idleAssets}
                loading={allocations.isLoading || vaultDataLoading}
              />
            </TabsContent>
            <TabsContent
              value="activity"
              className="mt-4"
            >
              {asset ? (
                <VaultActivity
                  chainId={chainId}
                  vault={vaultAddressValue}
                  asset={asset}
                  adapters={adapters}
                />
              ) : vaultDataLoading ? (
                <PositionSkeleton label="Loading vault activity…" />
              ) : (
                <span className="text-secondary">–</span>
              )}
            </TabsContent>
            <TabsContent
              value="governance"
              className="mt-4 space-y-4"
            >
              <VaultGovernance
                chainId={chainId}
                configuration={metadata.data}
                pending={pending.data}
                loading={pending.isLoading}
                loadingTimelocks={metadata.isLoading}
                data={vaultData}
                adapters={adapters}
                asset={asset}
              />
            </TabsContent>
            <TabsContent
              value="performance"
              className="mt-4 space-y-4"
            >
              <VaultAnalyticsPeriodControl
                value={analyticsPeriod}
                onChange={handleAnalyticsPeriodChange}
              />

              <VaultHistoryCharts
                vaultAddress={vaultAddressValue}
                chainId={chainId}
                assetDecimals={tokenDecimals}
                assetSymbol={tokenSymbol}
              />

              {positionAdapters.length > 0 && (
                <VaultAdaptersPositionDetail
                  adapters={positionAdapters}
                  assetAddress={assetAddress}
                  chainId={chainId}
                  vaultAddress={vaultAddressValue}
                  isResolvingAdapter={vaultDataLoading || adapterQuery.isLoading || adapterQuery.isFetching || !vaultData}
                  period={analyticsPeriod}
                  totalAssets={totalAssets}
                />
              )}

              <VaultHistoryCharts
                vaultAddress={vaultAddressValue}
                chainId={chainId}
                assetDecimals={tokenDecimals}
                assetSymbol={tokenSymbol}
                mode="share-price"
              />
            </TabsContent>
          </Tabs>

          <VaultSettingsModal
            vaultAddress={vaultAddressValue}
            chainId={chainId}
          />
        </div>
      </div>

      {initializationOpen && networkConfig?.vaultConfig?.marketAdapterFactory && <VaultInitializationModal />}
    </div>
  );
}

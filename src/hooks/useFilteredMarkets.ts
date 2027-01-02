import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRobinhoodTokensQuery } from '@/hooks/queries/useRobinhoodTokensQuery';
import { useMerklCampaignsQuery } from '@/hooks/queries/useMerklCampaignsQuery';
import { useMarketRateEnrichmentQuery } from '@/hooks/queries/useMarketRateEnrichmentQuery';
import { useProcessedMarkets } from '@/hooks/useProcessedMarkets';
import { useMarketFilterPreferences } from '@/stores/useMarketFilterPreferences';
import { useMarketFilterDependencyStatus } from '@/hooks/useMarketFilterDependencyStatus';
import { useMarketsFilters } from '@/stores/useMarketsFilters';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { useAppSettings } from '@/stores/useAppSettings';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import { useOfficialTrendingMarketKeys, useCustomTagMarketKeys, getMetricsKey } from '@/hooks/queries/useMarketMetricsQuery';
import { useMarketDiscoveryPriorityMap } from '@/hooks/queries/useMarketDiscoveryFlagsQuery';
import { filterMarkets, sortMarkets, createPropertySort, createStarredSort } from '@/utils/marketFilters';
import { matchesSelection } from '@/features/markets/market-filter-selection';
import { SortColumn } from '@/features/markets/components/constants';
import { getMarketRateEnrichmentKey, type MarketRateEnrichmentMap } from '@/utils/market-rate-enrichment';
import { isMarketVisibleWithWhitelistGuard } from '@/utils/markets';
import { getNetworkName, SupportedNetworks } from '@/utils/networks';
import type { Market } from '@/utils/types';

type UseFilteredMarketsOptions = {
  currentPage?: number;
  pageSize?: number;
  deferPageReads?: boolean;
};

export type MarketRefreshState = 'idle' | 'quotes' | 'more-markets' | 'extras';

export type MarketUpdate = {
  updatedAt: number;
  usingSavedData: boolean;
  priceError: boolean;
};

type UseFilteredMarketsResult = {
  markets: Market[];
  currentPage: number;
  rawMarkets: Market[] | undefined;
  assetCandidates: Market[];
  marketDataNotices: MarketDataNotice[];
  rateEnrichmentPendingChainIds: Set<number>;
  rateEnrichmentLoading: boolean;
  loading: boolean;
  refreshState: MarketRefreshState;
  marketUpdate: MarketUpdate;
  refetch: () => Promise<{ listUpdated: boolean; incomplete: string[] }>;
};

export type MarketDataNotice = {
  id: string;
  impact: string;
};

const HISTORICAL_RATE_SORT_COLUMNS = new Set<SortColumn>([
  SortColumn.DailySupplyAPY,
  SortColumn.DailyBorrowAPY,
  SortColumn.WeeklySupplyAPY,
  SortColumn.WeeklyBorrowAPY,
  SortColumn.MonthlySupplyAPY,
  SortColumn.MonthlyBorrowAPY,
]);
const EMPTY_PENDING_CHAIN_IDS = new Set<number>();
const EMPTY_DATA_NOTICES: MarketDataNotice[] = [];
const TOKEN_METADATA_NOTICE: MarketDataNotice = {
  id: 'market-token-metadata-unavailable',
  impact: 'Token metadata is unavailable for some markets. Results may be incomplete or use saved data. Refresh to retry.',
};

const ROBINHOOD_TOKEN_NOTICE: MarketDataNotice = {
  id: 'robinhood-stock-tokens-unavailable',
  impact: 'Robinhood Stock Token metadata could not be refreshed. Some stock markets may be missing. Refresh to retry.',
};

const getNetworkLabel = (chainId: number): string => getNetworkName(chainId) ?? `chain ${chainId}`;

const prioritizeDiscoveryMarkets = (markets: Market[], discoveryPriorityMap: Map<string, number>): Market[] => {
  if (markets.length === 0 || discoveryPriorityMap.size === 0) {
    return markets;
  }

  const discoveryMarkets: Market[] = [];
  const otherMarkets: Market[] = [];

  for (const market of markets) {
    const key = getMetricsKey(market.morphoBlue.chain.id, market.uniqueKey);
    if (discoveryPriorityMap.has(key)) {
      discoveryMarkets.push(market);
    } else {
      otherMarkets.push(market);
    }
  }

  // Keep discovery markets highlighted at the top without overriding the
  // active table sort within either section.
  return [...discoveryMarkets, ...otherMarkets];
};

const getSortPropertyPath = (sortColumn: SortColumn): string => {
  const sortPropertyMap: Record<SortColumn, string> = {
    [SortColumn.Starred]: 'uniqueKey',
    [SortColumn.LoanAsset]: 'loanAsset.name',
    [SortColumn.CollateralAsset]: 'collateralAsset.name',
    [SortColumn.LLTV]: 'lltv',
    [SortColumn.Supply]: 'state.supplyAssetsUsd',
    [SortColumn.Borrow]: 'state.borrowAssetsUsd',
    [SortColumn.SupplyAPY]: 'state.supplyApy',
    [SortColumn.Liquidity]: 'state.liquidityAssetsUsd',
    [SortColumn.BorrowAPY]: 'state.borrowApy',
    [SortColumn.RateAtTarget]: 'state.apyAtTarget',
    [SortColumn.TrustedBy]: '',
    [SortColumn.UtilizationRate]: 'state.utilization',
    [SortColumn.Trend]: '',
    [SortColumn.DailySupplyAPY]: 'state.dailySupplyApy',
    [SortColumn.DailyBorrowAPY]: 'state.dailyBorrowApy',
    [SortColumn.WeeklySupplyAPY]: 'state.weeklySupplyApy',
    [SortColumn.WeeklyBorrowAPY]: 'state.weeklyBorrowApy',
    [SortColumn.MonthlySupplyAPY]: 'state.monthlySupplyApy',
    [SortColumn.MonthlyBorrowAPY]: 'state.monthlyBorrowApy',
  };

  return sortPropertyMap[sortColumn];
};

const mergeRateEnrichments = (markets: Market[], marketRateEnrichments: MarketRateEnrichmentMap): Market[] => {
  if (markets.length === 0 || marketRateEnrichments.size === 0) {
    return markets;
  }

  return markets.map((market) => {
    const enrichment = marketRateEnrichments.get(getMarketRateEnrichmentKey(market.uniqueKey, market.morphoBlue.chain.id));
    if (!enrichment) {
      return market;
    }

    return {
      ...market,
      state: {
        ...market.state,
        ...enrichment,
      },
    };
  });
};

export const useFilteredMarkets = (options?: UseFilteredMarketsOptions): UseFilteredMarketsResult => {
  const preferences = useMarketPreferences();
  const sortColumn = preferences.sortColumn === SortColumn.TrustedBy ? SortColumn.Supply : preferences.sortColumn;
  const persistedFilters = useMarketFilterPreferences();
  const filters = useMarketsFilters();
  const { showUnwhitelistedMarkets, showFullRewardAPY } = useAppSettings();
  const { refetch: refetchRewards } = useMerklCampaignsQuery(false);
  const isHistoricalRateSort = HISTORICAL_RATE_SORT_COLUMNS.has(sortColumn);
  const isUsdSensitiveSort = sortColumn === SortColumn.Supply || sortColumn === SortColumn.Borrow || sortColumn === SortColumn.Liquidity;
  const hasActiveUsdFilter = preferences.minSupplyEnabled || preferences.minBorrowEnabled || preferences.minLiquidityEnabled;
  const historicalRateColumnsVisible =
    preferences.columnVisibility.dailySupplyAPY ||
    preferences.columnVisibility.dailyBorrowAPY ||
    preferences.columnVisibility.weeklySupplyAPY ||
    preferences.columnVisibility.weeklyBorrowAPY ||
    preferences.columnVisibility.monthlySupplyAPY ||
    preferences.columnVisibility.monthlyBorrowAPY;
  const shouldEnableRateEnrichment = isHistoricalRateSort || historicalRateColumnsVisible;
  const {
    allMarkets,
    rawMarketsFromQuery: rawMarkets,
    error: registryError,
    listingsFailed,
    refetchListings,
    priceError,
    refetchPrices,
    tokenMetadataUnavailable,
    retryMetadata,
    loading,
    isRefetching,
    isLoadingMore,
    dataUpdatedAt,
    vaultError,
    refetchVaults,
    isPriceCatalogLoading,
    refetch,
  } = useProcessedMarkets({
    browse: true,
    includeUnknownTokens: preferences.includeUnknownTokens,
    includeKnownTroubledMarkets: preferences.showKnownTroubledMarkets,
  });
  const shouldWaitForRateTargetUsd = isPriceCatalogLoading && (isUsdSensitiveSort || hasActiveUsdFilter);
  const hasOracleFilter = filters.selectedOracles.values.length > 0;
  const { isOracleMetadataLoading, oracleMetadataMap, whitelistChainIds, retryFailedOracles, oracleReadiness } =
    useMarketFilterDependencyStatus({ requireOracles: hasOracleFilter });
  const shouldWaitForOracleMetadata = isOracleMetadataLoading && (!preferences.showUnknownOracle || hasOracleFilter);
  const { findToken } = useTokensQuery();
  const { isError: robinhoodTokensFailed, refetch: refetchRobinhoodTokens } = useRobinhoodTokensQuery();
  const [isManuallyRefreshing, setIsManuallyRefreshing] = useState(false);
  const showVaultNotice = Boolean(preferences.columnVisibility.trustedBy && vaultError);
  const showOracleNotice = hasOracleFilter && preferences.showUnknownOracle && oracleReadiness !== 'ready' && !isOracleMetadataLoading;
  const showRobinhoodNotice = robinhoodTokensFailed && matchesSelection(persistedFilters.selectedNetworks, SupportedNetworks.Robinhood);
  const officialTrendingKeys = useOfficialTrendingMarketKeys({ enabled: filters.trendingMode, defer: true });
  const customTagKeys = useCustomTagMarketKeys({ enabled: filters.customTagMode, defer: true });
  const discoveryPriorityMap = useMarketDiscoveryPriorityMap({
    categories: persistedFilters.discoveryCategories,
    enabled: persistedFilters.discoveryCategories.length > 0,
    defer: true,
  });

  const assetCandidates = useMemo(() => {
    // Morpho fallback markets start unwhitelisted until metadata overlays them.
    // If a chain has no whitelist signal, keep it visible and let filters run.
    let filteredMarkets = showUnwhitelistedMarkets
      ? allMarkets
      : allMarkets.filter((market) => isMarketVisibleWithWhitelistGuard(market, whitelistChainIds));
    if (filteredMarkets.length === 0) return [];

    filteredMarkets = filterMarkets(filteredMarkets, {
      selectedNetworks: persistedFilters.selectedNetworks,
      showUnknownTokens: preferences.includeUnknownTokens,
      showUnknownOracle: preferences.showUnknownOracle || shouldWaitForOracleMetadata,
      showLockedMarkets: preferences.showLockedMarkets,
      selectedOracles: shouldWaitForOracleMetadata ? undefined : filters.selectedOracles,
      usdFilters: {
        minSupply: {
          enabled: preferences.minSupplyEnabled,
          threshold: preferences.usdMinSupply,
        },
        minBorrow: {
          enabled: preferences.minBorrowEnabled,
          threshold: preferences.usdMinBorrow,
        },
        minLiquidity: {
          enabled: preferences.minLiquidityEnabled,
          threshold: preferences.usdMinLiquidity,
        },
      },
      findToken,
      searchQuery: filters.searchQuery,
      oracleMetadataMap,
    });

    // Official trending filter (backend-computed)
    if (filters.trendingMode && officialTrendingKeys.size > 0) {
      filteredMarkets = filteredMarkets.filter((market) => {
        const key = getMetricsKey(market.morphoBlue.chain.id, market.uniqueKey);
        return officialTrendingKeys.has(key);
      });
    }

    // Custom tag filter (user-defined)
    if (filters.customTagMode && customTagKeys.size > 0) {
      filteredMarkets = filteredMarkets.filter((market) => {
        const key = getMetricsKey(market.morphoBlue.chain.id, market.uniqueKey);
        return customTagKeys.has(key);
      });
    }

    // Starred markets filter
    if (filters.starredOnly) {
      const starredSet = new Set(preferences.starredMarkets);
      filteredMarkets = filteredMarkets.filter((market) => starredSet.has(market.uniqueKey));
    }

    return filteredMarkets;
  }, [
    allMarkets,
    shouldWaitForOracleMetadata,
    showUnwhitelistedMarkets,
    whitelistChainIds,
    filters,
    persistedFilters.selectedNetworks,
    preferences,
    findToken,
    officialTrendingKeys,
    customTagKeys,
    oracleMetadataMap,
  ]);

  // The asset picker counts compatible pairs after all visibility guards and non-asset filters.
  const filteredCandidates = useMemo(
    () =>
      filterMarkets(assetCandidates, {
        selectedCollaterals: persistedFilters.selectedCollaterals,
        selectedLoanAssets: persistedFilters.selectedLoanAssets,
      }),
    [assetCandidates, persistedFilters.selectedCollaterals, persistedFilters.selectedLoanAssets],
  );

  const sortedCandidates = useMemo(() => {
    if (filteredCandidates.length === 0) {
      return filteredCandidates;
    }

    if (sortColumn === SortColumn.Starred) {
      return sortMarkets(filteredCandidates, createStarredSort(preferences.starredMarkets), 1);
    }

    const propertyPath = getSortPropertyPath(sortColumn);
    if (propertyPath) {
      return sortMarkets(filteredCandidates, createPropertySort(propertyPath), preferences.sortDirection as 1 | -1);
    }

    return filteredCandidates;
  }, [filteredCandidates, sortColumn, preferences.sortDirection, preferences.starredMarkets]);

  const discoverySortedCandidates = useMemo(
    () => prioritizeDiscoveryMarkets(sortedCandidates, discoveryPriorityMap),
    [sortedCandidates, discoveryPriorityMap],
  );

  // Filter rows immediately, but avoid queueing a new rate batch for every keystroke.
  const [rateSearch, setRateSearch] = useState(filters.searchQuery);
  useEffect(() => {
    if (rateSearch === filters.searchQuery) return;
    const timer = setTimeout(() => setRateSearch(filters.searchQuery), 250);
    return () => clearTimeout(timer);
  }, [filters.searchQuery, rateSearch]);

  const pageSize = options?.pageSize ?? preferences.entriesPerPage;
  const deferPageReads = options?.deferPageReads;
  const currentPage = Math.max(1, Math.min(options?.currentPage ?? 1, Math.ceil(discoverySortedCandidates.length / pageSize)));
  const rateEnrichmentTargets = useMemo(() => {
    if (!shouldEnableRateEnrichment || deferPageReads) {
      return [];
    }

    if (shouldWaitForOracleMetadata) {
      return [];
    }

    // Let the bulk catalog establish the first page for USD sorts. Don't
    // wait for every unpriced token to be checked before fetching its rates.
    if (shouldWaitForRateTargetUsd) {
      return [];
    }

    if (isHistoricalRateSort) {
      return filteredCandidates;
    }

    const startIndex = (currentPage - 1) * pageSize;
    return discoverySortedCandidates.slice(startIndex, startIndex + pageSize);
  }, [
    shouldEnableRateEnrichment,
    deferPageReads,
    shouldWaitForOracleMetadata,
    shouldWaitForRateTargetUsd,
    isHistoricalRateSort,
    filteredCandidates,
    discoverySortedCandidates,
    currentPage,
    pageSize,
  ]);

  const {
    data: marketRateEnrichments,
    refetch: refetchRates,
    pendingChainIds: rateEnrichmentPendingChainIds,
    morphoRateFailedChainIds,
    isLoading: isRateEnrichmentLoading,
    isFetching: isRateEnrichmentFetching,
  } = useMarketRateEnrichmentQuery(rateEnrichmentTargets, rateSearch === filters.searchQuery);
  const refreshMarkets = useCallback(async () => {
    setIsManuallyRefreshing(true);
    try {
      const join = { cancelRefetch: false };
      // Rows already have token amounts and spot APYs. Neither the price
      // catalog nor its missing-price batches should lock the refresh button.
      void refetchPrices(true);
      void retryMetadata?.(join);
      const [registry, robinhood, ratesReady, vaults, listings, rewards, oracles] = await Promise.all([
        refetch(join),
        robinhoodTokensFailed ? refetchRobinhoodTokens(join) : undefined,
        refetchRates(),
        showVaultNotice ? refetchVaults(join) : undefined,
        listingsFailed ? refetchListings(join) : undefined,
        showFullRewardAPY ? refetchRewards(join) : undefined,
        retryFailedOracles?.(),
      ]);
      const incomplete: string[] = [];
      if (registry.data?.tokenMetadataUnavailable) incomplete.push('token details');
      if (robinhood && !robinhood.isSuccess) incomplete.push('Robinhood tokens');
      if (!ratesReady) incomplete.push('historical rates');
      if (vaults && (!vaults.isSuccess || vaults.data.some((vault) => vault.marketIds === null))) incomplete.push('vault allocations');
      if (listings && !listings.isSuccess) incomplete.push('market listings');
      if (rewards && (!rewards.isSuccess || rewards.data.incomplete)) incomplete.push('rewards');
      if (oracles?.some((query) => !query.isSuccess)) incomplete.push('oracle metadata');
      return { listUpdated: registry.isSuccess, incomplete };
    } finally {
      setIsManuallyRefreshing(false);
    }
  }, [
    refetch,
    retryMetadata,
    retryFailedOracles,
    refetchRewards,
    showFullRewardAPY,
    refetchRobinhoodTokens,
    robinhoodTokensFailed,
    refetchRates,
    showVaultNotice,
    refetchVaults,
    refetchPrices,
    listingsFailed,
    refetchListings,
  ]);
  const rateEnrichmentLoading =
    shouldEnableRateEnrichment &&
    (deferPageReads ||
      rateSearch !== filters.searchQuery ||
      shouldWaitForOracleMetadata ||
      shouldWaitForRateTargetUsd ||
      isRateEnrichmentLoading ||
      isRateEnrichmentFetching);

  const marketDataNotices = useMemo<MarketDataNotice[]>(() => {
    const notices: MarketDataNotice[] = [];
    if (tokenMetadataUnavailable) {
      notices.push(TOKEN_METADATA_NOTICE);
    } else if (registryError) {
      notices.push({
        id: 'market-registry',
        impact: rawMarkets?.length
          ? 'Market data could not be refreshed. Showing saved values. Refresh to retry.'
          : 'Market data is unavailable. Refresh to retry.',
      });
    }
    if (showOracleNotice)
      notices.push({
        id: 'market-oracle-filter',
        impact: 'Oracle data is incomplete or out of date. Some markets may be filtered incorrectly. Refresh to retry.',
      });
    if (showRobinhoodNotice) notices.push(ROBINHOOD_TOKEN_NOTICE);
    if (showVaultNotice)
      notices.push({
        id: 'trusted-vaults',
        impact: 'Vault allocations could not be refreshed. Trusted By may be incomplete or out of date.',
      });
    if (!shouldEnableRateEnrichment || morphoRateFailedChainIds.size === 0) {
      return notices.length ? notices : EMPTY_DATA_NOTICES;
    }

    const failed = Array.from(morphoRateFailedChainIds).sort((a, b) => a - b);
    return [
      ...notices,
      {
        id: `market-rate-enrichment-${failed.join('-')}`,
        impact: `Morpho rate data is unavailable for ${failed.map(getNetworkLabel).join(', ')}. 24h/7d/30d APY columns may be missing. Current Supply APY and Borrow APY use the latest available market data. Refresh to retry.`,
      },
    ];
  }, [
    registryError,
    rawMarkets?.length,
    morphoRateFailedChainIds,
    shouldEnableRateEnrichment,
    showOracleNotice,
    showRobinhoodNotice,
    showVaultNotice,
    tokenMetadataUnavailable,
  ]);

  const markets = useMemo(() => {
    if (!shouldEnableRateEnrichment || marketRateEnrichments.size === 0) {
      return discoverySortedCandidates;
    }

    if (!isHistoricalRateSort) {
      return mergeRateEnrichments(discoverySortedCandidates, marketRateEnrichments);
    }

    const enrichedCandidates = mergeRateEnrichments(filteredCandidates, marketRateEnrichments);
    const propertyPath = getSortPropertyPath(sortColumn);

    if (!propertyPath) {
      return enrichedCandidates;
    }

    return prioritizeDiscoveryMarkets(
      sortMarkets(enrichedCandidates, createPropertySort(propertyPath), preferences.sortDirection as 1 | -1),
      discoveryPriorityMap,
    );
  }, [
    shouldEnableRateEnrichment,
    marketRateEnrichments,
    discoverySortedCandidates,
    isHistoricalRateSort,
    filteredCandidates,
    sortColumn,
    preferences.sortDirection,
    discoveryPriorityMap,
  ]);

  return {
    markets,
    currentPage,
    rawMarkets,
    assetCandidates,
    marketDataNotices,
    rateEnrichmentPendingChainIds: shouldEnableRateEnrichment ? rateEnrichmentPendingChainIds : EMPTY_PENDING_CHAIN_IDS,
    rateEnrichmentLoading,
    loading: loading || shouldWaitForOracleMetadata || (isLoadingMore && !markets.length),
    refreshState: isRefetching ? 'quotes' : isManuallyRefreshing ? 'extras' : isLoadingMore ? 'more-markets' : 'idle',
    marketUpdate: { updatedAt: dataUpdatedAt, usingSavedData: Boolean(registryError), priceError: Boolean(priceError) },
    refetch: refreshMarkets,
  };
};

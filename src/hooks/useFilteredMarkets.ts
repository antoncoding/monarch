import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRobinhoodTokensQuery } from '@/hooks/queries/useRobinhoodTokensQuery';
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
import { SortColumn } from '@/features/markets/components/constants';
import { getMarketRateEnrichmentKey, type MarketRateEnrichmentMap } from '@/utils/market-rate-enrichment';
import { isMarketVisibleWithWhitelistGuard } from '@/utils/markets';
import { getNetworkName, SupportedNetworks } from '@/utils/networks';
import type { Market } from '@/utils/types';

type UseFilteredMarketsOptions = {
  currentPage?: number;
  enableRateEnrichment?: boolean;
};

type UseFilteredMarketsResult = {
  markets: Market[];
  rawMarkets: Market[] | undefined;
  marketDataNotices: MarketDataNotice[];
  rateEnrichmentPendingChainIds: Set<number>;
  rateEnrichmentLoading: boolean;
  loading: boolean;
  isRefetching: boolean;
  dataUpdatedAt: number;
  refetch: () => Promise<boolean>;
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
  const { showUnwhitelistedMarkets } = useAppSettings();
  const isHistoricalRateSort = HISTORICAL_RATE_SORT_COLUMNS.has(sortColumn);
  const isRateAtTargetSort = sortColumn === SortColumn.RateAtTarget;
  const isUsdSensitiveSort = sortColumn === SortColumn.Supply || sortColumn === SortColumn.Borrow || sortColumn === SortColumn.Liquidity;
  const hasActiveUsdFilter = preferences.minSupplyEnabled || preferences.minBorrowEnabled || preferences.minLiquidityEnabled;
  const requiresGlobalRateSort = isHistoricalRateSort || isRateAtTargetSort;
  const historicalRateColumnsVisible =
    preferences.columnVisibility.dailySupplyAPY ||
    preferences.columnVisibility.dailyBorrowAPY ||
    preferences.columnVisibility.weeklySupplyAPY ||
    preferences.columnVisibility.weeklyBorrowAPY ||
    preferences.columnVisibility.monthlySupplyAPY ||
    preferences.columnVisibility.monthlyBorrowAPY;
  const rateDataColumnsVisible = preferences.columnVisibility.rateAtTarget || historicalRateColumnsVisible;
  const shouldEnableRateEnrichment =
    options?.enableRateEnrichment ?? (isHistoricalRateSort || isRateAtTargetSort || rateDataColumnsVisible);
  const rateNoticeSubject =
    (preferences.columnVisibility.rateAtTarget || isRateAtTargetSort) && (historicalRateColumnsVisible || isHistoricalRateSort)
      ? 'Target Rate and 24h/7d/30d APY columns'
      : preferences.columnVisibility.rateAtTarget || isRateAtTargetSort
        ? 'Target Rate'
        : '24h/7d/30d APY columns';
  const {
    allMarkets,
    rawMarketsFromQuery: rawMarkets,
    error: registryError,
    listingsFailed,
    refetchListings,
    priceError,
    refetchPrices,
    tokenMetadataUnavailable,
    loading,
    isRefetching,
    dataUpdatedAt,
    vaultError,
    refetchVaults,
    isUsdEnrichmentLoading,
    priceError,
    vaultError,
    refetchVaults,
    refetch,
  } = useProcessedMarkets({
    includeUnknownTokens: preferences.includeUnknownTokens,
    includeKnownTroubledMarkets: preferences.showKnownTroubledMarkets,
  });
  const shouldWaitForRateTargetUsd = isUsdEnrichmentLoading && (isUsdSensitiveSort || hasActiveUsdFilter);
  const { isOracleMetadataLoading, oracleMetadataMap, whitelistChainIds } = useMarketFilterDependencyStatus();
  const shouldWaitForOracleMetadata = isOracleMetadataLoading && (!preferences.showUnknownOracle || filters.selectedOracles.length > 0);
  const { findToken } = useTokensQuery();
  const { isError: robinhoodTokensFailed, refetch: refetchRobinhoodTokens } = useRobinhoodTokensQuery();
  const [isManuallyRefreshing, setIsManuallyRefreshing] = useState(false);
  const showVaultNotice = Boolean(preferences.columnVisibility.trustedBy && vaultError);
  const showRobinhoodNotice =
    robinhoodTokensFailed &&
    (persistedFilters.selectedNetwork === null || persistedFilters.selectedNetwork === SupportedNetworks.Robinhood);
  const showVaultNotice = Boolean(preferences.columnVisibility.trustedBy && vaultError);
  const refreshMarkets = useCallback(async () => {
    setIsManuallyRefreshing(true);
    try {
      const [marketsResult, robinhoodResult, vaultResult] = await Promise.all([
        refetch(),
        robinhoodTokensFailed ? refetchRobinhoodTokens() : undefined,
        showVaultNotice ? refetchVaults() : undefined,
      ]);
      return (
        (vaultResult?.isSuccess ?? true) &&
        marketsResult.isSuccess &&
        !marketsResult.data.tokenMetadataUnavailable &&
        (robinhoodResult?.isSuccess ?? true)
      );
    } finally {
      setIsManuallyRefreshing(false);
    }
  }, [refetch, refetchRobinhoodTokens, robinhoodTokensFailed, showVaultNotice, refetchVaults]);
  const officialTrendingKeys = useOfficialTrendingMarketKeys({ enabled: filters.trendingMode, defer: true });
  const customTagKeys = useCustomTagMarketKeys({ enabled: filters.customTagMode, defer: true });
  const discoveryPriorityMap = useMarketDiscoveryPriorityMap({
    categories: persistedFilters.discoveryCategories,
    enabled: persistedFilters.discoveryCategories.length > 0,
    defer: true,
  });

  const filteredCandidates = useMemo(() => {
    // Morpho fallback markets start unwhitelisted until metadata overlays them.
    // If a chain has no whitelist signal, keep it visible and let filters run.
    let filteredMarkets = showUnwhitelistedMarkets
      ? allMarkets
      : allMarkets.filter((market) => isMarketVisibleWithWhitelistGuard(market, whitelistChainIds));
    if (filteredMarkets.length === 0) return [];

    filteredMarkets = filterMarkets(filteredMarkets, {
      selectedNetwork: persistedFilters.selectedNetwork,
      showUnknownTokens: preferences.includeUnknownTokens,
      showUnknownOracle: preferences.showUnknownOracle || shouldWaitForOracleMetadata,
      showLockedMarkets: preferences.showLockedMarkets,
      selectedCollaterals: persistedFilters.selectedCollaterals,
      selectedLoanAssets: persistedFilters.selectedLoanAssets,
      selectedOracles: shouldWaitForOracleMetadata ? [] : filters.selectedOracles,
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
    if (filters.starredOnly && preferences.starredMarkets.length > 0) {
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
    persistedFilters,
    preferences,
    findToken,
    officialTrendingKeys,
    customTagKeys,
    oracleMetadataMap,
  ]);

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

  const rateEnrichmentTargets = useMemo(() => {
    if (!shouldEnableRateEnrichment) {
      return [];
    }

    if (shouldWaitForOracleMetadata) {
      return [];
    }

    // The page-level enrichment target is chosen from sorted/filtered rows.
    // If that order depends on USD values, wait for USD enrichment so we do
    // not fetch rates for a transient first page and then immediately refetch.
    if (shouldWaitForRateTargetUsd) {
      return [];
    }

    if (requiresGlobalRateSort) {
      return filteredCandidates;
    }

    const currentPage = Math.max(1, options?.currentPage ?? 1);
    const startIndex = (currentPage - 1) * preferences.entriesPerPage;
    return discoverySortedCandidates.slice(startIndex, startIndex + preferences.entriesPerPage);
  }, [
    shouldEnableRateEnrichment,
    shouldWaitForOracleMetadata,
    shouldWaitForRateTargetUsd,
    requiresGlobalRateSort,
    filteredCandidates,
    discoverySortedCandidates,
    options?.currentPage,
    preferences.entriesPerPage,
  ]);

  const {
    data: marketRateEnrichments,
    refetchFailed,
    pendingChainIds: rateEnrichmentPendingChainIds,
    morphoRateFailedChainIds,
    isLoading: isRateEnrichmentLoading,
    isFetching: isRateEnrichmentFetching,
  } = useMarketRateEnrichmentQuery(rateEnrichmentTargets, rateSearch === filters.searchQuery);
  const refreshMarkets = useCallback(async () => {
    setIsManuallyRefreshing(true);
    try {
      // Retry the failed dependencies without restarting a healthy registry.
      // A regular refresh still gets fresh market state.
      const retrying = morphoRateFailedChainIds.size > 0 || robinhoodTokensFailed || showVaultNotice || priceError || listingsFailed;
      const join = { cancelRefetch: false };
      const [registry, robinhood, ratesReady, vaults, pricesReady, listings] = await Promise.all([
        !retrying || registryError || tokenMetadataUnavailable ? refetch(join) : undefined,
        robinhoodTokensFailed ? refetchRobinhoodTokens(join) : undefined,
        refetchFailed(),
        showVaultNotice ? refetchVaults(join) : undefined,
        priceError ? refetchPrices() : true,
        listingsFailed ? refetchListings(join) : undefined,
      ]);
      return (
        ratesReady &&
        pricesReady &&
        (!registry || (registry.isSuccess && !registry.data.tokenMetadataUnavailable)) &&
        (!vaults || (vaults.isSuccess && vaults.data.every((vault) => vault.marketIds !== null))) &&
        (listings?.isSuccess ?? true) &&
        (robinhood?.isSuccess ?? true)
      );
    } finally {
      setIsManuallyRefreshing(false);
    }
  }, [
    refetch,
    registryError,
    tokenMetadataUnavailable,
    refetchRobinhoodTokens,
    robinhoodTokensFailed,
    refetchFailed,
    morphoRateFailedChainIds,
    showVaultNotice,
    refetchVaults,
    priceError,
    refetchPrices,
    listingsFailed,
    refetchListings,
  ]);
  const rateEnrichmentLoading =
    shouldEnableRateEnrichment &&
    (rateSearch !== filters.searchQuery ||
      shouldWaitForOracleMetadata ||
      shouldWaitForRateTargetUsd ||
      isRateEnrichmentLoading ||
      isRateEnrichmentFetching);

  const marketDataNotices = useMemo<MarketDataNotice[]>(() => {
    const notices =
      tokenMetadataUnavailable || showRobinhoodNotice || priceError || showVaultNotice
        ? [
            ...(tokenMetadataUnavailable ? [TOKEN_METADATA_NOTICE] : []),
            ...(showRobinhoodNotice ? [ROBINHOOD_TOKEN_NOTICE] : []),
            ...(showVaultNotice
              ? [{ id: 'trusted-vaults', impact: 'Vault allocations could not be refreshed. Trusted By may be incomplete or out of date.' }]
              : []),
            ...(priceError
              ? [{ id: 'market-prices', impact: 'Some token prices could not be refreshed. USD values and sorting may be incomplete.' }]
              : []),
          ]
        : EMPTY_DATA_NOTICES;
    if (!shouldEnableRateEnrichment || morphoRateFailedChainIds.size === 0) {
      return notices.length ? notices : EMPTY_DATA_NOTICES;
    }

    const rateNotices = Array.from(morphoRateFailedChainIds)
      .sort((a, b) => a - b)
      .map((chainId) => ({
        id: `market-rate-enrichment-${chainId}`,
        impact: `Morpho rate data is unavailable for ${getNetworkLabel(
          chainId,
        )}. ${rateNoticeSubject} may be missing for those markets; current Supply APY and Borrow APY still use live market data.`,
      }));
    return [...notices, ...rateNotices];
  }, [
    showVaultNotice,
    priceError,
    morphoRateFailedChainIds,
    rateNoticeSubject,
    shouldEnableRateEnrichment,
    showRobinhoodNotice,
    tokenMetadataUnavailable,
  ]);

  const markets = useMemo(() => {
    if (!shouldEnableRateEnrichment || marketRateEnrichments.size === 0) {
      return discoverySortedCandidates;
    }

    if (!requiresGlobalRateSort) {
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
    requiresGlobalRateSort,
    filteredCandidates,
    sortColumn,
    preferences.sortDirection,
    discoveryPriorityMap,
  ]);

  return {
    markets,
    rawMarkets,
    marketDataNotices,
    rateEnrichmentPendingChainIds: shouldEnableRateEnrichment ? rateEnrichmentPendingChainIds : EMPTY_PENDING_CHAIN_IDS,
    rateEnrichmentLoading,
    loading: loading || shouldWaitForOracleMetadata,
    isRefetching: isRefetching || isManuallyRefreshing,
    dataUpdatedAt,
    refetch: refreshMarkets,
  };
};

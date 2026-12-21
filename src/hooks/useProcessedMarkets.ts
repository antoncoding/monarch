import { useMarketPageRefresh } from '@/hooks/queries/useMarketPageRefresh';
import { useMemo } from 'react';
import { supportsMorphoApiChainId } from '@/config/dataSources';
import { useMorphoWhitelistStatusQuery } from '@/hooks/queries/useMorphoWhitelistStatusQuery';
import { useMarketsQuery } from '@/hooks/queries/useMarketsQuery';
import { useUsdEnrichedMarkets } from '@/hooks/useUsdEnrichedMarkets';
import { getAssetBlacklistKey, getBlacklistedAssetKeys, useBlacklistedAssets } from '@/stores/useBlacklistedAssets';
import { getBlacklistedMarketKeys, useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';
import { useApiResponseCache } from '@/stores/useApiResponseCache';
import { getMarketDetailCacheKey } from '@/utils/marketDetailCacheKey';
import { applyNewerMarketRow } from '@/utils/market-spot-rates';
import { useAppSettings } from '@/stores/useAppSettings';
import { getMarketIdentityKey } from '@/utils/market-identity';
import {
  blacklistedMarketAssets,
  isForceUnwhitelisted,
  isMarketRegistryEntryAllowed,
  isMarketVisibleWithWhitelistGuard,
} from '@/utils/markets';
import type { Market } from '@/utils/types';

type UseProcessedMarketsOptions = {
  enabled?: boolean;
  browse?: boolean;
  marketsRefetchInterval?: number | false;
  marketsRefetchOnWindowFocus?: boolean;
  enableMorphoMetadata?: boolean;
  enableUsdEnrichment?: boolean;
  includeUnknownTokens?: boolean;
  includeKnownTroubledMarkets?: boolean;
};

const hasSameSupplyingVaults = (current: Market['supplyingVaults'], next: Market['supplyingVaults']): boolean => {
  const currentVaults = current ?? [];
  const nextVaults = next ?? [];

  if (currentVaults.length !== nextVaults.length) {
    return false;
  }

  for (let index = 0; index < currentVaults.length; index += 1) {
    const currentAddress = currentVaults[index]?.address?.toLowerCase();
    const nextAddress = nextVaults[index]?.address?.toLowerCase();

    if (currentAddress !== nextAddress) {
      return false;
    }
  }

  return true;
};

/**
 * Processes raw markets data with blacklist filtering.
 *
 * It provides the foundation data that other hooks can build upon.
 *
 * Processing steps:
 * 1. Get raw markets from React Query
 * 2. Merge whitelist and supplying-vault metadata
 * 3. Apply blacklist and force-unwhitelisted overrides
 * 4. Backfill USD values when direct prices are available
 *
 * Identity-only consumers can disable USD enrichment so they do not pay for
 * token-price reads unrelated to their view.
 * Rolling rate enrichment is intentionally owned by downstream views that know
 * which visible rows or sort modes need that expensive work.
 *
 * @returns Processed markets with loading states
 *
 * @example
 * ```tsx
 * const { allMarkets, loading } = useProcessedMarkets();
 * const { whitelistedMarkets } = useProcessedMarkets();
 * const { rawMarketsUnfiltered } = useProcessedMarkets(); // For blacklist modal
 * ```
 */
export const useProcessedMarkets = (options?: UseProcessedMarketsOptions) => {
  const enabled = options?.enabled ?? true;
  const enableUsdEnrichment = options?.enableUsdEnrichment ?? true;
  const enableMorphoMetadata = options?.enableMorphoMetadata ?? true;
  const includeKnownTroubledMarkets = options?.includeKnownTroubledMarkets ?? false;
  const {
    whitelistLookup,
    isLoading: listingsLoading,
    supplyingVaultsLookup,
    availableWhitelistChainIds,
    vaultError,
    refetchVaults,
    isError: listingsFailed,
    refetch: refetchListings,
  } = useMorphoWhitelistStatusQuery({
    enabled: enabled && enableMorphoMetadata,
  });
  const customBlacklistedMarkets = useBlacklistedMarkets((state) => state.customBlacklistedMarkets);
  const customBlacklistedAssets = useBlacklistedAssets((state) => state.customBlacklistedAssets);
  const { showUnwhitelistedMarkets } = useAppSettings();

  const {
    data: rawMarketsFromQuery,
    tokenMetadataUnavailable,
    retryMetadata,
    isLoading,
    isLoadingMore,
    isRefetching,
    dataUpdatedAt,
    error,
    refetch,
  } = useMarketsQuery({
    enabled,
    refetchInterval: options?.marketsRefetchInterval,
    refetchOnWindowFocus: options?.marketsRefetchOnWindowFocus,
    includeUnknownTokens: options?.includeUnknownTokens,
    browse: options?.browse
      ? {
          listed: showUnwhitelistedMarkets ? undefined : whitelistLookup,
          coveredChains: availableWhitelistChainIds,
          listingsLoading: !showUnwhitelistedMarkets && listingsLoading,
        }
      : undefined,
  });

  // Get blacklisted keys (memoized to prevent infinite loops)
  const allBlacklistedMarketKeys = useMemo(
    () => getBlacklistedMarketKeys(customBlacklistedMarkets, !includeKnownTroubledMarkets),
    [customBlacklistedMarkets, includeKnownTroubledMarkets],
  );
  const allBlacklistedAssetKeys = useMemo(
    () =>
      getBlacklistedAssetKeys(
        includeKnownTroubledMarkets ? customBlacklistedAssets : [...blacklistedMarketAssets, ...customBlacklistedAssets],
      ),
    [customBlacklistedAssets, includeKnownTroubledMarkets],
  );

  // Process markets: blacklist filter + force-unwhitelisted overrides
  const marketDetails = useApiResponseCache((state) => state.marketDetailsByKey);
  const marketPageRefresh = useMarketPageRefresh();
  const processedData = useMemo(() => {
    if (!rawMarketsFromQuery) {
      return {
        rawMarketsUnfiltered: [],
        allMarkets: [],
      };
    }

    const withMergedMorphoMetadata = rawMarketsFromQuery.map((row) => {
      const market = applyNewerMarketRow(row, marketDetails[getMarketDetailCacheKey(row.morphoBlue.chain.id, row.uniqueKey)]?.data);
      const marketIdentityKey = getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey);
      const cachedWhitelisted = whitelistLookup.get(marketIdentityKey);
      const nextWhitelisted = availableWhitelistChainIds.has(market.morphoBlue.chain.id) ? cachedWhitelisted === true : market.whitelisted;
      // Only a loaded directory can confirm that the last allocation was removed.
      const nextSupplyingVaults =
        supplyingVaultsLookup && supportsMorphoApiChainId(market.morphoBlue.chain.id)
          ? (supplyingVaultsLookup.get(marketIdentityKey) ?? [])
          : market.supplyingVaults;

      if (nextWhitelisted === market.whitelisted && hasSameSupplyingVaults(market.supplyingVaults, nextSupplyingVaults)) {
        return market;
      }

      return {
        ...market,
        whitelisted: nextWhitelisted,
        supplyingVaults: nextSupplyingVaults,
      };
    });

    // rawMarketsUnfiltered: before blacklist (for blacklist management modal)
    const rawMarketsUnfiltered = withMergedMorphoMetadata;

    // Apply market and asset blacklist filters
    const blacklistFiltered = rawMarketsUnfiltered.filter((market) => {
      // Apply the hard guard to restored snapshots too. Opting into troubled
      // markets does not opt into invalid tokens or personal blocks.
      if (
        !isMarketRegistryEntryAllowed({
          loanAssetAddress: market.loanAsset?.address,
          collateralAssetAddress: market.collateralAsset?.address,
          irmAddress: market.irmAddress,
        }) ||
        allBlacklistedMarketKeys.has(market.uniqueKey.toLowerCase())
      )
        return false;

      const chainId = market.morphoBlue.chain.id;
      return !(
        allBlacklistedAssetKeys.has(getAssetBlacklistKey(chainId, market.loanAsset.address)) ||
        allBlacklistedAssetKeys.has(getAssetBlacklistKey(chainId, market.collateralAsset.address))
      );
    });

    // Apply force-unwhitelisted overrides after blacklist filtering
    const enriched = blacklistFiltered.map((market) => {
      const shouldForceUnwhitelist = isForceUnwhitelisted(market.uniqueKey);

      return {
        ...market,
        ...(shouldForceUnwhitelist && { whitelisted: false }),
      };
    });

    return {
      rawMarketsUnfiltered,
      allMarkets: enriched,
    };
  }, [
    rawMarketsFromQuery,
    marketDetails,
    allBlacklistedMarketKeys,
    allBlacklistedAssetKeys,
    whitelistLookup,
    supplyingVaultsLookup,
    availableWhitelistChainIds,
  ]);

  const {
    markets: allMarketsWithUsd,
    isCatalogLoading: isPriceCatalogLoading,
    priceError,
    refetchPrices,
  } = useUsdEnrichedMarkets(processedData.allMarkets, {
    enabled: enabled && enableUsdEnrichment,
    refetchOnReconnect: marketPageRefresh?.refetchOnReconnect,
  });

  const whitelistedMarketsWithUsd = useMemo(() => {
    return allMarketsWithUsd.filter((market) => isMarketVisibleWithWhitelistGuard(market, availableWhitelistChainIds));
  }, [allMarketsWithUsd, availableWhitelistChainIds]);

  // Computed markets based on showUnwhitelistedMarkets setting (for backward compatibility)
  const markets = useMemo(() => {
    return showUnwhitelistedMarkets ? allMarketsWithUsd : whitelistedMarketsWithUsd;
  }, [showUnwhitelistedMarkets, allMarketsWithUsd, whitelistedMarketsWithUsd]);

  return {
    rawMarketsFromQuery,
    tokenMetadataUnavailable,
    retryMetadata,
    ...processedData,
    allMarkets: allMarketsWithUsd,
    whitelistedMarkets: whitelistedMarketsWithUsd,
    markets, // Computed from setting (backward compatible with old context)
    dataUpdatedAt,
    isPriceCatalogLoading,
    priceError,
    refetchPrices,
    listingsFailed,
    refetchListings,
    vaultError,
    refetchVaults,
    loading: isLoading,
    isLoadingMore,
    isRefetching,
    error,
    refetch,
  };
};

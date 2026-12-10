import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchMonarchMarkets, mapNewlyRecognizedMarkets, type MonarchMarketRow } from '@/data-sources/monarch-api/markets';
import { fetchMorphoMarkets } from '@/data-sources/morpho-api/market';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import { usePersistedApiResponse } from '@/hooks/usePersistedApiResponse';
import { getMarketIdentityKey } from '@/utils/market-identity';
import { ALL_SUPPORTED_NETWORKS, isSupportedChain, type SupportedNetworks } from '@/utils/networks';
import { createPersistedApiResponseKey } from '@/utils/persistedApiResponseCache';
import { TokenMetadataUnavailableError } from '@/utils/tokenMetadata';
import type { Market } from '@/utils/types';

const toError = (error: unknown): Error => {
  if (error instanceof Error) return error;
  return new Error(String(error));
};

type MarketsSnapshot = { listedRevision?: number; markets: Market[]; robinhoodRows: MonarchMarketRow[] };

type UseMarketsQueryOptions = {
  enabled?: boolean;
  refetchInterval?: number | false;
  refetchOnWindowFocus?: boolean;
  /**
   * Defaults to true so programmatic consumers get a complete market registry.
   * Browse surfaces with an explicit "hide unknown tokens" guard should pass false.
   */
  includeUnknownTokens?: boolean;
};

/**
 * Fetches markets from all supported networks using React Query.
 *
 * Data fetching strategy:
 * - Tries Monarch API first using one shared multi-chain registry request
 * - Falls back per chain to Morpho API if Monarch is missing that chain or the multi-chain request fails
 * - Combines markets from all networks while preserving per-chain isolation
 * - Applies basic filtering (required fields, supported chains)
 *
 * Cache behavior:
 * - staleTime: 5 minutes (data considered fresh)
 * - Auto-refetch: Every 5 minutes while the tab is visible
 * - Refetch on window focus: enabled
 *
 * @example
 * ```tsx
 * const { data: markets, isLoading, isRefetching, refetch } = useMarketsQuery();
 * ```
 */
export const useMarketsQuery = (options?: UseMarketsQueryOptions) => {
  const { customRpcUrls } = useCustomRpcContext();
  const { registryTokens, robinhoodTokens, findToken, registryReady: tokensReady, listedRevision } = useTokensQuery();
  const rpcIdentity = Object.entries(customRpcUrls).sort(([left], [right]) => Number(left) - Number(right));
  const includeUnknownTokens = options?.includeUnknownTokens ?? true;
  const enabled = options?.enabled ?? true;
  // Wait for token readiness so the costly market registry fetch does not run
  // once with bootstrap tokens and immediately restart with the full token list.
  // Do not include token readiness in the persisted key; cached market rows can render
  // while token metadata finishes, and the live query key still refetches afterward.
  const marketsCacheKey = createPersistedApiResponseKey('markets:v3', [rpcIdentity, includeUnknownTokens]);
  const legacyCacheKey = createPersistedApiResponseKey('markets:v2', [rpcIdentity, includeUnknownTokens]);
  const {
    entry: cachedMarkets,
    isReady: isPersistedCacheReady,
    write: writeCachedMarkets,
  } = usePersistedApiResponse<Market[] | MarketsSnapshot>(marketsCacheKey, legacyCacheKey);
  const cachedSnapshot = cachedMarkets?.data;
  const legacySnapshot = Array.isArray(cachedSnapshot) ? cachedSnapshot : undefined;
  const cachedData = Array.isArray(cachedSnapshot) ? undefined : cachedSnapshot;
  const previousMarkets = legacySnapshot ?? cachedData?.markets;

  const query = useQuery({
    queryKey: isPersistedCacheReady
      ? ['markets', rpcIdentity, includeUnknownTokens, registryTokens.length, listedRevision]
      : ['markets', 'persisted-cache-loading', marketsCacheKey],
    queryFn: async () => {
      const fetchErrors: Error[] = [];
      let tokenMetadataUnavailable = false;
      let robinhoodRows = cachedData?.robinhoodRows ?? [];
      const marketsByChain = new Map<SupportedNetworks, Market[]>();
      const missingNetworks = new Set<SupportedNetworks>(ALL_SUPPORTED_NETWORKS);

      const setMarketsForChain = (network: SupportedNetworks, markets: Market[]) => {
        if (markets.length === 0) {
          return;
        }

        marketsByChain.set(network, markets);
        missingNetworks.delete(network);
      };

      const partitionMarketsByChain = (markets: Market[]): Map<SupportedNetworks, Market[]> => {
        const grouped = new Map<SupportedNetworks, Market[]>();

        for (const market of markets) {
          const chainId = market.morphoBlue.chain.id;
          if (!isSupportedChain(chainId)) {
            continue;
          }

          const chainMarkets = grouped.get(chainId) ?? [];
          chainMarkets.push(market);
          grouped.set(chainId, chainMarkets);
        }

        return grouped;
      };

      try {
        const result = await fetchMonarchMarkets(undefined, customRpcUrls, {
          resolveUnknownTokens: includeUnknownTokens,
          trustedTokens: registryTokens,
          previousMarkets,
        });
        tokenMetadataUnavailable = result.tokenMetadataUnavailable;
        robinhoodRows = result.robinhoodRows;
        const monarchMarketsByChain = partitionMarketsByChain(result.markets);

        for (const [network, markets] of monarchMarketsByChain.entries()) {
          setMarketsForChain(network, markets);
        }
      } catch (error) {
        const monarchError = toError(error);
        tokenMetadataUnavailable = monarchError instanceof TokenMetadataUnavailableError;
        console.warn('Monarch multi-chain markets fetch failed. Falling back per chain to Morpho API.', monarchError);
        fetchErrors.push(monarchError);
      }

      const fetchFallbackMarketsForNetwork = async (
        network: SupportedNetworks,
      ): Promise<{ network: SupportedNetworks; markets: Market[] }> => {
        if (supportsMorphoApi(network)) {
          try {
            const morphoMarkets = await fetchMorphoMarkets(network);
            if (morphoMarkets.length > 0) {
              return {
                network,
                markets: morphoMarkets,
              };
            }

            console.warn(`Morpho markets returned empty for network ${network}.`);
          } catch (error) {
            console.warn(`Morpho markets failed for network ${network}.`, error);
            throw error;
          }
        }

        return {
          network,
          markets: [],
        };
      };

      const fallbackNetworks = Array.from(missingNetworks);
      const results = await Promise.allSettled(fallbackNetworks.map((network) => fetchFallbackMarketsForNetwork(network)));

      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          setMarketsForChain(result.value.network, result.value.markets);
        } else {
          const network = fallbackNetworks[index];
          const error = toError(result.reason);
          console.error(`Failed to fetch markets for network ${network}:`, error);
          fetchErrors.push(error);
        }
      });

      const combinedMarkets = Array.from(marketsByChain.values()).flat();
      const dedupedMarkets = Array.from(
        combinedMarkets
          .reduce((acc, market) => {
            acc.set(getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey), market);
            return acc;
          }, new Map<string, Market>())
          .values(),
      );

      // Apply basic filtering
      const filtered = dedupedMarkets
        .filter((market) => market.uniqueKey !== undefined)
        .filter((market) => market.loanAsset && market.collateralAsset)
        .filter((market) => isSupportedChain(market.morphoBlue.chain.id));

      // If everything failed, surface an error so the UI can react.
      if (filtered.length === 0 && tokenMetadataUnavailable) throw new TokenMetadataUnavailableError();
      if (filtered.length === 0 && fetchErrors.length > 0) {
        throw fetchErrors[0];
      }

      return { markets: filtered, robinhoodRows, tokenMetadataUnavailable };
    },
    staleTime: 5 * 60 * 1000, // Data is fresh for 5 minutes
    refetchInterval: options?.refetchInterval ?? 5 * 60 * 1000, // Auto-refetch every 5 minutes while visible by default
    refetchOnMount: true,
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true, // Refetch when user returns to tab by default
    initialData:
      enabled && isPersistedCacheReady && previousMarkets
        ? { markets: previousMarkets, robinhoodRows: cachedData?.robinhoodRows ?? [], tokenMetadataUnavailable: false }
        : undefined,
    // Old snapshots can paint immediately while the regular refresh saves the Robinhood rows.
    initialDataUpdatedAt:
      enabled && isPersistedCacheReady
        ? legacySnapshot || cachedData?.listedRevision !== listedRevision
          ? 0
          : cachedMarkets?.updatedAt
        : undefined,
    enabled: enabled && tokensReady && isPersistedCacheReady,
  });

  useEffect(() => {
    // A partial registry must not replace the last complete set of markets.
    if (
      !query.data ||
      query.data.tokenMetadataUnavailable ||
      query.data.markets.length === 0 ||
      !query.isSuccess ||
      !query.isFetchedAfterMount
    ) {
      return;
    }

    if (query.dataUpdatedAt <= (cachedMarkets?.updatedAt ?? 0)) {
      return;
    }

    const { markets, robinhoodRows } = query.data;
    const nextCachedMarkets = { data: { markets, robinhoodRows, listedRevision }, updatedAt: query.dataUpdatedAt };
    writeCachedMarkets(nextCachedMarkets);
  }, [
    listedRevision,
    cachedMarkets?.updatedAt,
    query.data,
    query.dataUpdatedAt,
    query.isFetchedAfterMount,
    query.isSuccess,
    writeCachedMarkets,
  ]);

  const data = useMemo(() => {
    const snapshot = query.data;
    if (!snapshot?.robinhoodRows.length || !robinhoodTokens?.length) return snapshot?.markets;
    return mapNewlyRecognizedMarkets(snapshot.robinhoodRows, snapshot.markets, findToken);
  }, [query.data, robinhoodTokens, findToken]);

  return {
    ...query,
    data,
    tokenMetadataUnavailable: !!query.data?.tokenMetadataUnavailable || query.error instanceof TokenMetadataUnavailableError,
    // Preserve the existing loading UI while the query is intentionally gated.
    isLoading: enabled && !cachedMarkets && (!tokensReady || !isPersistedCacheReady || query.isLoading),
  };
};

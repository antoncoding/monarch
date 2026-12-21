import { useMarketPageRefresh } from './useMarketPageRefresh';
import { canRefreshPages, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import { supportsMorphoApi } from '@/config/dataSources';
import {
  fetchMonarchMarkets,
  getMarketTokenInputs,
  mapDeferredMarkets,
  mapNewlyRecognizedMarkets,
  type MonarchMarketRow,
} from '@/data-sources/monarch-api/markets';
import { fetchMorphoMarkets } from '@/data-sources/morpho-api/market';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import { usePersistedApiResponse } from '@/hooks/usePersistedApiResponse';
import { marketQuoteStaleTime } from '@/utils/market-spot-rates';
import { getMarketIdentityKey } from '@/utils/market-identity';
import { ALL_SUPPORTED_NETWORKS, isSupportedChain, type SupportedNetworks } from '@/utils/networks';
import { createPersistedApiResponseKey } from '@/utils/persistedApiResponseCache';
import { resolveTokenInfos, TokenMetadataUnavailableError } from '@/utils/tokenMetadata';
import type { Market } from '@/utils/types';

const toError = (error: unknown): Error => {
  if (error instanceof Error) return error;
  return new Error(String(error));
};

type MarketsSnapshot = { listedRevision?: number; markets: Market[]; robinhoodRows: MonarchMarketRow[] };

type UseMarketsQueryOptions = {
  enabled?: boolean;
  browse?: {
    listingsLoading: boolean;
    listed?: ReadonlyMap<string, boolean>;
    coveredChains: ReadonlySet<number>;
  };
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
 * - Markets checks saved rows on the first visit, then refreshes manually.
 *   Elsewhere the registry refreshes every 5 minutes and on focus.
 *
 * @example
 * ```tsx
 * const { data: markets, isLoading, isRefetching, refetch } = useMarketsQuery();
 * ```
 */
export const useMarketsQuery = (options?: UseMarketsQueryOptions) => {
  const refreshPolicy = useMarketPageRefresh();
  const { customRpcUrls } = useCustomRpcContext();
  const { registryTokens, robinhoodTokens, findToken, registryReady: tokensReady, listedRevision } = useTokensQuery();
  const rpcIdentity = Object.entries(customRpcUrls).sort(([left], [right]) => Number(left) - Number(right));
  const includeUnknownTokens = options?.includeUnknownTokens ?? true;
  const enabled = options?.enabled ?? true;
  const browse = options?.browse;
  const deferUnknownTokens = !!browse && includeUnknownTokens;
  // Wait for token readiness so the costly market registry fetch does not run
  // once with bootstrap tokens and immediately restart with the full token list.
  // Do not include token readiness in the persisted key; cached market rows can render
  // while token metadata finishes, and the live query key still refetches afterward.
  // A filtered browse snapshot must never seed a consumer requiring every market.
  const marketsCacheKey = createPersistedApiResponseKey(deferUnknownTokens ? 'markets:browse:v1' : 'markets:v3', [
    rpcIdentity,
    includeUnknownTokens,
  ]);
  const legacyCacheKey = createPersistedApiResponseKey(deferUnknownTokens ? 'markets:v3' : 'markets:v2', [
    rpcIdentity,
    includeUnknownTokens,
  ]);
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
      ? ['markets', rpcIdentity, includeUnknownTokens, registryTokens.length, listedRevision, deferUnknownTokens]
      : ['markets', 'persisted-cache-loading', marketsCacheKey],
    queryFn: async (context) => {
      const { client, queryKey } = context;
      // Reading React Query's signal opts into cancelling on the last unmount.
      // Finish a browse refresh into the shared cache even on the detail route.
      const signal = browse ? undefined : context.signal;
      let deferredRows: MonarchMarketRow[] | undefined;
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
          deferUnknownTokens,
          signal,
        });
        deferredRows = result.deferredRows;
        // An indexed chain with no recognized tokens is not a missing chain.
        for (const row of deferredRows ?? []) missingNetworks.delete(row.chainId);
        tokenMetadataUnavailable = result.tokenMetadataUnavailable;
        robinhoodRows = result.robinhoodRows;
        const monarchMarketsByChain = partitionMarketsByChain(result.markets);

        for (const [network, markets] of monarchMarketsByChain.entries()) {
          setMarketsForChain(network, markets);
        }
      } catch (error) {
        signal?.throwIfAborted();
        // A failed refresh must not replace a complete registry with a partial
        // scan of every chain. Cold loads still have the Morpho fallback.
        if (client.getQueryData<MarketsSnapshot>(queryKey)?.markets.length) throw error;
        const monarchError = toError(error);
        tokenMetadataUnavailable = monarchError instanceof TokenMetadataUnavailableError;
        console.warn('Monarch multi-chain markets fetch failed. Falling back per chain to Morpho API.', monarchError);
        fetchErrors.push(monarchError);
      }

      signal?.throwIfAborted();
      const fallbackNetworks = Array.from(missingNetworks).filter(supportsMorphoApi);
      const results = await Promise.allSettled(fallbackNetworks.map((network) => fetchMorphoMarkets(network, signal)));

      signal?.throwIfAborted();
      for (const [index, result] of results.entries()) {
        if (result.status === 'fulfilled') {
          setMarketsForChain(fallbackNetworks[index], result.value);
        } else {
          fetchErrors.push(toError(result.reason));
        }
      }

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

      return { markets: filtered, robinhoodRows, deferredRows, tokenMetadataUnavailable };
    },
    staleTime: ({ state }) => marketQuoteStaleTime('/markets', state.dataUpdatedAt, 5 * 60_000, !!refreshPolicy),
    gcTime: typeof window === 'undefined' ? undefined : 30 * 60_000,
    refetchInterval: options?.refetchInterval ?? 5 * 60 * 1000, // Auto-refetch every 5 minutes while visible by default
    ...paginatedQueryOptions,
    retryOnMount: false,
    refetchOnWindowFocus: options?.refetchOnWindowFocus === false ? false : canRefreshPages,
    ...refreshPolicy,
    initialData:
      enabled && isPersistedCacheReady && previousMarkets
        ? {
            markets: previousMarkets,
            robinhoodRows: cachedData?.robinhoodRows ?? [],
            deferredRows: undefined,
            tokenMetadataUnavailable: false,
          }
        : undefined,
    // Old snapshots can paint immediately while the regular refresh saves the Robinhood rows.
    initialDataUpdatedAt:
      enabled && isPersistedCacheReady
        ? legacySnapshot || !cachedData?.markets[0]?.state?.ratesAsOf || cachedData.listedRevision !== listedRevision
          ? 0
          : cachedMarkets?.updatedAt
        : undefined,
    enabled: enabled && tokensReady && isPersistedCacheReady,
  });

  const { listed, coveredChains, listingsLoading } = browse ?? {};
  const rows = useMemo(() => {
    const pending = query.data?.deferredRows;
    if (!pending?.length || !listed) return pending;
    // Only a confirmed listing directory can exclude a market. On a partial
    // outage, still resolve tokens on chains without verified coverage.
    return pending.filter(
      (row) => !coveredChains?.has(row.chainId) || listed.get(getMarketIdentityKey(row.chainId, row.marketId)) === true,
    );
  }, [query.data?.deferredRows, listed, coveredChains]);
  const inputs = useMemo(() => (rows?.length ? getMarketTokenInputs(rows) : []), [rows]);
  const scope = useMemo(() => createPersistedApiResponseKey('market-token-inputs', inputs), [inputs]);
  const metadata = useQuery({
    queryKey: ['market-token-infos', scope, registryTokens.length, listedRevision],
    // Keep this fill alive on Back too. A changed balance does not invalidate
    // a token descriptor, and metadata must never hold the quote query open.
    queryFn: () => resolveTokenInfos(inputs, {}, { trustedTokens: registryTokens, background: true }),
    enabled: enabled && !!inputs.length && !listingsLoading,
    staleTime: 30 * 60_000,
    gcTime: typeof window === 'undefined' ? undefined : 30 * 60_000,
    ...paginatedQueryOptions,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const isLoadingMore = !!inputs.length && metadata.isPending;
  const tokenMetadataUnavailable =
    !!query.data?.tokenMetadataUnavailable ||
    query.error instanceof TokenMetadataUnavailableError ||
    (!!inputs.length && (metadata.isError || !!metadata.data?.unavailableTokenKeys.size));
  const markets = useMemo(() => {
    if (!query.data || !rows?.length) return query.data?.markets;
    const extra = mapDeferredMarkets(rows, previousMarkets, metadata.data);
    return extra.length ? [...query.data.markets, ...extra] : query.data.markets;
  }, [query.data, rows, previousMarkets, metadata.data]);

  useEffect(() => {
    // Never persist an incomplete result over the last successful snapshot.
    if (
      !query.data ||
      !markets?.length ||
      isLoadingMore ||
      tokenMetadataUnavailable ||
      !query.isSuccess ||
      query.dataUpdatedAt <= (cachedMarkets?.updatedAt ?? 0)
    )
      return;
    writeCachedMarkets({ data: { markets, robinhoodRows: query.data.robinhoodRows, listedRevision }, updatedAt: query.dataUpdatedAt });
  }, [
    listedRevision,
    cachedMarkets?.updatedAt,
    query.data,
    query.dataUpdatedAt,
    query.isSuccess,
    markets,
    isLoadingMore,
    tokenMetadataUnavailable,
    writeCachedMarkets,
  ]);

  const data = useMemo(() => {
    if (!markets || !query.data?.robinhoodRows.length || !robinhoodTokens?.length) return markets;
    return mapNewlyRecognizedMarkets(query.data.robinhoodRows, markets, findToken);
  }, [markets, query.data, robinhoodTokens, findToken]);

  return {
    ...query,
    data,
    isLoadingMore,
    // A token revision can force initialDataUpdatedAt to zero. Keep the
    // snapshot's actual age visible while the replacement is being prepared.
    dataUpdatedAt: query.dataUpdatedAt || cachedMarkets?.updatedAt || 0,
    isRefetching: query.isRefetching || (enabled && !!previousMarkets && !tokensReady && !query.isPaused),
    tokenMetadataUnavailable,
    retryMetadata: tokenMetadataUnavailable && inputs.length ? metadata.refetch : undefined,
    isLoading: enabled && !cachedMarkets && (!tokensReady || !isPersistedCacheReady || query.isLoading),
  };
};

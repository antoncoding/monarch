import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Address } from 'viem';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchMonarchMarketsByIds, fetchMonarchUserPositionMarketsForNetworks } from '@/data-sources/monarch-api';
import { fetchMorphoMarketsByIds } from '@/data-sources/morpho-api/market';
import { fetchMorphoUserPositionMarkets, fetchMorphoUserPositionMarketsForNetworks } from '@/data-sources/morpho-api/positions';
import { getMarketIdentityKey } from '@/utils/market-identity';
import { getMarketDetailCacheKey } from '@/utils/marketDetailCacheKey';
import { ALL_SUPPORTED_NETWORKS, type SupportedNetworks } from '@/utils/networks';
import { FAILURE_COOLDOWN_MS, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { fetchLatestPositionSnapshotsWithOraclePrices, type PositionSnapshot, type PositionMarketOracleInput } from '@/utils/positions';
import { getClient } from '@/utils/rpc';
import type { Market, MarketPosition, SupplyPositionHistory } from '@/utils/types';
import { isSupplyPositionTransaction } from '@/utils/transactionGrouping';
import { useApiResponseCache } from '@/stores/useApiResponseCache';
import { useUserMarketsCache } from '@/stores/useUserMarketsCache';
import { useCustomRpc } from '@/stores/useCustomRpc';
import { getBlacklistedMarketKeys, useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';
import { fetchAllUserTransactions } from './queries/fetchUserTransactions';

// Type for market key and chain identifier
type PositionMarket = {
  marketUniqueKey: string;
  chainId: number;
  hasSupplyHistory?: boolean;
  supplyHistory?: SupplyPositionHistory;
};

export type UserPositionMarketHint = PositionMarket & {
  market?: Market;
};

type UseUserPositionsOptions = {
  marketHints?: UserPositionMarketHint[];
  sourceMarketKeysProvided?: boolean;
};

const EMPTY_MARKET_HINTS: UserPositionMarketHint[] = [];
const POSITION_MARKET_DETAIL_STALE_TIME_MS = 30_000;

type PositionsFetchSource = 'morpho-api';

export class PositionsFetchError extends Error {
  network: SupportedNetworks;
  source: PositionsFetchSource;
  override cause?: unknown;

  constructor({
    network,
    source,
    cause,
  }: {
    network: SupportedNetworks;
    source: PositionsFetchSource;
    cause?: unknown;
  }) {
    super(`[Positions] Failed to fetch source markets for network ${network} via ${source}`);
    this.name = 'PositionsFetchError';
    this.network = network;
    this.source = source;
    this.cause = cause;
  }
}

// Type returned by the first query
type InitialDataResponse = {
  finalMarketKeys: PositionMarket[];
  sourceError?: Error;
};

type PositionMarketSourceResult = {
  markets: PositionMarket[];
  needsTransactionHistory: boolean;
  error?: Error;
};

// Type for the final processed position data
type EnhancedMarketPosition = MarketPosition;

export const positionKeys = {
  all: ['positions'] as const,
  // Key for the initial fetch of relevant market keys
  initialData: (user: string) => [...positionKeys.all, 'initialData', user] as const,
  // Key for fetching the on-chain snapshot state for a specific market (used internally by queryClient)
  snapshot: (marketKey: string, userAddress: string, chainId: number) =>
    [...positionKeys.all, 'snapshot', marketKey, userAddress, chainId] as const,
  // Key for the final enhanced position data, dependent on initialData result
  enhanced: (user: string | undefined, initialData: InitialDataResponse | undefined, showEmpty: boolean) =>
    [
      'enhanced-positions',
      user,
      showEmpty ? 'include-empty' : 'active-only',
      initialData?.finalMarketKeys
        .map((k) => {
          const history = k.supplyHistory;
          const historyIdentity = history
            ? [
                history.lastSupplyActivityTimestamp,
                history.lastSupplyActivityBlockNumber,
                history.lastSupplyActivityLogIndex,
                history.supplyAssetsPrincipal,
                history.totalSuppliedAssets,
                history.totalWithdrawnAssets,
                history.supplyWeightedAssetsSeconds,
                history.supplyActiveSeconds,
              ].join(':')
            : k.hasSupplyHistory
              ? 'history'
              : 'active';

          return `${k.marketUniqueKey.toLowerCase()}-${k.chainId}-${historyIdentity}`;
        })
        .sort()
        .join(','),
    ] as const,
};

// --- Helper Fetch Function --- //

const fetchSourceMarketKeysForNetwork = async (user: string, network: SupportedNetworks): Promise<PositionMarket[]> => {
  if (!supportsMorphoApi(network)) {
    return [];
  }

  try {
    return await fetchMorphoUserPositionMarkets(user, network);
  } catch (error) {
    console.error(`Failed to fetch positions via Morpho API for network ${network}:`, error);
    throw new PositionsFetchError({
      network,
      source: 'morpho-api',
      cause: error,
    });
  }
};

const appendFulfilledPositionMarkets = (
  results: PromiseSettledResult<PositionMarket[]>[],
  sourcePositionMarkets: PositionMarket[],
  fetchErrors: Error[],
): void => {
  for (const result of results) {
    if (result.status === 'fulfilled') {
      for (const market of result.value) sourcePositionMarkets.push(market);
      continue;
    }

    fetchErrors.push(result.reason instanceof Error ? result.reason : new Error(String(result.reason)));
  }
};

// A transport outage affects every chain. A GraphQL error may only affect the batch.
const unavailableResponse =
  /^(?:Monarch API request failed|Network response was not ok from Morpho API): (?:401|403|429|5\d\d|timeout|browser request limit)/;
const isProviderUnavailable = (error: unknown): error is Error =>
  error instanceof TypeError || (error instanceof Error && (error.name === 'TimeoutError' || unavailableResponse.test(error.message)));

// Fetches market keys only from Monarch and Morpho API sources.
const fetchSourceMarketKeys = async (
  user: string,
  chainIds: SupportedNetworks[] | undefined,
  signal: AbortSignal,
): Promise<PositionMarketSourceResult> => {
  const networksToFetch = chainIds ?? ALL_SUPPORTED_NETWORKS;
  let monarchError: Error;

  try {
    return {
      markets: await fetchMonarchUserPositionMarketsForNetworks(user, networksToFetch, signal),
      needsTransactionHistory: false,
    };
  } catch (error) {
    signal.throwIfAborted();
    console.error('[Positions] Failed batched Monarch position lookup, falling back to Morpho API strategy:', error);
    monarchError = error instanceof Error ? error : new Error(String(error));
  }

  const morphoApiNetworks = networksToFetch.filter((network) => supportsMorphoApi(network));
  const sourcePositionMarkets: PositionMarket[] = [];
  const fetchErrors: Error[] = [];

  if (morphoApiNetworks.length > 0) {
    const startedAt = Date.now();
    try {
      sourcePositionMarkets.push(...(await fetchMorphoUserPositionMarketsForNetworks(user, morphoApiNetworks, signal)));

      if (process.env.NODE_ENV !== 'production') {
        console.info(
          `[Positions] Batched Morpho market-key fetch for ${morphoApiNetworks.length} chains completed in ${Date.now() - startedAt}ms`,
        );
      }
    } catch (error) {
      signal.throwIfAborted();
      if (isProviderUnavailable(error)) {
        // History can still recover closed positions if Monarch only failed its position query.
        return { markets: [], needsTransactionHistory: !isProviderUnavailable(monarchError), error };
      }
      console.error('[Positions] Failed batched Morpho position lookup, falling back to per-network strategy:', error);
      const morphoResults = await Promise.allSettled(morphoApiNetworks.map((network) => fetchSourceMarketKeysForNetwork(user, network)));
      appendFulfilledPositionMarkets(morphoResults, sourcePositionMarkets, fetchErrors);
    }
  }

  return {
    markets: sourcePositionMarkets,
    needsTransactionHistory: true,
    error: fetchErrors[0] ?? (morphoApiNetworks.length < networksToFetch.length ? monarchError : undefined),
  };
};

const appendUniquePositionMarkets = (markets: PositionMarket[], positionMarkets: Map<string, PositionMarket>): void => {
  for (const market of markets) {
    const key = `${market.marketUniqueKey.toLowerCase()}-${market.chainId}`;
    const existingMarket = positionMarkets.get(key);
    positionMarkets.set(key, {
      ...market,
      hasSupplyHistory: Boolean(existingMarket?.hasSupplyHistory || market.hasSupplyHistory),
      supplyHistory: market.supplyHistory ?? existingMarket?.supplyHistory,
    });
  }
};

const getPositionMarketKey = (market: PositionMarket): string => `${market.marketUniqueKey.toLowerCase()}-${market.chainId}`;

const fetchSupplyTransactionMarketKeys = async (
  user: string,
  chainIds: SupportedNetworks[] | undefined,
  signal: AbortSignal,
): Promise<Pick<PositionMarketSourceResult, 'markets' | 'error'>> => {
  const networksToFetch = chainIds ?? ALL_SUPPORTED_NETWORKS;
  // Closed supply positions have zero current state, so all-time supply/withdraw history is
  // the durable source of exited market IDs before the transaction query can be scoped by positions.
  const transactionResults = await Promise.allSettled(
    networksToFetch.map(async (chainId) => {
      const response = await fetchAllUserTransactions(
        {
          userAddress: [user],
          chainId,
        },
        undefined,
        signal,
      );

      if (response.error && response.items.length === 0) {
        throw new Error(response.error);
      }

      return response.items
        .filter(isSupplyPositionTransaction)
        .map((transaction) => transaction.data?.market?.uniqueKey)
        .filter((marketUniqueKey): marketUniqueKey is string => Boolean(marketUniqueKey))
        .map((marketUniqueKey) => ({
          marketUniqueKey,
          chainId,
          hasSupplyHistory: true,
        }));
    }),
  );

  const markets: PositionMarket[] = [];
  const errors: Error[] = [];
  appendFulfilledPositionMarkets(transactionResults, markets, errors);
  return { markets, error: errors[0] };
};

const fetchPositionMarketShells = async (
  marketInfos: PositionMarket[],
  customRpcUrls: Partial<Record<SupportedNetworks, string>>,
  signal: AbortSignal,
): Promise<Market[]> => {
  let markets: Market[] = [];
  try {
    markets = await fetchMonarchMarketsByIds(marketInfos, customRpcUrls, signal);
  } catch (error) {
    signal.throwIfAborted();
    console.warn('[Positions] Failed to fetch Monarch market shells:', error);
  }

  const foundKeys = new Set(markets.map((market) => getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey)));
  const missing = marketInfos.filter((market) => !foundKeys.has(getMarketIdentityKey(market.chainId, market.marketUniqueKey)));
  try {
    markets.push(...(await fetchMorphoMarketsByIds(missing, signal)));
  } catch (error) {
    if (markets.length === 0) throw error;
    console.warn('[Positions] Failed to fetch fallback market shells:', error);
  }
  return markets;
};

// --- Main Hook --- //

const useUserPositions = (
  user: string | undefined,
  showEmpty = false,
  chainIds?: SupportedNetworks[],
  options: UseUserPositionsOptions = {},
) => {
  const queryClient = useQueryClient();
  const marketHints = options.marketHints ?? EMPTY_MARKET_HINTS;
  const hasMarketHints = marketHints.length > 0;
  const marketHintsSignature = useMemo(
    () =>
      marketHints
        .map((hint) => getPositionMarketKey(hint))
        .sort()
        .join(','),
    [marketHints],
  );
  const { getUserMarkets, batchAddUserMarkets } = useUserMarketsCache(user);
  const { customRpcUrls } = useCustomRpc();
  const { customBlacklistedMarkets, showBlacklistedPositions } = useBlacklistedMarkets();
  const chainIdsSignature = chainIds?.join(',') ?? 'all';
  const cachedMarketDetailsByKey = useApiResponseCache((state) => state.marketDetailsByKey);
  const setCachedMarketDetail = useApiResponseCache((state) => state.setMarketDetail);
  const blacklistedPositionMarketKeys = useMemo(() => getBlacklistedMarketKeys(customBlacklistedMarkets), [customBlacklistedMarkets]);
  const blacklistedPositionKeysSignature = useMemo(
    () => (showBlacklistedPositions ? '' : Array.from(blacklistedPositionMarketKeys).sort().join(',')),
    [blacklistedPositionMarketKeys, showBlacklistedPositions],
  );
  const filterBlacklistedPositionMarkets = useCallback(
    (markets: PositionMarket[]) => {
      if (showBlacklistedPositions) {
        return markets;
      }

      return markets.filter((market) => !blacklistedPositionMarketKeys.has(market.marketUniqueKey.toLowerCase()));
    },
    [blacklistedPositionMarketKeys, showBlacklistedPositions],
  );
  const filterBlacklistedEnhancedPositions = useCallback(
    (positions: EnhancedMarketPosition[] | undefined) => {
      if (showBlacklistedPositions || !positions) {
        return positions;
      }

      return positions.filter((position) => {
        const marketKey = position.market?.uniqueKey;
        return !marketKey || !blacklistedPositionMarketKeys.has(marketKey.toLowerCase());
      });
    },
    [blacklistedPositionMarketKeys, showBlacklistedPositions],
  );

  const readCachedPositionMarkets = useCallback(() => {
    if (hasMarketHints) return [];
    const cachedMarkets = getUserMarkets();
    return chainIds ? cachedMarkets.filter((market) => chainIds.includes(market.chainId as SupportedNetworks)) : cachedMarkets;
  }, [chainIds, getUserMarkets, hasMarketHints]);

  // 1. Query for relevant market keys, seeded from local cache so refreshes do not block first paint.
  const {
    data: initialData,
    isLoading: isLoadingInitialData,
    isRefetching: isRefetchingInitialData,
    error: initialError,
  } = useQuery<InitialDataResponse>({
    queryKey: [
      ...positionKeys.initialData(user ?? ''),
      showEmpty ? 'include-empty' : 'active-only',
      chainIdsSignature,
      marketHintsSignature,
      options.sourceMarketKeysProvided ? 'provided-source-market-keys' : 'discovered-source-market-keys',
      showBlacklistedPositions ? 'include-blacklisted-markets' : 'exclude-blacklisted-markets',
      blacklistedPositionKeysSignature,
    ],
    queryFn: async ({ queryKey, signal }) => {
      if (!user) throw new Error('Assertion failed: User should be defined here.');

      let sourceMarketKeys: PositionMarket[];
      let transactionMarketKeys: PositionMarket[] = [];
      let sourceError: Error | undefined;

      if (options.sourceMarketKeysProvided) {
        sourceMarketKeys = marketHints;
      } else if (hasMarketHints) {
        const sourceResult = await fetchSourceMarketKeys(user, chainIds, signal);
        sourceError = sourceResult.error;
        const hintedMarketKeys = new Set(marketHints.map(getPositionMarketKey));
        sourceMarketKeys = [...marketHints, ...sourceResult.markets.filter((market) => hintedMarketKeys.has(getPositionMarketKey(market)))];
      } else {
        const sourceResult = await fetchSourceMarketKeys(user, chainIds, signal);
        sourceError = sourceResult.error;
        sourceMarketKeys = sourceResult.markets;
        if (showEmpty && sourceResult.needsTransactionHistory) {
          const history = await fetchSupplyTransactionMarketKeys(user, chainIds, signal);
          transactionMarketKeys = history.markets;
          sourceError ??= history.error;
        }
      }

      signal.throwIfAborted();
      const uniqueMarketsMap = new Map<string, PositionMarket>();
      appendUniquePositionMarkets(sourceMarketKeys, uniqueMarketsMap);
      appendUniquePositionMarkets(transactionMarketKeys, uniqueMarketsMap);
      // A failed refresh must not replace lifetime aggregates with ID-only local hints.
      if (sourceError && !uniqueMarketsMap.size && queryClient.getQueryData(queryKey)) throw sourceError;
      appendUniquePositionMarkets(readCachedPositionMarkets(), uniqueMarketsMap);

      const finalMarketKeys = filterBlacklistedPositionMarkets(Array.from(uniqueMarketsMap.values()));
      if (sourceError && finalMarketKeys.length === 0) throw sourceError;
      return { finalMarketKeys, sourceError };
    },
    enabled: !!user,
    initialData: () => {
      if (showEmpty) return undefined;
      const finalMarketKeys = filterBlacklistedPositionMarkets(hasMarketHints ? marketHints : readCachedPositionMarkets());
      return finalMarketKeys.length > 0 ? { finalMarketKeys } : undefined;
    },
    initialDataUpdatedAt: 0,
    ...paginatedQueryOptions,
    // Partial rows are a query success, but their source failed too.
    staleTime: ({ state }) => (state.data?.sourceError ? FAILURE_COOLDOWN_MS : 0),
  });

  // 2. Query for enhanced position data (snapshots), dependent on initialData
  const {
    data: enhancedPositions,
    error: enhancedError,
    isLoading: isLoadingEnhanced,
    isRefetching: isRefetchingEnhanced,
  } = useQuery<EnhancedMarketPosition[]>({
    queryKey: positionKeys.enhanced(user, initialData, showEmpty),
    queryFn: async ({ signal }) => {
      if (!initialData || !user) throw new Error('Assertion failed: initialData/user should be defined here.');

      const { finalMarketKeys } = initialData;

      // Group markets by chainId for batched fetching
      const marketsByChain = new Map<number, PositionMarket[]>();
      for (const marketInfo of finalMarketKeys) {
        const existing = marketsByChain.get(marketInfo.chainId) ?? [];
        existing.push(marketInfo);
        marketsByChain.set(marketInfo.chainId, existing);
      }

      // Build market data from targeted hints and persisted market details.
      const marketDataMap = new Map<string, Market>();
      for (const hint of marketHints) {
        if (hint.market) {
          marketDataMap.set(getMarketIdentityKey(hint.chainId, hint.marketUniqueKey), hint.market);
        }
      }

      for (const cachedResponse of Object.values(cachedMarketDetailsByKey)) {
        // Position live APY comes from market state, so persisted details must
        // follow the same short freshness window as the market-detail query.
        if (Date.now() - cachedResponse.updatedAt > POSITION_MARKET_DETAIL_STALE_TIME_MS) {
          continue;
        }

        const market = cachedResponse.data;
        if (!market?.uniqueKey || !market.morphoBlue?.chain?.id) {
          continue;
        }

        const key = getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey);
        if (!marketDataMap.has(key)) {
          marketDataMap.set(key, market);
        }
      }

      const missingMarketKeys = finalMarketKeys.filter(
        (marketInfo) => !marketDataMap.has(getMarketIdentityKey(marketInfo.chainId, marketInfo.marketUniqueKey)),
      );

      if (missingMarketKeys.length > 0) {
        const fetchedMarkets = await fetchPositionMarketShells(missingMarketKeys, customRpcUrls, signal);
        signal.throwIfAborted();
        for (const market of fetchedMarkets) {
          marketDataMap.set(getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey), market);
          setCachedMarketDetail(getMarketDetailCacheKey(market.morphoBlue.chain.id, market.uniqueKey), market);
        }
      }

      // Fetch snapshots for each chain using batched multicall
      const allSnapshots = new Map<string, PositionSnapshot>();
      const allOraclePrices = new Map<string, string | null>();
      await Promise.all(
        Array.from(marketsByChain.entries()).map(async ([chainId, markets]) => {
          const publicClient = getClient(chainId as SupportedNetworks, customRpcUrls[chainId as SupportedNetworks] ?? undefined);
          if (!publicClient) {
            console.error(`[Positions] No public client available for chain ${chainId}`);
            return;
          }

          const marketInputs: PositionMarketOracleInput[] = markets.map((marketInfo) => ({
            marketUniqueKey: marketInfo.marketUniqueKey,
            oracleAddress: marketDataMap.get(getMarketIdentityKey(marketInfo.chainId, marketInfo.marketUniqueKey))?.oracleAddress ?? null,
          }));
          const { snapshots, oraclePrices } = await fetchLatestPositionSnapshotsWithOraclePrices(
            marketInputs,
            user as Address,
            chainId,
            publicClient,
          );

          // Merge into allSnapshots
          snapshots.forEach((snapshot, marketId) => {
            allSnapshots.set(getMarketIdentityKey(chainId, marketId), snapshot);
          });
          oraclePrices.forEach((oraclePrice, marketId) => {
            allOraclePrices.set(getMarketIdentityKey(chainId, marketId), oraclePrice);
          });
        }),
      );

      // Combine market data with snapshots
      const validPositions: EnhancedMarketPosition[] = [];
      let hasUnavailablePositions = false;
      for (const marketInfo of finalMarketKeys) {
        const marketKey = getMarketIdentityKey(marketInfo.chainId, marketInfo.marketUniqueKey);
        const market = marketDataMap.get(marketKey);
        const snapshot = allSnapshots.get(marketKey);

        if (!market || !snapshot) {
          hasUnavailablePositions = true;
          continue;
        }

        const hasSupply = snapshot.supplyShares.toString() !== '0';
        const hasBorrow = snapshot.borrowShares.toString() !== '0';
        const hasCollateral = snapshot.collateral.toString() !== '0';

        if (showEmpty || hasSupply || hasBorrow || hasCollateral) {
          validPositions.push({
            state: snapshot,
            market: market,
            oraclePrice: allOraclePrices.get(marketKey) ?? null,
            hasSupplyHistory: marketInfo.hasSupplyHistory,
            supplyHistory: marketInfo.supplyHistory,
          });
        }
      }

      if (hasUnavailablePositions && validPositions.length === 0) {
        throw new Error('Could not load position balances and market details');
      }

      // Update market cache
      const marketsToCache = validPositions
        .filter((position) => position.market?.uniqueKey && position.market?.morphoBlue?.chain?.id)
        .map((position) => ({
          marketUniqueKey: position.market.uniqueKey,
          chainId: position.market.morphoBlue.chain.id,
        }));

      if (marketsToCache.length > 0) {
        batchAddUserMarkets(marketsToCache);
      }

      return validPositions;
    },
    ...paginatedQueryOptions,
    enabled: !!initialData && !!user,
    placeholderData: (previousData, previousQuery) => {
      // Keep mounted rows during same-account market-key refreshes, but never across account changes.
      const previousUser = typeof previousQuery?.queryKey[1] === 'string' ? previousQuery.queryKey[1].toLowerCase() : undefined;
      const currentUser = user?.toLowerCase();

      if (!currentUser || previousUser !== currentUser || !previousData || previousData.length === 0) {
        return undefined;
      }

      return filterBlacklistedEnhancedPositions(previousData);
    },
    staleTime: 30_000,
    gcTime: 5 * 60 * 1000,
  });

  // Refetch function targets both the initial data and enhanced queries
  const refetch = useCallback(
    async (onSuccess?: () => void) => {
      try {
        await queryClient.invalidateQueries({
          queryKey: positionKeys.initialData(user ?? ''),
        });
        await queryClient.invalidateQueries({
          queryKey: ['enhanced-positions', user],
        });
        onSuccess?.();
      } catch (error) {
        console.error('[Positions] Error during manual refetch:', error);
      }
    },
    [queryClient, user],
  );

  // Combine refetching states
  const isRefetching = isRefetchingInitialData || isRefetchingEnhanced;

  const loading = Boolean(user) && (isLoadingInitialData || (isLoadingEnhanced && !enhancedPositions));

  return {
    data: filterBlacklistedEnhancedPositions(enhancedPositions) ?? [],
    loading,
    isRefetching,
    positionsError: initialError ?? enhancedError ?? initialData?.sourceError ?? null,
    refetch,
  };
};

export default useUserPositions;

import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Address } from 'viem';
import { getLiveMarketQuote } from '@/data-sources/rpc/market';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchMonarchUserPositionMarketsForNetworks } from '@/data-sources/monarch-api';
import { fetchMorphoPortfolioPositions } from '@/data-sources/morpho-api/positions';
import { isMarketRegistryEntryAllowed } from '@/utils/markets';
import { getMarketIdentityKey } from '@/utils/market-identity';
import { applyLiveMarketQuote, applyNewerMarketRates, applyNewerMarketRow } from '@/utils/market-spot-rates';
import { getMarketDetailCacheKey } from '@/utils/marketDetailCacheKey';
import { ALL_SUPPORTED_NETWORKS, type SupportedNetworks } from '@/utils/networks';
import { canRefreshPages, FAILURE_COOLDOWN_MS, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import {
  fetchLatestPositionSnapshotsWithOraclePrices,
  positionStateFromShares,
  type PositionSnapshot,
  type PositionMarketOracleInput,
} from '@/utils/positions';
import { getAnalyticsClient } from '@/utils/rpc';
import type { Market, MarketPosition, SupplyPositionHistory } from '@/utils/types';
import { isSupplyPositionTransaction } from '@/utils/transactionGrouping';
import { useApiResponseCache } from '@/stores/useApiResponseCache';
import { useUserMarketsCache } from '@/stores/useUserMarketsCache';
import { useCustomRpc } from '@/stores/useCustomRpc';
import { getBlacklistedMarketKeys, useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';
import { fetchMarketShells } from './queries/fetchMarketShells';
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
  allowIndexedBalances?: boolean;
  marketHints?: UserPositionMarketHint[];
  sourceMarketKeysProvided?: boolean;
};

const EMPTY_MARKET_HINTS: UserPositionMarketHint[] = [];
const POSITION_MARKET_DETAIL_STALE_TIME_MS = 30_000;

// Type returned by the first query
type IndexedPositions = Awaited<ReturnType<typeof fetchMorphoPortfolioPositions>>;
type InitialDataResponse = {
  indexed?: IndexedPositions;
  finalMarketKeys: PositionMarket[];
  sourceError?: Error;
};

type PositionMarketSourceResult = {
  indexed?: IndexedPositions;
  markets: PositionMarket[];
  needsTransactionHistory: boolean;
  error?: Error;
};

// Type for the final processed position data
type EnhancedPositions = { positions: MarketPosition[]; incomplete: boolean };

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
                history.indexedSupplyShares,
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

  // The REST list covers all supported chains. Replaying a failed request
  // once per chain only amplifies outages.
  try {
    const indexed = await fetchMorphoPortfolioPositions(user, networksToFetch, signal);
    return {
      indexed,
      markets: indexed.markets,
      needsTransactionHistory: true,
      error: networksToFetch.every(supportsMorphoApi) ? undefined : monarchError,
    };
  } catch (error) {
    signal.throwIfAborted();
    return {
      markets: [],
      // Either provider may still have usable history after a query-specific error.
      needsTransactionHistory: !(isProviderUnavailable(monarchError) && isProviderUnavailable(error)),
      error: error instanceof Error ? error : monarchError,
    };
  }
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
  const response = await fetchAllUserTransactions({ userAddress: [user] }, networksToFetch, undefined, signal);
  const markets: PositionMarket[] = [];
  for (const tx of response.items) {
    const marketUniqueKey = tx.data?.market?.uniqueKey;
    if (marketUniqueKey && tx.chainId && isSupplyPositionTransaction(tx)) {
      markets.push({ marketUniqueKey, chainId: tx.chainId, hasSupplyHistory: true });
    }
  }
  return { markets, error: response.error ? new Error(response.error) : undefined };
};

function canValueShares(market: Market, shares: Pick<PositionSnapshot, 'supplyShares' | 'borrowShares'>) {
  const totals = market.state;
  return (
    [totals.supplyAssets, totals.supplyShares, totals.borrowAssets, totals.borrowShares].every(
      (n) => typeof n === 'string' && /^\d{1,78}$/.test(n),
    ) &&
    BigInt(shares.supplyShares) <= BigInt(totals.supplyShares) &&
    BigInt(shares.borrowShares) <= BigInt(totals.borrowShares)
  );
}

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
  const setCachedMarketDetails = useApiResponseCache((state) => state.setMarketDetails);
  const blacklistedPositionMarketKeys = useMemo(() => getBlacklistedMarketKeys(customBlacklistedMarkets), [customBlacklistedMarkets]);
  // Visibility is a local preference. Hydration or edits must not restart
  // discovery, including its REST and transaction-history fallbacks.
  const selectVisibleMarkets = useCallback(
    (data: InitialDataResponse) => {
      // Count the account's deduplicated markets before filtering. The eye
      // must remain available even when every position is hidden.
      const allowed = data.finalMarketKeys.filter(
        ({ marketUniqueKey }) => !blacklistedPositionMarketKeys.has(marketUniqueKey.toLowerCase()),
      );
      return {
        ...data,
        finalMarketKeys: showBlacklistedPositions ? data.finalMarketKeys : allowed,
        blacklistedPositionCount: data.finalMarketKeys.length - allowed.length,
      };
    },
    [showBlacklistedPositions, blacklistedPositionMarketKeys],
  );
  const filterBlacklistedEnhancedPositions = useCallback(
    (positions: MarketPosition[] | undefined) => {
      return positions?.filter(
        ({ market }) =>
          isMarketRegistryEntryAllowed({
            loanAssetAddress: market.loanAsset?.address,
            collateralAssetAddress: market.collateralAsset?.address,
            irmAddress: market.irmAddress,
          }) &&
          (showBlacklistedPositions || !blacklistedPositionMarketKeys.has(market.uniqueKey.toLowerCase())),
      );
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
    refetch: refetchInitialData,
    isLoading: isLoadingInitialData,
    isRefetching: isRefetchingInitialData,
    error: initialError,
  } = useQuery<InitialDataResponse, Error, ReturnType<typeof selectVisibleMarkets>>({
    queryKey: [
      ...positionKeys.initialData(user ?? ''),
      showEmpty ? 'include-empty' : 'active-only',
      chainIdsSignature,
      marketHintsSignature,
      options.sourceMarketKeysProvided ? 'provided-source-market-keys' : 'discovered-source-market-keys',
    ],
    select: selectVisibleMarkets,
    queryFn: async ({ queryKey, signal }) => {
      if (!user) throw new Error('Assertion failed: User should be defined here.');

      let sourceMarketKeys: PositionMarket[];
      let transactionMarketKeys: PositionMarket[] = [];
      let sourceError: Error | undefined;
      let indexed: IndexedPositions | undefined;

      if (options.sourceMarketKeysProvided) {
        sourceMarketKeys = marketHints;
      } else if (hasMarketHints) {
        const sourceResult = await fetchSourceMarketKeys(user, chainIds, signal);
        indexed = sourceResult.indexed;
        sourceError = sourceResult.error;
        const hintedMarketKeys = new Set(marketHints.map(getPositionMarketKey));
        sourceMarketKeys = [...marketHints, ...sourceResult.markets.filter((market) => hintedMarketKeys.has(getPositionMarketKey(market)))];
      } else {
        const sourceResult = await fetchSourceMarketKeys(user, chainIds, signal);
        indexed = sourceResult.indexed;
        sourceError = sourceResult.error;
        sourceMarketKeys = sourceResult.markets;
        if (showEmpty && sourceResult.needsTransactionHistory) {
          try {
            const history = await fetchSupplyTransactionMarketKeys(user, chainIds, signal);
            transactionMarketKeys = history.markets;
            sourceError ??= history.error;
          } catch (error) {
            sourceError ??= error instanceof Error ? error : new Error('Position history unavailable');
          }
        }
      }

      signal.throwIfAborted();
      const uniqueMarketsMap = new Map<string, PositionMarket>();
      appendUniquePositionMarkets(sourceMarketKeys, uniqueMarketsMap);
      appendUniquePositionMarkets(transactionMarketKeys, uniqueMarketsMap);
      // A failed refresh must not replace lifetime aggregates with ID-only local hints.
      if (sourceError && !uniqueMarketsMap.size && queryClient.getQueryData(queryKey)) throw sourceError;
      appendUniquePositionMarkets(readCachedPositionMarkets(), uniqueMarketsMap);

      const finalMarketKeys = Array.from(uniqueMarketsMap.values());
      if (sourceError && finalMarketKeys.length === 0) throw sourceError;
      return { finalMarketKeys, sourceError, indexed };
    },
    enabled: !!user,
    initialData: () => {
      if (showEmpty) return undefined;
      const finalMarketKeys = hasMarketHints ? marketHints : readCachedPositionMarkets();
      return finalMarketKeys.length > 0 ? { finalMarketKeys } : undefined;
    },
    initialDataUpdatedAt: 0,
    ...paginatedQueryOptions,
    // Partial rows are a query success, but their source failed too.
    staleTime: ({ state }) => (state.data?.sourceError ? FAILURE_COOLDOWN_MS : 0),
  });

  // 2. Query for enhanced position data (snapshots), dependent on initialData
  const {
    data: enhanced,
    dataUpdatedAt: balancesUpdatedAt,
    error: enhancedError,
    isPlaceholderData,
    isLoading: isLoadingEnhanced,
    isRefetching: isRefetchingEnhanced,
  } = useQuery<EnhancedPositions>({
    // Read-only estimates must not occupy the transaction consumers' cache entry.
    queryKey: [...positionKeys.enhanced(user, initialData, showEmpty), customRpcUrls, ...(options.allowIndexedBalances ? ['display'] : [])],
    queryFn: async ({ client, queryKey, signal }) => {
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
        const fetchedMarkets = await fetchMarketShells(missingMarketKeys, customRpcUrls, signal);
        signal.throwIfAborted();
        for (const [key, market] of fetchedMarkets) {
          marketDataMap.set(key, market);
        }
      }

      // Fetch snapshots for each chain using batched multicall
      const allSnapshots = new Map<string, PositionSnapshot>();
      const allOraclePrices = new Map<string, string | null>();
      await Promise.all(
        Array.from(marketsByChain.entries()).map(async ([chainId, markets]) => {
          const network = chainId as SupportedNetworks;
          const publicClient = getAnalyticsClient(network, customRpcUrls[network], signal);
          const marketInputs: PositionMarketOracleInput[] = markets.map((marketInfo) => ({
            marketUniqueKey: marketInfo.marketUniqueKey,
            oracleAddress: marketDataMap.get(getMarketIdentityKey(marketInfo.chainId, marketInfo.marketUniqueKey))?.oracleAddress ?? null,
          }));
          const { snapshots, oraclePrices, marketBalances } = await fetchLatestPositionSnapshotsWithOraclePrices(
            marketInputs,
            user as Address,
            chainId,
            publicClient,
          );

          marketBalances.forEach((balances, marketId) => {
            const key = getMarketIdentityKey(chainId, marketId);
            const market = marketDataMap.get(key);
            const live = market && getLiveMarketQuote(market, balances);
            if (market && live) marketDataMap.set(key, applyLiveMarketQuote(market, live));
          });

          snapshots.forEach((snapshot, marketId) => {
            allSnapshots.set(getMarketIdentityKey(chainId, marketId), snapshot);
          });
          oraclePrices.forEach((oraclePrice, marketId) => {
            allOraclePrices.set(getMarketIdentityKey(chainId, marketId), oraclePrice);
          });
        }),
      );

      signal.throwIfAborted();
      // Only request missing, supported chains. Never overwrite a live zero.
      // Reuse REST discovery if the indexer also failed on this load.
      let indexed: IndexedPositions | undefined;
      if (options.allowIndexedBalances) {
        const missingChains = Array.from(marketsByChain.keys()).filter(
          (chainId) =>
            supportsMorphoApi(chainId) &&
            marketsByChain.get(chainId)?.some(({ marketUniqueKey }) => {
              const key = getMarketIdentityKey(chainId, marketUniqueKey);
              return marketDataMap.has(key) && !allSnapshots.has(key);
            }),
        );
        if (missingChains.length) {
          try {
            const discovered = initialData.indexed;
            indexed =
              discovered && Date.now() - discovered.fetchedAt < POSITION_MARKET_DETAIL_STALE_TIME_MS
                ? discovered
                : await fetchMorphoPortfolioPositions(user, missingChains, signal);
          } catch {
            signal.throwIfAborted();
            // Preserve confirmed chains and the normal incomplete-data warning.
          }
        }
      }

      // Combine market data with snapshots
      const validPositions: MarketPosition[] = [];
      let hasUnavailablePositions = false;
      for (const marketInfo of finalMarketKeys) {
        const marketKey = getMarketIdentityKey(marketInfo.chainId, marketInfo.marketUniqueKey);
        const market = marketDataMap.get(marketKey);
        const live = allSnapshots.get(marketKey);
        const shares = !live && indexed?.balances.get(marketKey);
        let snapshot = live;
        // Position and market index heights may differ. Don't value more
        // shares than the market contains, or let a malformed row hide peers.
        if (market && shares && canValueShares(market, shares)) {
          snapshot = positionStateFromShares(market, shares);
        }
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
            isIndexed: !live,
            market: market,
            oraclePrice: allOraclePrices.get(marketKey) ?? null,
            hasSupplyHistory: marketInfo.hasSupplyHistory,
            supplyHistory: marketInfo.supplyHistory,
          });
        }
      }

      // A missing snapshot is not an exit. Keep a complete cached portfolio on
      // a failed refresh. On first load show confirmed rows with a warning.
      const prior = client.getQueryData<EnhancedPositions>(queryKey);
      if (hasUnavailablePositions && (!validPositions.length || (prior && !prior.incomplete))) {
        throw new Error('Could not load position balances and market details');
      }

      setCachedMarketDetails(validPositions.map(({ market }) => market));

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

      return { positions: validPositions, incomplete: hasUnavailablePositions };
    },
    ...paginatedQueryOptions,
    enabled: !!initialData && !!user,
    placeholderData: (previousData, previousQuery) => {
      // Keep mounted rows during same-account market-key refreshes, but never across account changes.
      const previousUser = typeof previousQuery?.queryKey[1] === 'string' ? previousQuery.queryKey[1].toLowerCase() : undefined;
      const currentUser = user?.toLowerCase();

      if (
        !currentUser ||
        previousUser !== currentUser ||
        !previousData?.positions.length ||
        (!options.allowIndexedBalances && previousData.positions.some((p) => p.isIndexed))
      ) {
        return undefined;
      }

      return previousData;
    },
    refetchOnWindowFocus: showEmpty && canRefreshPages,
    staleTime: 30_000,
    gcTime: 5 * 60 * 1000,
  });

  // Refetch function targets both the initial data and enhanced queries
  const refetch = useCallback(
    async (onSuccess?: () => void) => {
      try {
        const { data } = await refetchInitialData({ cancelRefetch: false });
        // A new deposit can change the balance key. Refresh only the new
        // scope and share any read already started by the observer.
        if (data) {
          await queryClient.invalidateQueries({ queryKey: positionKeys.enhanced(user, data, showEmpty) }, { cancelRefetch: false });
        }
        onSuccess?.();
      } catch (error) {
        console.error('[Positions] Error during manual refetch:', error);
      }
    },
    [queryClient, user, showEmpty, refetchInitialData],
  );

  const enhancedPositions = enhanced?.positions;
  const visiblePositions = useMemo(() => {
    const positions = filterBlacklistedEnhancedPositions(enhancedPositions) ?? [];
    if (!positions.length) return positions;
    // A newer observation from either market page can arrive before wallet balances expire.
    const quotes = new Map<string, Market>();
    for (const { market } of positions) {
      const key = getMarketDetailCacheKey(market.morphoBlue.chain.id, market.uniqueKey);
      quotes.set(key, applyNewerMarketRow(market, cachedMarketDetailsByKey[key]?.data));
    }
    for (const [, registry] of queryClient.getQueriesData<{ markets: Market[] }>({ queryKey: ['markets'] })) {
      for (const market of registry?.markets ?? []) {
        const key = getMarketDetailCacheKey(market.morphoBlue.chain.id, market.uniqueKey);
        const current = quotes.get(key);
        if (current) quotes.set(key, applyNewerMarketRates(current, market));
      }
    }
    return positions.map((position) => {
      const market = quotes.get(getMarketDetailCacheKey(position.market.morphoBlue.chain.id, position.market.uniqueKey));
      return market && market !== position.market ? { ...position, market } : position;
    });
  }, [filterBlacklistedEnhancedPositions, enhancedPositions, cachedMarketDetailsByKey, queryClient]);

  // Combine refetching states
  const isRefetching = isRefetchingInitialData || isRefetchingEnhanced;

  const loading = Boolean(user) && (isLoadingInitialData || (isLoadingEnhanced && !enhancedPositions));

  return {
    data: visiblePositions,
    blacklistedPositionCount: initialData?.blacklistedPositionCount ?? 0,
    balancesUpdatedAt,
    balanceError: enhancedError,
    isPlaceholderData,
    loading,
    isRefetching,
    incomplete: Boolean(enhanced?.incomplete),
    positionsError:
      initialError ??
      enhancedError ??
      initialData?.sourceError ??
      (enhanced?.incomplete ? new Error('Some market positions are unavailable') : null),
    refetch,
  };
};

export default useUserPositions;

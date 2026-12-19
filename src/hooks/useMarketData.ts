import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PublicClient } from 'viem';
import { usePublicClient } from 'wagmi';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchMonarchMarket } from '@/data-sources/monarch-api';
import { fetchMorphoMarket } from '@/data-sources/morpho-api/market';
import { useMarketListing } from '@/hooks/queries/useMorphoWhitelistStatusQuery';
import { isForceUnwhitelisted } from '@/utils/markets';
import { useApiResponseCache } from '@/stores/useApiResponseCache';
import { applyNewerMarketRates, marketQuoteStaleTime } from '@/utils/market-spot-rates';
import { getMarketDetailCacheKey } from '@/utils/marketDetailCacheKey';
import type { SupportedNetworks } from '@/utils/networks';
import { fetchMarketSnapshot, type MarketSnapshot } from '@/utils/positions';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import type { Market } from '@/utils/types';

const mergeMonarchStateIntoMarket = (marketShell: Market, monarchMarket: Market): Market => ({
  ...marketShell,
  state: {
    ...marketShell.state,
    borrowAssets: monarchMarket.state.borrowAssets,
    supplyAssets: monarchMarket.state.supplyAssets,
    borrowShares: monarchMarket.state.borrowShares,
    supplyShares: monarchMarket.state.supplyShares,
    liquidityAssets: monarchMarket.state.liquidityAssets,
    collateralAssets: monarchMarket.state.collateralAssets,
    utilization: monarchMarket.state.utilization,
    supplyApy: monarchMarket.state.supplyApy,
    borrowApy: monarchMarket.state.borrowApy,
    fee: monarchMarket.state.fee,
    timestamp: monarchMarket.state.timestamp,
    apyAtTarget: monarchMarket.state.apyAtTarget,
    projectedRateAtTarget: monarchMarket.state.projectedRateAtTarget,
    ratesAsOf: monarchMarket.state.ratesAsOf,
    rateAtTarget: monarchMarket.state.rateAtTarget,
  },
});

const mergeSnapshotIntoMarket = (market: Market, snapshot: MarketSnapshot): Market => ({
  ...market,
  state: {
    ...market.state,
    supplyAssets: snapshot.totalSupplyAssets,
    supplyShares: snapshot.totalSupplyShares,
    borrowAssets: snapshot.totalBorrowAssets,
    borrowShares: snapshot.totalBorrowShares,
    liquidityAssets: snapshot.liquidityAssets,
  },
});

const fetchRpcMarketSnapshot = async (
  uniqueKey: string,
  network: SupportedNetworks,
  publicClient: PublicClient,
): Promise<MarketSnapshot | null> => {
  console.log(`Attempting fetchMarketSnapshot for market ${uniqueKey}`);

  try {
    const snapshot = await fetchMarketSnapshot(uniqueKey, network, publicClient);
    console.log(`Market state (from RPC) result for ${uniqueKey}:`, snapshot ? 'Exists' : 'Null');
    return snapshot;
  } catch (snapshotError) {
    console.error(`Error fetching market snapshot for ${uniqueKey}:`, snapshotError);
    return null;
  }
};

export const useMarketData = (uniqueKey: string | undefined, network: SupportedNetworks | undefined) => {
  const client = useQueryClient();
  const { customRpcUrls } = useCustomRpcContext();
  const queryKey = ['marketData', uniqueKey, network];
  const cacheKey = uniqueKey && network ? getMarketDetailCacheKey(network, uniqueKey) : null;
  const cachedMarket = useApiResponseCache((state) => (cacheKey ? state.marketDetailsByKey[cacheKey] : undefined));
  const removeCachedMarket = useApiResponseCache((state) => state.removeMarketDetail);
  const setCachedMarket = useApiResponseCache((state) => state.setMarketDetail);
  const supportsListings = !!network && supportsMorphoApi(network);
  const listing = useMarketListing(network, uniqueKey, supportsListings);
  const publicClient = usePublicClient({ chainId: network });

  const { data, dataUpdatedAt, error, isFetchedAfterMount, isFetching, isLoading, isSuccess, refetch } = useQuery<Market | null>({
    queryKey: queryKey,
    queryFn: async ({ signal }): Promise<Market | null> => {
      console.log('fetching market');

      if (!uniqueKey || !network) {
        return null;
      }

      const [snapshot, monarch, morpho] = await Promise.allSettled([
        publicClient ? fetchRpcMarketSnapshot(uniqueKey, network, publicClient) : null,
        fetchMonarchMarket(uniqueKey, network, customRpcUrls, signal),
        fetchMorphoMarket(uniqueKey, network, signal),
      ]);
      signal.throwIfAborted();
      const indexed = monarch.status === 'fulfilled' ? monarch.value : null;
      const shell = morpho.status === 'fulfilled' ? morpho.value : null;
      const market = indexed && shell ? mergeMonarchStateIntoMarket(shell, indexed) : (indexed ?? shell);
      if (!market) {
        // A failed provider cannot confirm that a previously seen market disappeared.
        if (monarch.status === 'rejected') throw monarch.reason;
        if (morpho.status === 'rejected') throw morpho.reason;
        return null;
      }
      return snapshot.status === 'fulfilled' && snapshot.value ? mergeSnapshotIntoMarket(market, snapshot.value) : market;
    },
    enabled: !!uniqueKey && !!network,
    initialData: cacheKey ? cachedMarket?.data : undefined,
    initialDataUpdatedAt: cachedMarket?.data.state.ratesAsOf ? cachedMarket.updatedAt : 0,
    refetchOnMount: true,
    staleTime: ({ state }) => marketQuoteStaleTime(`/market/${network}/${uniqueKey}`, state.dataUpdatedAt, 30_000),
    refetchInterval: 30_000, // Match staleTime for consistency
    placeholderData: (previousData) =>
      previousData?.morphoBlue.chain.id === network && previousData?.uniqueKey.toLowerCase() === uniqueKey?.toLowerCase()
        ? previousData
        : undefined,
    retry: false,
  });

  useEffect(() => {
    if (!cacheKey || !isSuccess || !isFetchedAfterMount) {
      return;
    }

    if (dataUpdatedAt <= (cachedMarket?.updatedAt ?? 0)) {
      return;
    }

    if (data) setCachedMarket(cacheKey, data);
    else if (cachedMarket) removeCachedMarket(cacheKey);
  }, [cacheKey, cachedMarket, data, dataUpdatedAt, isFetchedAfterMount, isSuccess, removeCachedMarket, setCachedMarket]);

  const displayMarket = useMemo(() => {
    if (!data) return data;
    let market = data;
    // Reuse a newer table observation on navigation without starting a registry read.
    for (const [, registry] of client.getQueriesData<{ markets: Market[] }>({ queryKey: ['markets'] })) {
      const row = registry?.markets?.find(
        (item) => item.morphoBlue.chain.id === network && item.uniqueKey.toLowerCase() === data.uniqueKey.toLowerCase(),
      );
      market = applyNewerMarketRates(market, row);
    }
    const whitelisted = !isForceUnwhitelisted(market.uniqueKey) && (listing.data ?? market.whitelisted);
    return market.whitelisted === whitelisted ? market : { ...market, whitelisted };
  }, [client, data, network, listing.data]);

  return {
    data: displayMarket,
    isLoading: isLoading && !cachedMarket,
    isFetching,
    error,
    refetch: refetch,
  };
};

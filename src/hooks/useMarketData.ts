import { useEffect, useMemo } from 'react';
import { queryOptions, type RefetchOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePublicClient } from 'wagmi';
import type { PublicClient } from 'viem';
import type { Market, TokenInfo } from '@/utils/types';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import type { CustomRpcUrls } from '@/stores/useCustomRpc';
import { useMarketListing } from '@/hooks/queries/useMorphoWhitelistStatusQuery';
import { isForceUnwhitelisted } from '@/utils/markets';
import { applyNewerMarketRates, marketQuoteStaleTime } from '@/utils/market-spot-rates';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchMonarchMarketRow, resolveMarketRow } from '@/data-sources/monarch-api/markets';
import { fetchMorphoMarketMetadata, fetchMorphoMarketsByIds } from '@/data-sources/morpho-api/market';
import { fetchRpcMarketRow } from '@/data-sources/rpc/market';
import { useApiResponseCache } from '@/stores/useApiResponseCache';
import { canRefreshPages, FAILURE_COOLDOWN_MS, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { getMarketDetailCacheKey } from '@/utils/marketDetailCacheKey';
import type { SupportedNetworks } from '@/utils/networks';
import { fetchMarketSnapshot } from '@/utils/positions';
import { getTokenPriceKey } from '@/data-sources/morpho-api/prices';
import { applyMarketUsdEnrichment, collectMarketUsdTokenInputs } from './useUsdEnrichedMarkets';

export async function fetchMarketDetail(
  uniqueKey: string,
  network: SupportedNetworks,
  signal: AbortSignal = new AbortController().signal,
  {
    customRpcUrls,
    fallbackTokens,
    publicClient,
  }: {
    customRpcUrls?: CustomRpcUrls;
    fallbackTokens?: () => Promise<TokenInfo[]>;
    publicClient?: PublicClient;
  } = {},
) {
  const indexed = await fetchMonarchMarketRow(uniqueKey, network, signal).catch((error) => {
    signal?.throwIfAborted();
    if (!supportsMorphoApi(network)) throw error;
    return null;
  });
  let row = indexed;
  if (!row && supportsMorphoApi(network)) {
    try {
      row = await fetchRpcMarketRow(uniqueKey, network, customRpcUrls?.[network], signal);
    } catch (error) {
      signal.throwIfAborted();
      // The portfolio uses the same targeted official quote when a shell is unavailable.
      const markets = await fetchMorphoMarketsByIds([{ chainId: network, marketUniqueKey: uniqueKey }], signal);
      const official = markets.find(
        (item) => item.morphoBlue.chain.id === network && item.uniqueKey.toLowerCase() === uniqueKey.toLowerCase(),
      );
      if (!official) throw error;
      return official;
    }
  }
  if (!row) return null;
  const [market, snapshot] = await Promise.all([
    resolveMarketRow(row, customRpcUrls, { signal, fallbackTokens }),
    indexed && publicClient ? fetchMarketSnapshot(uniqueKey, network, publicClient).catch(() => null) : null,
  ]);
  if (!market) return null;
  return {
    ...market,
    whitelisted: supportsMorphoApi(network) ? false : market.whitelisted,
    state: snapshot
      ? {
          ...market.state,
          supplyAssets: snapshot.totalSupplyAssets,
          supplyShares: snapshot.totalSupplyShares,
          borrowAssets: snapshot.totalBorrowAssets,
          borrowShares: snapshot.totalBorrowShares,
          liquidityAssets: snapshot.liquidityAssets,
        }
      : market.state,
  };
}

export const useMarketData = (uniqueKey: string | undefined, network: SupportedNetworks | undefined) => {
  const cacheKey = uniqueKey && network ? getMarketDetailCacheKey(network, uniqueKey) : null;
  const cachedMarket = useApiResponseCache((state) => (cacheKey ? state.marketDetailsByKey[cacheKey] : undefined));
  const removeCachedMarket = useApiResponseCache((state) => state.removeMarketDetail);
  const { customRpcUrls } = useCustomRpcContext();
  const setCachedMarket = useApiResponseCache((state) => state.setMarketDetail);
  const client = useQueryClient();
  // Prices, risk flags and vault discovery refresh independently of live balances.
  const supported = !!uniqueKey && !!network && supportsMorphoApi(network);
  const listing = useMarketListing(network, uniqueKey, supported);
  const metadataOptions = queryOptions({
    queryKey: ['market-metadata', network, uniqueKey],
    queryFn: ({ signal }) => (uniqueKey && network ? fetchMorphoMarketMetadata(uniqueKey, network, signal) : null),
    enabled: supported,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    ...paginatedQueryOptions,
  });
  const metadata = useQuery(metadataOptions);
  const publicClient = usePublicClient({ chainId: network });

  const { data, dataUpdatedAt, error, isFetchedAfterMount, isFetching, isLoading, isSuccess, refetch } = useQuery<Market | null>({
    queryKey: ['marketData', uniqueKey, network],
    queryFn: async ({ signal }) => {
      if (!uniqueKey || !network) return null;
      return fetchMarketDetail(uniqueKey, network, signal, {
        customRpcUrls,
        publicClient,
        fallbackTokens: async () => {
          if (!supported) return [];
          const current = client.getQueryState(metadataOptions.queryKey);
          if (current?.status === 'error' && !current.data) throw current.error;
          const details = await client.ensureQueryData(metadataOptions);
          return details ? [details.loanAsset, details.collateralAsset] : [];
        },
      });
    },
    enabled: !!uniqueKey && !!network,
    initialData: cachedMarket?.data,
    initialDataUpdatedAt: cachedMarket?.data.state.ratesAsOf ? cachedMarket.updatedAt : 0,
    staleTime: ({ state }) => marketQuoteStaleTime(`/market/${network}/${uniqueKey}`, state.dataUpdatedAt, 30_000),
    refetchInterval: (query) => (canRefreshPages(query) ? 30_000 : FAILURE_COOLDOWN_MS),
    ...paginatedQueryOptions,
  });

  const pricedMarket = useMemo(() => {
    if (!data || !metadata.data || !network) return data;
    const { warnings, supplyingVaults, loanAsset, collateralAsset } = metadata.data;
    const tokenPrices = new Map<string, number>();
    if (loanAsset.price) tokenPrices.set(getTokenPriceKey(loanAsset.address, network), loanAsset.price.usd);
    if (collateralAsset.price) tokenPrices.set(getTokenPriceKey(collateralAsset.address, network), collateralAsset.price.usd);
    const [priced] = applyMarketUsdEnrichment({
      markets: [data],
      tokenInputs: collectMarketUsdTokenInputs([data]),
      tokenPrices,
      directPriceKeys: new Set(tokenPrices.keys()),
    });
    return { ...priced, warnings, supplyingVaults };
  }, [data, metadata.data, network]);

  useEffect(() => {
    if (!cacheKey || !isSuccess || !isFetchedAfterMount || dataUpdatedAt <= (cachedMarket?.updatedAt ?? 0)) return;
    if (pricedMarket) setCachedMarket(cacheKey, pricedMarket);
    else if (cachedMarket) removeCachedMarket(cacheKey);
  }, [cacheKey, cachedMarket, pricedMarket, dataUpdatedAt, isFetchedAfterMount, isSuccess, removeCachedMarket, setCachedMarket]);

  const displayMarket = useMemo(() => {
    if (!pricedMarket) return pricedMarket;
    let market = pricedMarket;
    // Reuse a newer table observation on navigation without starting a registry read.
    for (const [, registry] of client.getQueriesData<{ markets: Market[] }>({ queryKey: ['markets'] })) {
      const row = registry?.markets?.find(
        (item) => item.morphoBlue.chain.id === network && item.uniqueKey.toLowerCase() === pricedMarket.uniqueKey.toLowerCase(),
      );
      market = applyNewerMarketRates(market, row);
    }
    const whitelisted = !isForceUnwhitelisted(market.uniqueKey) && (listing.data ?? market.whitelisted);
    return market.whitelisted === whitelisted ? market : { ...market, whitelisted };
  }, [client, pricedMarket, network, listing.data]);

  return {
    data: displayMarket,
    isLoading: isLoading && !cachedMarket,
    isFetching,
    error,
    refetch:
      !data && metadata.isError
        ? async (options?: RefetchOptions) => {
            await metadata.refetch(options);
            return refetch(options);
          }
        : refetch,
    checkingRisk: supported && metadata.isPending,
    retryRisk: supported && (metadata.isError || metadata.data === null) ? metadata.refetch : undefined,
  };
};

import { useEffect, useMemo } from 'react';
import { queryOptions, type RefetchOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePublicClient } from 'wagmi';
import type { PublicClient } from 'viem';
import type { Market, TokenInfo } from '@/utils/types';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import type { CustomRpcUrls } from '@/stores/useCustomRpc';
import { useMarketListing } from '@/hooks/queries/useMorphoWhitelistStatusQuery';
import { isForceUnwhitelisted } from '@/utils/markets';
import { applyNewerMarketRates, applyNewerMarketRow, marketQuoteStaleTime } from '@/utils/market-spot-rates';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchMonarchMarketRow, resolveMarketRow } from '@/data-sources/monarch-api/markets';
import { fetchMorphoMarketMetadata, fetchMorphoMarketsByIds } from '@/data-sources/morpho-api/market';
import { fetchRpcMarketRow } from '@/data-sources/rpc/market';
import { useApiResponseCache } from '@/stores/useApiResponseCache';
import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { getMarketDetailCacheKey } from '@/utils/marketDetailCacheKey';
import type { SupportedNetworks } from '@/utils/networks';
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
  // The indexer can trail the head. Never combine a newer liquidity balance
  // with an older utilization or stored IRM rate. The list never runs this read.
  if (indexed && publicClient) {
    const head = await fetchRpcMarketRow(uniqueKey, network, customRpcUrls?.[network], signal, publicClient).catch(() => null);
    signal.throwIfAborted();
    if (head && BigInt(head.lastUpdate) >= BigInt(indexed.lastUpdate)) row = { ...indexed, ...head };
  }
  const market = await resolveMarketRow(row, customRpcUrls, { signal, fallbackTokens });
  if (!market) return null;
  return supportsMorphoApi(network) ? { ...market, whitelisted: false } : market;
}

export const useMarketData = (marketId: string | undefined, network: SupportedNetworks | undefined) => {
  const uniqueKey = marketId?.toLowerCase();
  const cacheKey = uniqueKey && network ? getMarketDetailCacheKey(network, uniqueKey) : null;
  const cachedMarket = useApiResponseCache((state) => (cacheKey ? state.marketDetailsByKey[cacheKey] : undefined));
  const removeCachedMarket = useApiResponseCache((state) => state.removeMarketDetail);
  const { customRpcUrls } = useCustomRpcContext();
  const setCachedMarket = useApiResponseCache((state) => state.setMarketDetails);
  const client = useQueryClient();
  // Prices, risk flags and vault discovery refresh independently of live balances.
  const supported = !!uniqueKey && !!network && supportsMorphoApi(network);
  const listing = useMarketListing(network, uniqueKey, supported);
  const metadataOptions = queryOptions({
    queryKey: ['market-metadata', network, uniqueKey],
    queryFn: ({ signal }) => (uniqueKey && network ? fetchMorphoMarketMetadata(uniqueKey, network, signal) : null),
    enabled: supported,
    ...paginatedQueryOptions,
    staleTime: 60 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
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
    refetchInterval: 30_000,
    ...paginatedQueryOptions,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
  });

  const pricedMarket = useMemo(() => {
    if (!data) return data;
    const market = applyNewerMarketRow(data, cachedMarket?.data);
    if (!metadata.data || !network) return market;
    const { warnings, supplyingVaults, loanAsset, collateralAsset } = metadata.data;
    const tokenPrices = new Map<string, number>();
    if (loanAsset.price) tokenPrices.set(getTokenPriceKey(loanAsset.address, network), loanAsset.price.usd);
    if (collateralAsset.price) tokenPrices.set(getTokenPriceKey(collateralAsset.address, network), collateralAsset.price.usd);
    const [priced] = applyMarketUsdEnrichment({
      markets: [market],
      tokenInputs: collectMarketUsdTokenInputs([market]),
      tokenPrices,
      directPriceKeys: new Set(tokenPrices.keys()),
    });
    return { ...priced, warnings, supplyingVaults };
  }, [data, cachedMarket?.data, metadata.data, network]);

  useEffect(() => {
    if (!cacheKey || !isSuccess || !isFetchedAfterMount || dataUpdatedAt <= (cachedMarket?.updatedAt ?? 0)) return;
    if (pricedMarket) setCachedMarket([pricedMarket]);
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
    refreshMetadata: supported ? metadata.refetch : undefined,
    checkingRisk: supported && metadata.isPending,
    retryRisk: supported && (metadata.isError || metadata.data === null) ? metadata.refetch : undefined,
  };
};

// A modal may open from a portfolio row or from detail. Subscribe to the
// same chain + market query so opening it never creates a second quote stream.
export function useLiveModalMarket(initial: Market) {
  const { data, error, refetch } = useMarketData(initial.uniqueKey, initial.morphoBlue.chain.id);
  return {
    market: data ?? initial,
    retryQuote: error || data === null ? () => void refetch({ cancelRefetch: false }) : undefined,
  };
}

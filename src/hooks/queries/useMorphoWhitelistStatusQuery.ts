import { useMarketPageRefresh } from './useMarketPageRefresh';
import { canRefreshPages, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import type { SupportedNetworks } from '@/utils/networks';
import { MORPHO_API_SUPPORTED_NETWORKS } from '@/config/dataSources';
import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchListedMarkets,
  fetchMarketListing,
  type MorphoWhitelistStatusRefresh,
} from '@/data-sources/morpho-api/market-whitelist-status';
import { useAllMorphoVaultsQuery } from './useAllMorphoVaultsQuery';
import { usePersistedApiResponse } from '@/hooks/usePersistedApiResponse';
import { getMarketIdentityKey } from '@/utils/market-identity';
import { createPersistedApiResponseKey } from '@/utils/persistedApiResponseCache';
import { useMarketWhitelistFlags } from '@/stores/useMarketWhitelistFlags';

const EMPTY_LOOKUP = new Map<string, boolean>();
const MORPHO_MARKET_METADATA_STALE_TIME = 5 * 60 * 1000;
const MORPHO_MARKET_METADATA_CACHE_KEY = createPersistedApiResponseKey('morpho-market-listings:v2', []);
export const MORPHO_MARKET_METADATA_QUERY_KEY = ['morpho-market-metadata'] as const;

// A direct link to one market should never start a full directory refresh.
export function useMarketListing(network: SupportedNetworks | undefined, marketId: string | undefined, enabled: boolean) {
  const directory = useQueryClient().getQueryState<MorphoWhitelistStatusRefresh[]>(MORPHO_MARKET_METADATA_QUERY_KEY);
  const id = marketId?.toLowerCase();
  const savedListing = useMarketWhitelistFlags((state) => {
    const flags = network && state.flagsByNetwork[String(network)];
    return flags && id ? flags[getMarketIdentityKey(network, id)] === true : undefined;
  });
  return useQuery({
    ...paginatedQueryOptions,
    queryKey: ['market-listing', network, id],
    queryFn: ({ signal }) => (network && id ? fetchMarketListing(network, id, signal) : null),
    enabled: enabled && !!network && !!id,
    staleTime: 60 * 60_000,
    ...useMarketPageRefresh(),
    initialData: () =>
      directory?.data?.find((row) => row.network === network)?.statuses.some((row) => row.uniqueKey.toLowerCase() === id && row.listed),
    initialDataUpdatedAt: directory?.dataUpdatedAt,
    placeholderData: savedListing,
  });
}

type UseMorphoWhitelistStatusQueryOptions = {
  enabled?: boolean;
  refetchInterval?: number | false;
  refetchOnWindowFocus?: boolean;
};

export const useMorphoWhitelistStatusQuery = (options?: UseMorphoWhitelistStatusQueryOptions) => {
  const enabled = options?.enabled ?? true;
  const flagsByNetwork = useMarketWhitelistFlags((state) => state.flagsByNetwork);
  const replaceNetworks = useMarketWhitelistFlags((state) => state.replaceNetworks);
  const {
    entry: cachedMetadata,
    isReady: isPersistedCacheReady,
    write: writeCachedMetadata,
  } = usePersistedApiResponse<MorphoWhitelistStatusRefresh[]>(MORPHO_MARKET_METADATA_CACHE_KEY);

  const query = useQuery({
    queryKey: isPersistedCacheReady ? MORPHO_MARKET_METADATA_QUERY_KEY : [...MORPHO_MARKET_METADATA_QUERY_KEY, 'persisted-cache-loading'],
    queryFn: fetchListedMarkets,
    ...paginatedQueryOptions,
    // A second observer can finish cache hydration after a first-load error.
    // That disabled-to-enabled transition bypasses React Query's mount policy.
    enabled: enabled && isPersistedCacheReady && canRefreshPages,
    staleTime: MORPHO_MARKET_METADATA_STALE_TIME,
    refetchInterval: enabled ? (options?.refetchInterval ?? MORPHO_MARKET_METADATA_STALE_TIME) : false,
    refetchOnWindowFocus: enabled && options?.refetchOnWindowFocus !== false ? canRefreshPages : false,
    ...useMarketPageRefresh(),
    initialData: enabled ? cachedMetadata?.data : undefined,
    initialDataUpdatedAt: enabled ? cachedMetadata?.updatedAt : undefined,
  });

  useEffect(() => {
    if (!query.data || query.data.length === 0 || !query.isSuccess || !query.isFetchedAfterMount) {
      return;
    }

    if (query.dataUpdatedAt <= (cachedMetadata?.updatedAt ?? 0)) {
      return;
    }

    const nextCachedMetadata = { data: query.data, updatedAt: query.dataUpdatedAt };
    writeCachedMetadata(nextCachedMetadata);
  }, [cachedMetadata?.updatedAt, query.data, query.dataUpdatedAt, query.isFetchedAfterMount, query.isSuccess, writeCachedMetadata]);

  useEffect(() => {
    if (!query.data || query.data.length === 0) {
      return;
    }

    replaceNetworks(query.data);
  }, [query.data, replaceNetworks]);

  const whitelistLookup = useMemo(() => {
    const networks = Object.values(flagsByNetwork);
    if (networks.length === 0) {
      return EMPTY_LOOKUP;
    }

    const lookup = new Map<string, boolean>();

    networks.forEach((flags) => {
      Object.entries(flags).forEach(([marketKey, listed]) => {
        lookup.set(marketKey, listed);
      });
    });

    if (lookup.size === 0) {
      return EMPTY_LOOKUP;
    }

    return lookup;
  }, [flagsByNetwork]);

  const availableWhitelistChainIds = useMemo(() => {
    return new Set(Object.keys(flagsByNetwork).map((network) => Number(network)));
  }, [flagsByNetwork]);

  // The listing comes from REST. Observe allocations here, but let the
  // Trusted By column, settings and identity views request the catalog.
  const {
    data: vaults,
    error: vaultError,
    incomplete: allocationsIncomplete,
    refetch: refetchVaults,
  } = useAllMorphoVaultsQuery({ enabled: false });
  const supplyingVaultsLookup = useMemo(() => {
    if (!vaults) return undefined;
    const lookup = new Map<string, { address: string }[]>();
    // A configured allocation still counts when its current balance is zero.
    for (const vault of vaults) {
      for (const marketId of vault.marketIds ?? []) {
        const key = getMarketIdentityKey(vault.chainId, marketId);
        const suppliers = lookup.get(key) ?? [];
        suppliers.push({ address: vault.address });
        lookup.set(key, suppliers);
      }
    }
    return lookup;
  }, [vaults]);

  return {
    whitelistLookup,
    supplyingVaultsLookup,
    vaultError: vaultError ?? allocationsIncomplete,
    refetchVaults,
    availableWhitelistChainIds,
    isLoading: enabled && (!isPersistedCacheReady || (query.isLoading && whitelistLookup.size === 0)),
    isFetching: query.isFetching,
    isError:
      query.isError ||
      query.isRefetchError ||
      query.failureCount > 0 ||
      (!!query.data && query.data.length < MORPHO_API_SUPPORTED_NETWORKS.length),
    error: query.error,
    refetch: query.refetch,
  };
};

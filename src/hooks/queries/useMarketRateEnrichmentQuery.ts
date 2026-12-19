import { marketApySnapshotKey } from '@/data-sources/monarch-api/market-apy';
import { canRefreshPages, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { useMemo } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import {
  fetchMarketRateEnrichmentWithStatus,
  getMarketRateEnrichmentKey,
  updateCachedMarketWindows,
  type MarketRateEnrichmentMap,
} from '@/utils/market-rate-enrichment';
import type { SupportedNetworks } from '@/utils/networks';
import type { Market } from '@/utils/types';

const EMPTY_ENRICHMENT_MAP: MarketRateEnrichmentMap = new Map();
const EMPTY_PENDING_CHAIN_IDS = new Set<number>();
const EMPTY_FAILED_CHAIN_IDS = new Set<number>();
const EMPTY_MARKETS_BY_CHAIN: [SupportedNetworks, Market[]][] = [];

export const useMarketRateEnrichmentQuery = (markets: Market[], enabled = true) => {
  const queryClient = useQueryClient();
  const { customRpcUrls } = useCustomRpcContext();
  const marketsByChain = useMemo(() => {
    if (markets.length === 0) {
      return EMPTY_MARKETS_BY_CHAIN;
    }

    const grouped = new Map<SupportedNetworks, Market[]>();

    markets.forEach((market) => {
      const chainId = market.morphoBlue.chain.id as SupportedNetworks;
      const chainMarkets = grouped.get(chainId) ?? [];
      chainMarkets.push(market);
      grouped.set(chainId, chainMarkets);
    });

    return Array.from(grouped.entries()).sort(([left], [right]) => left - right);
  }, [markets]);
  const enrichmentQueries = useQueries({
    queries: marketsByChain.map(([chainId, chainMarkets]) => {
      const marketIdentity = chainMarkets.map((market) => getMarketRateEnrichmentKey(market.uniqueKey, chainId)).sort();
      const customRpcUrl = customRpcUrls[chainId];

      const queryKey = ['market-rate-enrichment', chainId, marketIdentity, customRpcUrl ?? null] as const;
      return {
        queryKey,
        queryFn: async ({ signal }) => {
          const result = await fetchMarketRateEnrichmentWithStatus(
            chainMarkets,
            customRpcUrl ? { [chainId]: customRpcUrl } : {},
            signal,
            queryClient,
          );
          // Keep last-good values on refresh. A failed load must not become a fresh 15-minute empty result.
          if (result.morphoRateFailedChainIds.has(chainId) && !result.enrichments.size) {
            throw new Error(`Rolling rates unavailable for chain ${chainId}`);
          }
          signal.throwIfAborted();
          updateCachedMarketWindows(queryClient, chainId, customRpcUrl, result.enrichments);
          // If a partial refresh recovered only the snapshot rows, retain
          // previous values for the missing rows and show the failure notice.
          if (result.morphoRateFailedChainIds.has(chainId)) {
            const previous = queryClient.getQueryData<typeof result>(queryKey);
            previous?.enrichments.forEach((value, key) => {
              if (!result.enrichments.has(key)) result.enrichments.set(key, value);
            });
          }
          return result;
        },
        ...paginatedQueryOptions,
        enabled: enabled && canRefreshPages,
        staleTime: 15 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      };
    }),
  });

  const data = useMemo(() => {
    if (enrichmentQueries.length === 0) {
      return EMPTY_ENRICHMENT_MAP;
    }

    const merged = new Map(EMPTY_ENRICHMENT_MAP);

    enrichmentQueries.forEach((query) => {
      if (!query.data) {
        return;
      }

      query.data.enrichments.forEach((value, key) => {
        merged.set(key, value);
      });
    });

    return merged.size > 0 ? merged : EMPTY_ENRICHMENT_MAP;
  }, [enrichmentQueries]);

  const pendingChainIds = useMemo(() => {
    if (marketsByChain.length === 0) {
      return EMPTY_PENDING_CHAIN_IDS;
    }

    const pending = new Set<number>();

    marketsByChain.forEach(([chainId], index) => {
      const query = enrichmentQueries[index];
      if (!query || query.isPending || (!query.data && query.isFetching)) {
        pending.add(chainId);
      }
    });

    return pending.size > 0 ? pending : EMPTY_PENDING_CHAIN_IDS;
  }, [marketsByChain, enrichmentQueries]);

  const morphoRateFailedChainIds = useMemo(() => {
    if (marketsByChain.length === 0) {
      return EMPTY_FAILED_CHAIN_IDS;
    }

    const failed = new Set<number>();

    marketsByChain.forEach(([chainId], index) => {
      const query = enrichmentQueries[index];
      if (!query) {
        return;
      }

      if (query.isError || query.isRefetchError || query.failureCount > 0) {
        failed.add(chainId);
      }

      query.data?.morphoRateFailedChainIds.forEach((failedChainId) => {
        failed.add(failedChainId);
      });
    });

    return failed.size > 0 ? failed : EMPTY_FAILED_CHAIN_IDS;
  }, [marketsByChain, enrichmentQueries]);

  const isFetching = enrichmentQueries.some((query) => query.isFetching);
  const isRefetching = enrichmentQueries.some((query) => query.isRefetching);
  const isLoading = data.size === 0 && pendingChainIds.size > 0;

  return {
    data,
    refetch: async () => {
      if (!enabled) return true;
      // Retry only affected chains during a partial outage. On a healthy table,
      // refresh the same market batches already requested for the current view.
      const targets = morphoRateFailedChainIds.size
        ? enrichmentQueries.filter((_, index) => morphoRateFailedChainIds.has(marketsByChain[index][0]))
        : enrichmentQueries;
      if (targets.length) await queryClient.invalidateQueries({ queryKey: marketApySnapshotKey, refetchType: 'none' });
      const results = await Promise.all(targets.map((query) => query.refetch({ cancelRefetch: false })));
      return results.every((r) => r.isSuccess && !r.data.morphoRateFailedChainIds.size);
    },
    pendingChainIds,
    morphoRateFailedChainIds,
    isLoading,
    isFetching,
    isRefetching,
  };
};

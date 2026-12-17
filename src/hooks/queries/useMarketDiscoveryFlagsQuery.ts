import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { fetchMetadata } from '@/utils/read-queue';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MARKET_DISCOVERY_CATEGORIES, getMarketDiscoveryKey, type MarketDiscoveryCategory } from '@/features/markets/market-discovery';
import { useDeferredQueryEnable } from '@/hooks/useDeferredQueryEnable';
import { getMonarchApiAuthHeaders } from '@/utils/monarchApiAuth';
import { DATA_API_BASE_URL } from '@/utils/urls';

export type MarketDiscoveryFlagReason =
  | 'recently_created'
  | 'newly_active'
  | 'strong_recent_flow'
  | 'morpho_vault_signal'
  | 'individual_supplier_flow'
  | 'monarch_user_flow';

export type MarketDiscoveryFlag = {
  chainId: number;
  marketUniqueKey: string;
  marketCreatedAt: string | null;
  marketCreationBlockNumber: number | null;
  reasons: MarketDiscoveryFlagReason[];
  summary: string;
};

export type MarketDiscoveryFlagsResponse = {
  updatedAt: string | null;
  flags: Record<MarketDiscoveryCategory, MarketDiscoveryFlag[]>;
};

type MarketDiscoveryFlagsParams = {
  enabled?: boolean;
  defer?: boolean;
};

type MarketDiscoveryFlagMaps = {
  flagsByMarket: Map<string, MarketDiscoveryFlag[]>;
  categoriesByMarket: Map<string, Set<MarketDiscoveryCategory>>;
};

const MARKET_DISCOVERY_FLAGS_REFRESH_MS = 15 * 60 * 1000;
const MARKET_DISCOVERY_FLAGS_QUERY_SCHEMA_VERSION = 2;

const fetchMarketDiscoveryFlags = async (signal: AbortSignal): Promise<MarketDiscoveryFlagsResponse> => {
  if (!DATA_API_BASE_URL) {
    throw new Error('NEXT_PUBLIC_DATA_API_BASE_URL is required.');
  }

  const response = await fetchMetadata(`${DATA_API_BASE_URL}/v1/markets/flags`, {
    signal,
    headers: getMonarchApiAuthHeaders(),
  });

  if (!response.ok) {
    throw new Error('Failed to fetch market discovery flags');
  }

  return response.json();
};

export const useMarketDiscoveryFlagsQuery = (params: MarketDiscoveryFlagsParams = {}) => {
  const { enabled = true, defer = false } = params;
  const queryEnabled = useDeferredQueryEnable(enabled, defer, 2000);

  return useQuery({
    queryKey: ['market-discovery-flags', MARKET_DISCOVERY_FLAGS_QUERY_SCHEMA_VERSION],
    ...paginatedQueryOptions,
    queryFn: ({ signal }) => fetchMarketDiscoveryFlags(signal),
    staleTime: MARKET_DISCOVERY_FLAGS_REFRESH_MS,
    refetchInterval: MARKET_DISCOVERY_FLAGS_REFRESH_MS,
    refetchOnWindowFocus: false,
    enabled: queryEnabled,
  });
};

export const useMarketDiscoveryFlagsMap = (params: MarketDiscoveryFlagsParams = {}) => {
  const { data, isLoading, ...rest } = useMarketDiscoveryFlagsQuery(params);

  const maps = useMemo<MarketDiscoveryFlagMaps>(() => {
    const flagsByMarket = new Map<string, MarketDiscoveryFlag[]>();
    const categoriesByMarket = new Map<string, Set<MarketDiscoveryCategory>>();

    if (!data?.flags) {
      return { flagsByMarket, categoriesByMarket };
    }

    for (const category of MARKET_DISCOVERY_CATEGORIES) {
      const flags = data.flags[category] ?? [];
      for (const flag of flags) {
        const key = getMarketDiscoveryKey(flag.chainId, flag.marketUniqueKey);
        const existingFlags = flagsByMarket.get(key);
        if (existingFlags) {
          existingFlags.push(flag);
        } else {
          flagsByMarket.set(key, [flag]);
        }

        const existingCategories = categoriesByMarket.get(key);
        if (existingCategories) {
          existingCategories.add(category);
        } else {
          categoriesByMarket.set(key, new Set([category]));
        }
      }
    }

    return { flagsByMarket, categoriesByMarket };
  }, [data?.flags]);

  return {
    ...maps,
    data,
    isLoading,
    ...rest,
  };
};

export const useMarketDiscoveryPriorityMap = ({
  categories,
  enabled = true,
  defer = false,
}: MarketDiscoveryFlagsParams & { categories: MarketDiscoveryCategory[] }) => {
  const { data } = useMarketDiscoveryFlagsQuery({
    enabled: enabled && categories.length > 0,
    defer,
  });

  return useMemo(() => {
    const priorityMap = new Map<string, number>();
    if (!data?.flags || categories.length === 0) return priorityMap;

    const selectedCategories = new Set(categories);
    let priority = 0;
    for (const category of MARKET_DISCOVERY_CATEGORIES) {
      if (!selectedCategories.has(category)) {
        continue;
      }

      for (const flag of data.flags[category] ?? []) {
        const key = getMarketDiscoveryKey(flag.chainId, flag.marketUniqueKey);
        if (!priorityMap.has(key)) {
          priorityMap.set(key, priority);
          priority += 1;
        }
      }
    }

    return priorityMap;
  }, [categories, data?.flags]);
};

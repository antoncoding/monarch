import { canRefreshPages, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { useEffect } from 'react';
import { usePersistedApiResponse } from '@/hooks/usePersistedApiResponse';
import { useQuery } from '@tanstack/react-query';
import { fetchAllMorphoVaults, type MorphoVault } from '@/data-sources/morpho-api/vaults';

export const MORPHO_VAULTS_QUERY_KEY = ['morpho-vaults'] as const;

type UseAllMorphoVaultsQueryOptions = {
  enabled?: boolean;
  poll?: boolean;
};

/**
 * Fetches all whitelisted Morpho vaults from the API using React Query.
 *
 * Cache behavior:
 * - staleTime: 5 minutes (data considered fresh)
 * - Refetch on window focus: enabled
 *
 * @example
 * ```tsx
 * const { data: vaults, isLoading, error, refetch } = useAllMorphoVaultsQuery();
 * ```
 */
export const useAllMorphoVaultsQuery = (options?: UseAllMorphoVaultsQueryOptions) => {
  const enabled = options?.enabled ?? true;
  const { entry, isReady, write } = usePersistedApiResponse<MorphoVault[]>('morpho-v1-allocations:v1');
  const query = useQuery<MorphoVault[], Error>({
    queryKey: isReady ? MORPHO_VAULTS_QUERY_KEY : [...MORPHO_VAULTS_QUERY_KEY, 'persisted-cache-loading'],
    initialData: isReady && enabled ? entry?.data : undefined,
    initialDataUpdatedAt: entry?.updatedAt,
    refetchInterval: options?.poll ? 5 * 60_000 : false,
    refetchIntervalInBackground: false,
    queryFn: fetchAllMorphoVaults,
    enabled: enabled && isReady,
    staleTime: 5 * 60 * 1000, // Data is fresh for 5 minutes
    ...paginatedQueryOptions,
    refetchOnWindowFocus: canRefreshPages, // Refetch when user returns to tab
  });
  useEffect(() => {
    if (query.isSuccess && query.isFetchedAfterMount && query.dataUpdatedAt > (entry?.updatedAt ?? 0)) {
      write({ data: query.data, updatedAt: query.dataUpdatedAt });
    }
  }, [query.data, query.isSuccess, query.isFetchedAfterMount, query.dataUpdatedAt, write, entry?.updatedAt]);
  return { ...query, isLoading: enabled && (!isReady || query.isLoading) };
};

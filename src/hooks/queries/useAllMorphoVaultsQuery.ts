import { getVaultKey } from '@/constants/vaults/known_vaults';
import { canRefreshPages, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { useEffect, useMemo } from 'react';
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
    enabled: enabled && isReady && canRefreshPages,
    staleTime: 5 * 60 * 1000, // Data is fresh for 5 minutes
    ...paginatedQueryOptions,
    refetchOnWindowFocus: canRefreshPages, // Refetch when user returns to tab
  });
  // A null allocation cannot confirm the removal of a supplier. Keep the
  // verified links for that vault without discarding other vault updates.
  const incomplete = query.data?.some((vault) => vault.marketIds === null);
  useEffect(() => {
    if (!incomplete && query.isSuccess && query.isFetchedAfterMount && query.dataUpdatedAt > (entry?.updatedAt ?? 0)) {
      write({ data: query.data, updatedAt: query.dataUpdatedAt });
    }
  }, [incomplete, query.data, query.isSuccess, query.isFetchedAfterMount, query.dataUpdatedAt, write, entry?.updatedAt]);
  const data = useMemo(() => {
    if (!incomplete || !entry) return query.data;
    const saved = new Map(entry.data.map((vault) => [getVaultKey(vault.address, vault.chainId), vault.marketIds]));
    return query.data?.map((vault) =>
      vault.marketIds === null ? { ...vault, marketIds: saved.get(getVaultKey(vault.address, vault.chainId)) ?? null } : vault,
    );
  }, [query.data, entry, incomplete]);
  return { ...query, data, incomplete, isLoading: enabled && (!isReady || query.isLoading) };
};

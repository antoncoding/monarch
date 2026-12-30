import { getVaultKey } from '@/constants/vaults/known_vaults';
import { canRefreshPages } from '@/utils/paginatedQueryOptions';
import { useEffect, useMemo } from 'react';
import { usePersistedApiResponse } from '@/hooks/usePersistedApiResponse';
import { useQuery } from '@tanstack/react-query';
import { fetchAllMorphoVaults, type MorphoVault } from '@/data-sources/morpho-api/vaults';

export const MORPHO_VAULTS_QUERY_KEY = ['morpho-vaults'] as const;

// This directory supplies labels and Trusted By allocations, not live balances.
// Only a visible Trusted By column keeps the directory in sync.
export const useAllMorphoVaultsQuery = ({ enabled = true, followListings = false } = {}) => {
  const { entry, isReady, write } = usePersistedApiResponse<MorphoVault[]>('morpho-v1-allocations:v1');
  const query = useQuery<MorphoVault[], Error>({
    queryKey: isReady ? MORPHO_VAULTS_QUERY_KEY : [...MORPHO_VAULTS_QUERY_KEY, 'persisted-cache-loading'],
    // A passive observer can create the shared query before a label or table needs it.
    initialData: isReady ? entry?.data : undefined,
    initialDataUpdatedAt: entry?.updatedAt,
    queryFn: ({ signal }) => fetchAllMorphoVaults(signal),
    enabled: enabled && isReady && canRefreshPages,
    staleTime: 30 * 60_000,
    refetchInterval: followListings ? 30 * 60_000 : false,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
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

import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchPublicAllocatorVaults, type PublicAllocatorVault } from '@/data-sources/morpho-api/public-allocator-vaults';
import type { SupportedNetworks } from '@/utils/networks';

export type ProcessedPublicAllocatorVault = PublicAllocatorVault;
const EMPTY_VAULTS: PublicAllocatorVault[] = [];

/**
 * Hook that batch-fetches all supplying vaults for a market and filters to
 * those with public allocator enabled. Returns processed data with flow caps
 * mapped by market ID for easy lookup.
 */
export function usePublicAllocatorVaults(supplyingVaultAddresses: string[], chainId: SupportedNetworks) {
  const { customRpcUrls } = useCustomRpcContext();
  const customRpcUrl = customRpcUrls[chainId];
  const client = useQueryClient();
  const addressesKey = supplyingVaultAddresses
    .map((address) => address.toLowerCase())
    .sort()
    .join(',');
  const queryKey = useMemo(() => ['public-allocator-vaults', addressesKey, chainId, customRpcUrl], [addressesKey, chainId, customRpcUrl]);

  const {
    data: rawVaults,
    isLoading,
    error,
    refetch,
  } = useQuery<PublicAllocatorVault[]>({
    queryKey,
    queryFn: () => fetchPublicAllocatorVaults(supplyingVaultAddresses, chainId, customRpcUrl),
    retry: false,
    enabled: supplyingVaultAddresses.length > 0,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  // A modal can hold a callback created before the latest verification.
  const isCurrent = useCallback(() => {
    const state = client.getQueryState(queryKey);
    return state?.status === 'success' && state.data === rawVaults;
  }, [client, queryKey, rawVaults]);

  // Cached permissions and fees cannot authorize an executable allocation
  // after the latest role or cap read has failed.
  return { isCurrent, vaults: error ? EMPTY_VAULTS : (rawVaults ?? EMPTY_VAULTS), isLoading, error, refetch };
}

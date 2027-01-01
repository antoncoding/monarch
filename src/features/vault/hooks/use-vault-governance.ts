import { useQuery } from '@tanstack/react-query';
import { type Address, isAddress } from 'viem';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchPendingVaultActions, fetchVaultGovernance } from '@/data-sources/morpho-api/vault-governance';
import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import type { SupportedNetworks } from '@/utils/networks';

const options = {
  ...paginatedQueryOptions,
  staleTime: 5 * 60_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
};

export function useVaultGovernanceData(chainId: SupportedNetworks, vault: Address, includePending: boolean) {
  const key = ['vault-overview', chainId, vault.toLowerCase()];
  const enabled = supportsMorphoApi(chainId) && isAddress(vault, { strict: false });
  const metadata = useQuery({
    ...options,
    enabled,
    queryKey: [...key, 'governance'],
    queryFn: ({ signal }) => fetchVaultGovernance(chainId, vault, signal),
  });
  // Defer the tab count until the primary vault reads have cleared the shared queue.
  const pending = useQuery({
    ...options,
    enabled: enabled && includePending,
    queryKey: [...key, 'pending-governance'],
    queryFn: ({ signal }) => fetchPendingVaultActions(chainId, vault, signal),
  });
  return { metadata, pending };
}

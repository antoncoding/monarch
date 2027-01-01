import { useQuery } from '@tanstack/react-query';
import { type Address, isAddress } from 'viem';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchVaultOverviewAllocations, fetchVaultOverviewState } from '@/data-sources/morpho-api/vault-overview';
import type { SupportedNetworks } from '@/utils/networks';

type VaultOverviewArgs = {
  chainId: SupportedNetworks;
  vaultAddress: Address;
  enabled?: boolean;
};

export function useVaultOverview({ chainId, vaultAddress, enabled = true }: VaultOverviewArgs) {
  const key = ['vault-overview', chainId, vaultAddress.toLowerCase()] as const;
  const options = {
    enabled: enabled && supportsMorphoApi(chainId) && isAddress(vaultAddress, { strict: false }),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  };
  const allocations = useQuery({
    ...options,
    queryKey: [...key, 'allocations'],
    queryFn: ({ signal }) => fetchVaultOverviewAllocations(chainId, vaultAddress, signal),
  });
  const state = useQuery({
    ...options,
    queryKey: [...key, 'state'],
    queryFn: ({ signal }) => fetchVaultOverviewState(chainId, vaultAddress, signal),
  });

  return { allocations, state };
}

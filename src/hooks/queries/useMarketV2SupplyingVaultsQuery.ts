import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { getVaultKey, type TrustedVault } from '@/constants/vaults/known_vaults';
import { fetchMonarchMarketV2SupplyingVaults } from '@/data-sources/monarch-api/vaults';
import type { Market } from '@/utils/types';
import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { useVaultAdapterRelationsQuery } from './useVaultAdapterRelationsQuery';

export function useMarketV2SupplyingVaultsQuery(markets: Market[], listed: Map<string, TrustedVault>, enabled: boolean) {
  const relations = useVaultAdapterRelationsQuery({ enabled, followListings: enabled });
  // Batch the visible market IDs by chain. A missing chain does not discard the
  // others, and changing a logo cannot cause another position read.
  const groups = useMemo(() => {
    if (!enabled || !relations.data) return [];
    const byChain = new Map<number, Set<string>>();
    for (const market of markets) {
      const chainId = market.morphoBlue.chain.id;
      const ids = byChain.get(chainId) ?? new Set<string>();
      ids.add(market.uniqueKey.toLowerCase());
      byChain.set(chainId, ids);
    }
    return Array.from(byChain, ([chainId, ids]) => ({
      chainId,
      marketIds: [...ids].sort(),
      adapters: relations.data.filter((r) => r.chainId === chainId && listed.get(getVaultKey(r.vaultAddress, chainId))?.version === 'v2'),
    })).filter((group) => group.adapters.length);
  }, [enabled, markets, relations.data, listed]);

  const positions = useQueries({
    queries: groups.map(({ chainId, marketIds, adapters }) => ({
      queryKey: ['monarch-market-v2-supplying-vaults', chainId, marketIds, adapters.map((r) => [r.adapterAddress, r.vaultAddress])],
      queryFn: () => fetchMonarchMarketV2SupplyingVaults({ chainId, marketIds, adapterRelations: adapters }),
      staleTime: 2 * 60_000,
      refetchInterval: 30 * 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      ...paginatedQueryOptions,
    })),
  });
  return { relations, byChain: new Map(groups.map(({ chainId }, index) => [chainId, positions[index]])) };
}

import { useQueries, useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { fetchMidnightMarkets, fetchMidnightPositions } from '@/data-sources/morpho-api/midnight';
import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import type { SupportedNetworks } from '@/utils/networks';
import { activeVaultCredit } from '../utils/exposure';

const options = { ...paginatedQueryOptions, refetchOnWindowFocus: false, staleTime: 60_000 };

export function useMidnightPositions(vault: Address, chainId: SupportedNetworks, adapters: Address[], assetAddress: Address) {
  const prefix = ['vault-overview', chainId, vault.toLowerCase(), 'midnight'];
  // An adapter can fail independently. Keep successful rows and the last verified
  // snapshot of a failed refresh, scoped to the adapter and the vault asset.
  const results = useQueries({
    queries: adapters.map((adapter) => ({
      ...options,
      queryKey: [...prefix, adapter.toLowerCase(), assetAddress.toLowerCase()],
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        activeVaultCredit(await fetchMidnightPositions(adapter, chainId, signal), assetAddress),
    })),
  });
  const positions = results.flatMap((query) => query.data ?? []).sort((a, b) => a.maturity - b.maturity);
  const ids = [...new Set(positions.map((position) => position.marketId))].sort();
  const loading = results.some((query) => query.isLoading);
  const markets = useQuery({
    ...options,
    queryKey: [...prefix, 'markets', ids],
    enabled: !loading && ids.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      const data = await fetchMidnightMarkets(ids, chainId, signal);
      return new Map(data.map((market) => [market.marketId, market]));
    },
  });
  return { results, positions, loading, markets };
}

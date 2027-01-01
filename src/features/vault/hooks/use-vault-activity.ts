import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Address } from 'viem';
import { fetchVaultActivity, type ActivityCursor, type VaultActivityScope } from '@/data-sources/monarch-api/vault-activity';
import { fetchMatchedBorrows, fetchMidnightLends, type MidnightPosition } from '@/data-sources/morpho-api/midnight';
import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';

const historyOptions = {
  ...paginatedQueryOptions,
  staleTime: 5 * 60_000,
  retryOnMount: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
};

// Each history is mounted only for the selected tab, filter or expanded position.
// Returning to a page reads that cursor alone, without replaying earlier pages.
export function useVaultActivity(scope: VaultActivityScope, chainId: number, vault: Address, adapter?: Address) {
  const [pages, setPages] = useState<ActivityCursor[]>([]);
  const before = pages.at(-1);
  const events = useQuery({
    ...historyOptions,
    queryKey: ['vault-overview', chainId, vault.toLowerCase(), 'activity', scope, adapter, before],
    queryFn: ({ signal }) => fetchVaultActivity({ chainId, vault, scope, adapter }, before, signal),
  });
  const next = events.data?.next;
  return {
    events,
    page: pages.length + 1,
    previous: () => setPages(pages.slice(0, -1)),
    next: next ? () => setPages([...pages, next]) : undefined,
  };
}

export function useMidnightTrades(position: MidnightPosition) {
  const [pages, setPages] = useState<string[]>([]);
  const { chainId, userAddress, marketId, createdAt } = position;
  const key = ['midnight-trades', chainId, userAddress, marketId, createdAt, pages.at(-1)];
  const events = useQuery({
    ...historyOptions,
    queryKey: key,
    queryFn: async ({ signal }) => {
      const result = await fetchMidnightLends(position, pages.at(-1), signal);
      if (result.next && pages.includes(result.next)) throw new Error('Repeated Midnight trade cursor');
      return result;
    },
  });
  const rows = events.data?.rows ?? [];
  const borrowers = useQuery({
    ...historyOptions,
    queryKey: [...key, 'borrowers', rows.map(({ id, hash, counterparty }) => [id, hash, counterparty])],
    enabled: rows.length > 0,
    queryFn: ({ signal }) => fetchMatchedBorrows(position, rows, signal),
  });
  const next = events.data?.next;
  return {
    events,
    borrowers: borrowers.data,
    page: pages.length + 1,
    previous: () => setPages(pages.slice(0, -1)),
    next: next ? () => setPages([...pages, next]) : undefined,
  };
}

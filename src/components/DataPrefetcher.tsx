'use client';

import { usePathname } from 'next/navigation';
import { useRobinhoodTokensQuery } from '@/hooks/queries/useRobinhoodTokensQuery';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import { useDeferredQueryEnable } from '@/hooks/useDeferredQueryEnable';

function DataPrefetcherContent() {
  const { registryReady } = useTokensQuery({ pollListedTokens: true });
  const enableRobinhoodTokens = useDeferredQueryEnable(registryReady, true);
  useRobinhoodTokensQuery(enableRobinhoodTokens);

  return null;
}

/**
 * Triggers data prefetching for token metadata. Market consumers own their whitelist queries.
 * These hooks use React Query under the hood, which will cache the data for future use.
 * @returns
 */
export function DataPrefetcher() {
  const pathname = usePathname();

  if (pathname?.startsWith('/analysis')) {
    return null;
  }

  return <DataPrefetcherContent />;
}

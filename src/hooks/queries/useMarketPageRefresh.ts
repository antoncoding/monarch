import { usePathname } from 'next/navigation';

const manual = { refetchInterval: false, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

// All observers of a shared query must agree. One polling cell or prefetcher
// would otherwise refresh the whole table. Other screens keep their own policy.
export function useMarketPageRefresh() {
  const path = usePathname();
  return path === '/markets' || path?.startsWith('/market/') ? manual : undefined;
}

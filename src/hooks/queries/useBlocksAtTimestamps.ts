import { useQueries } from '@tanstack/react-query';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import { findBlockAtTimestamp } from '@/utils/blockEstimation';
import type { SupportedNetworks } from '@/utils/networks';
import { getAnalyticsClient } from '@/utils/rpc';

// One search per chain and period, shared across market and vault holdings
// even when the sets of networks differ. Publish only settled boundaries.
export const useBlocksAtTimestamps = (targetTimestamps: Record<number, number>) => {
  const { customRpcUrls } = useCustomRpcContext();
  return useQueries({
    queries: Object.entries(targetTimestamps).map(([id, timestamp]) => {
      const chainId = Number(id) as SupportedNetworks;
      const rpc = customRpcUrls[chainId];
      return {
        queryKey: ['blocks-at-timestamps', chainId, timestamp, rpc],
        queryFn: async ({ signal }) => {
          const client = getAnalyticsClient(chainId, rpc, signal);
          const head = await client.getBlock({ blockTag: 'latest' });
          const block = await findBlockAtTimestamp(client, chainId, timestamp, Number(head.number), Number(head.timestamp));
          return { chainId, block: block.blockNumber, timestamp: block.timestamp };
        },
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 30 * 60 * 1000,
        refetchOnWindowFocus: false,
        retry: false,
      };
    }),
    combine: (queries) => {
      const isLoading = queries.some((q) => q.isPending);
      const data: Record<number, { block: number; timestamp: number }> = {};
      for (const query of queries) {
        if (!query.data) continue;
        const { chainId, block, timestamp } = query.data;
        data[chainId] = { block, timestamp };
      }
      return {
        data: isLoading || !queries.length ? undefined : data,
        isLoading,
        isFetching: queries.some((q) => q.isFetching),
        error: queries.find((q) => q.error)?.error,
      };
    },
  });
};

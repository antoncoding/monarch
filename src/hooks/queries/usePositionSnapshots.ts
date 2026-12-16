import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import { supportsHistoricalStateRead, type SupportedNetworks } from '@/utils/networks';
import { getAnalyticsClient } from '@/utils/rpc';
import { fetchPositionsSnapshots, type PositionSnapshot } from '@/utils/positions';
import { buildIndexedPositionSnapshotsAtBoundary } from '@/utils/position-boundary-snapshots';
import type { MarketPosition, UserTransaction } from '@/utils/types';
import { getUserTransactionIdentity } from '@/utils/user-transactions';

type UsePositionSnapshotsOptions = {
  positions: MarketPosition[] | undefined;
  user: string | undefined;
  snapshotBlocks: Record<number, number>;
  boundaryBlockData: Record<number, { block: number; timestamp: number }>;
  transactions: UserTransaction[];
  historyReady: boolean;
};

export const usePositionSnapshots = ({
  positions,
  user,
  snapshotBlocks,
  boundaryBlockData,
  transactions,
  historyReady,
}: UsePositionSnapshotsOptions) => {
  const { customRpcUrls } = useCustomRpcContext();
  const chainIds = Object.keys(snapshotBlocks).map(Number);
  const requiresIndexedTransactionHistory = chainIds.some((chainId) => !supportsHistoricalStateRead(chainId));
  const hasBoundaryDataForIndexedChains = chainIds.every(
    (chainId) => supportsHistoricalStateRead(chainId) || Boolean(boundaryBlockData[chainId]?.timestamp),
  );
  const transactionSignature = useMemo(() => {
    if (!requiresIndexedTransactionHistory) {
      return '';
    }

    let hash = 2_166_136_261;
    for (const transaction of transactions) {
      const identity = getUserTransactionIdentity(transaction);
      for (let index = 0; index < identity.length; index++) {
        hash ^= identity.charCodeAt(index);
        hash = Math.imul(hash, 16_777_619);
      }
    }

    return `${transactions.length}:${hash >>> 0}`;
  }, [requiresIndexedTransactionHistory, transactions]);

  return useQuery({
    queryKey: [
      'all-position-snapshots',
      snapshotBlocks,
      boundaryBlockData,
      user,
      positions?.map((p) => [p.market.morphoBlue.chain.id, p.market.uniqueKey]),
      customRpcUrls,
      transactionSignature,
    ],
    queryFn: async ({ signal }) => {
      if (!positions || !user) return {};

      const snapshotsByChain: Record<number, Map<string, PositionSnapshot>> = {};

      await Promise.all(
        Object.entries(snapshotBlocks).map(async ([chainId, blockNum]) => {
          const chainIdNum = Number(chainId);
          const chainPositions = positions.filter((p) => p.market.morphoBlue.chain.id === chainIdNum);

          if (chainPositions.length === 0) return;

          const marketIds = chainPositions.map((p) => p.market.uniqueKey);

          let snapshots: Map<string, PositionSnapshot>;
          if (supportsHistoricalStateRead(chainIdNum)) {
            // For chains that support historical RPC state reads, read the position directly at the boundary block.
            snapshots = await fetchPositionsSnapshots(
              marketIds,
              user as Address,
              chainIdNum,
              blockNum,
              getAnalyticsClient(chainIdNum, customRpcUrls[chainIdNum], signal),
            );
          } else {
            // For chains that do not support historical RPC state reads, rebuild the boundary snapshot from indexed events.
            snapshots = await buildIndexedPositionSnapshotsAtBoundary({
              positions: chainPositions,
              transactions,
              chainId: chainIdNum as SupportedNetworks,
              boundaryTimestamp: boundaryBlockData[chainIdNum].timestamp,
            });
          }

          snapshotsByChain[chainIdNum] = snapshots;
        }),
      );

      return snapshotsByChain;
    },
    enabled:
      !!positions &&
      !!user &&
      Object.keys(snapshotBlocks).length > 0 &&
      hasBoundaryDataForIndexedChains &&
      (!requiresIndexedTransactionHistory || historyReady),
    staleTime: 0,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  });
};

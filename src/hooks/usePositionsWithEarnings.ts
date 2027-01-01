import { useMemo } from 'react';
import type { SupplyChange } from '@/utils/position-earnings-history';
import { calculateEarningsFromSnapshot, calculateLifetimeEarningsFromHistory, getSnapshotBounds } from '@/utils/interest';
import type { MarketPosition, UserTransaction, MarketPositionWithEarnings } from '@/utils/types';
import { hasActiveSupplyPosition, initializePositionWithEmptyEarnings, type PositionSnapshot } from '@/utils/positions';
import { isSupplyPositionTransaction } from '@/utils/transactionGrouping';
import type { EarningsPeriod } from '@/stores/usePositionsFilters';

export type EarningsTimeRange = {
  startTimestamp: number;
  endTimestamp: number;
};

type UsePositionsWithEarningsOptions = {
  endSnapshotsByChain?: Record<number, Map<string, PositionSnapshot>>;
  endBlockData?: Record<number, { block: number; timestamp: number }>;
  fallbackEndTimestamp?: number;
  requiresEndSnapshots?: boolean;
  yesterday?: boolean;
  useLifetimeHistory?: boolean;
  changesByMarket?: Map<string, SupplyChange[]>;
  amountsOnly?: boolean;
};

// Simple helper for the period timestamp calculation
export const getPeriodTimestamp = (period: EarningsPeriod, endTimestamp: number = Math.floor(Date.now() / 1000)): number => {
  switch (period) {
    case 'yesterday':
      return Math.floor(endTimestamp / 86_400) * 86_400 - 86_400;
    case 'day':
      return endTimestamp - 86_400;
    case 'week':
      return endTimestamp - 7 * 86_400;
    case 'month':
      return endTimestamp - 30 * 86_400;
    case 'threemonth':
      return endTimestamp - 90 * 86_400;
    case 'sixmonth':
      return endTimestamp - 180 * 86_400;
    case 'all':
      return 0;
    default:
      return endTimestamp - 86_400;
  }
};

export const usePositionsWithEarnings = (
  positions: MarketPosition[],
  transactions: UserTransaction[],
  snapshotsByChain: Record<number, Map<string, PositionSnapshot>>,
  chainBlockData: Record<number, { block: number; timestamp: number }>,
  options: UsePositionsWithEarningsOptions = {},
): MarketPositionWithEarnings[] => {
  return useMemo(() => {
    const defaultEndTimestamp = options.fallbackEndTimestamp ?? Math.floor(Date.now() / 1000);
    const transactionsByMarket = new Map<string, UserTransaction[]>();

    for (const transaction of transactions) {
      if (!isSupplyPositionTransaction(transaction)) continue;
      const marketKey = transaction.data?.market?.uniqueKey?.toLowerCase();
      if (!marketKey) continue;

      const key = `${transaction.chainId ?? 'unknown'}:${marketKey}`;
      const marketTransactions = transactionsByMarket.get(key) ?? [];
      marketTransactions.push(transaction);
      transactionsByMarket.set(key, marketTransactions);
    }

    return positions.map((position) => {
      const chainId = position.market.morphoBlue.chain.id;
      const marketIdLower = position.market.uniqueKey.toLowerCase();
      const marketTxs =
        transactionsByMarket.get(`${chainId}:${marketIdLower}`) ?? transactionsByMarket.get(`unknown:${marketIdLower}`) ?? [];
      const hasSupplyHistory = Boolean(position.hasSupplyHistory) || hasActiveSupplyPosition(position) || marketTxs.length > 0;
      const chainData = chainBlockData[chainId];
      if (position.isIndexed || !chainData?.timestamp) {
        return initializePositionWithEmptyEarnings(position, hasSupplyHistory);
      }

      const startTimestamp = chainData.timestamp;
      const endTimestamp = options.endBlockData?.[chainId]?.timestamp ?? defaultEndTimestamp;
      if (endTimestamp <= startTimestamp) {
        return initializePositionWithEmptyEarnings(position, hasSupplyHistory);
      }

      const endSnapshot = options.endSnapshotsByChain?.[chainId]?.get(marketIdLower);
      if (options.requiresEndSnapshots && !endSnapshot) {
        return initializePositionWithEmptyEarnings(position, hasSupplyHistory);
      }

      const endingBalance = BigInt(endSnapshot?.supplyAssets ?? position.state.supplyAssets);

      // Get past balance from snapshot
      const chainSnapshots = snapshotsByChain[chainId];
      const pastSnapshot = chainSnapshots?.get(marketIdLower);
      if (!pastSnapshot) {
        return initializePositionWithEmptyEarnings(position, hasSupplyHistory);
      }

      const pastBalance = BigInt(pastSnapshot.supplyAssets);

      const earnings =
        options.useLifetimeHistory && position.supplyHistory
          ? calculateLifetimeEarningsFromHistory(endingBalance, position.supplyHistory, marketTxs, endTimestamp)
          : calculateEarningsFromSnapshot(
              endingBalance,
              pastBalance,
              options.changesByMarket?.get(`${chainId}:${marketIdLower}`) ?? marketTxs,
              startTimestamp,
              endTimestamp,
              getSnapshotBounds(chainData.block, options.requiresEndSnapshots),
            );

      return {
        ...position,
        awaitingFirstDay:
          options.yesterday &&
          hasActiveSupplyPosition(position) &&
          pastSnapshot.supplyShares === '0' &&
          endSnapshot?.supplyShares === '0' &&
          earnings.totalDeposits === 0n &&
          earnings.totalWithdraws === 0n,
        earned: earnings.earned.toString(),
        actualApy: options.amountsOnly ? 0 : earnings.apy,
        avgCapital: options.amountsOnly ? '0' : earnings.avgCapital.toString(),
        effectiveTime: options.amountsOnly ? 0 : earnings.effectiveTime,
        totalDeposits: earnings.totalDeposits.toString(),
        totalWithdraws: earnings.totalWithdraws.toString(),
        hasSupplyHistory,
      };
    });
  }, [
    positions,
    transactions,
    snapshotsByChain,
    chainBlockData,
    options.endSnapshotsByChain,
    options.endBlockData,
    options.fallbackEndTimestamp,
    options.requiresEndSnapshots,
    options.yesterday,
    options.useLifetimeHistory,
    options.changesByMarket,
    options.amountsOnly,
  ]);
};

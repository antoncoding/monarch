import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { type SupportedNetworks, supportsHistoricalStateRead } from '@/utils/networks';
import useUserPositions, { type UserPositionMarketHint } from './useUserPositions';
import { useBlocksAtTimestamps } from './queries/useBlocksAtTimestamps';
import { usePositionSnapshots } from './queries/usePositionSnapshots';
import { useDailySupplyHistory, usePositionEarningsHistory } from './queries/usePositionEarningsHistory';
import { usePositionsWithEarnings, getPeriodTimestamp, type EarningsTimeRange } from './usePositionsWithEarnings';
import { mergeUserTransactionsWithRecentCache, reconcileUserTransactionHistoryCache } from '@/utils/user-transaction-history-cache';
import type { EarningsPeriod } from '@/stores/usePositionsFilters';
import { buildAllTimePositionBoundary } from '@/utils/position-boundary-snapshots';
import { hasActiveSupplyPosition } from '@/utils/positions';

export type { EarningsPeriod } from '@/stores/usePositionsFilters';
export type { EarningsTimeRange } from './usePositionsWithEarnings';

const RECENT_POSITION_TRANSACTION_WINDOW_SECONDS = 10 * 60;

type UseUserPositionsSummaryDataOptions = {
  allowIndexedBalances?: boolean;
  enabled?: boolean;
  marketHints?: UserPositionMarketHint[];
  sourceMarketKeysProvided?: boolean;
  showEmpty?: boolean;
  customRange?: EarningsTimeRange | null;
};

const useUserPositionsSummaryData = (
  user: string | undefined,
  period: EarningsPeriod = 'day',
  chainIds?: SupportedNetworks[],
  options: UseUserPositionsSummaryDataOptions = {},
) => {
  const queryClient = useQueryClient();
  const enabled = options.enabled ?? true;
  const activeUser = enabled ? user : undefined;
  const customRange = options.customRange;
  const [refreshing, setRefreshing] = useState(false);

  const {
    data: displayPositions,
    blacklistedPositionCount,
    refetch: refetchPositions,
    balancesUpdatedAt,
    balanceError,
    isPlaceholderData,
    loading: positionsLoading,
    isRefetching,
    positionsError,
    incomplete,
  } = useUserPositions(activeUser, options.showEmpty ?? true, chainIds, {
    allowIndexedBalances: options.allowIndexedBalances,
    marketHints: options.marketHints,
    sourceMarketKeysProvided: options.sourceMarketKeysProvided,
  });

  // Indexed balances are suitable for display but have no common block
  // with the activity history. Never pass them to the earnings pipeline.
  const positions = useMemo(() => displayPositions.filter((p) => !p.isIndexed), [displayPositions]);
  const uniqueChainIds = useMemo(() => {
    if (chainIds && positions.length === displayPositions.length) return chainIds;
    return [...new Set(positions.map((p) => p.market.morphoBlue.chain.id as SupportedNetworks))];
  }, [chainIds, positions, displayPositions.length]);

  const validatedCustomRange = useMemo((): EarningsTimeRange | null => {
    const nowTimestamp = Math.floor(Date.now() / 1000);

    if (
      customRange &&
      Number.isFinite(customRange.startTimestamp) &&
      Number.isFinite(customRange.endTimestamp) &&
      customRange.startTimestamp < customRange.endTimestamp
    ) {
      const startTimestamp = Math.max(0, Math.floor(customRange.startTimestamp));
      const endTimestamp = Math.min(Math.floor(customRange.endTimestamp), nowTimestamp);

      if (startTimestamp < endTimestamp) {
        return { startTimestamp, endTimestamp };
      }
    }

    return null;
  }, [customRange?.startTimestamp, customRange?.endTimestamp]);

  const yesterday = period === 'yesterday' && !validatedCustomRange;
  const [dayStart, setDayStart] = useState(() => Math.floor(Date.now() / 86_400_000) * 86_400);
  useEffect(() => {
    if (!yesterday || !enabled) return;
    const advance = () => {
      if (!document.hidden) setDayStart(Math.floor(Date.now() / 86_400_000) * 86_400);
    };
    advance();
    document.addEventListener('visibilitychange', advance);
    const timer = window.setTimeout(advance, Math.max(0, (dayStart + 86_400) * 1000 - Date.now()));
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', advance);
    };
  }, [dayStart, enabled, yesterday]);

  const selectedRange = useMemo((): EarningsTimeRange => {
    if (yesterday) return { startTimestamp: getPeriodTimestamp(period, dayStart), endTimestamp: dayStart };
    if (validatedCustomRange) return validatedCustomRange;

    // A rolling window advances with its closing balance, including on manual refresh.
    const endTimestamp = Math.floor((balancesUpdatedAt || Date.now()) / 1000);
    return { startTimestamp: getPeriodTimestamp(period, endTimestamp), endTimestamp };
  }, [period, validatedCustomRange, yesterday, dayStart, balancesUpdatedAt]);

  const requiresEndSnapshot = yesterday || Boolean(validatedCustomRange);
  const isAllTime = period === 'all' && !requiresEndSnapshot;
  // A manual refresh can change both the markets and the rolling cutoff.
  // Wait for those inputs before reading blocks or raw events for the new window.
  const waitingForBalances = refreshing || isPlaceholderData;
  const requiresFullAllTimeHistory =
    isAllTime &&
    Boolean(
      positions?.some((position) => (Boolean(position.hasSupplyHistory) || hasActiveSupplyPosition(position)) && !position.supplyHistory),
    );

  const request = {
    user: isPlaceholderData ? undefined : activeUser,
    positions,
    chainIds: uniqueChainIds,
    range: isAllTime || validatedCustomRange ? undefined : selectedRange,
  };
  const supply = useDailySupplyHistory(request, yesterday && !balanceError);
  const { boundaries, waitingForRates } = supply;
  const waitForSnapshots = yesterday
    ? !positions.length || isPlaceholderData || waitingForRates
    : waitingForBalances && !requiresEndSnapshot;
  const snapshotChains = !enabled || isAllTime || waitForSnapshots ? [] : uniqueChainIds.filter((id) => !boundaries?.blocks[id]);
  const startTargetTimestamps = Object.fromEntries(snapshotChains.map((id) => [id, selectedRange.startTimestamp]));
  const endTargetTimestamps = requiresEndSnapshot ? Object.fromEntries(snapshotChains.map((id) => [id, selectedRange.endTimestamp])) : {};

  const {
    data: actualBlockData,
    error: startError,
    isLoading: isLoadingBlockTimestamps,
    isFetching: isFetchingBlockTimestamps,
  } = useBlocksAtTimestamps(startTargetTimestamps);

  const {
    data: endBlockData,
    error: endError,
    isLoading: isLoadingEndBlockTimestamps,
    isFetching: isFetchingEndBlockTimestamps,
  } = useBlocksAtTimestamps(endTargetTimestamps);

  const snapshotBlocks = useMemo(
    () => Object.fromEntries(Object.entries(actualBlockData ?? {}).map(([chainId, blockData]) => [Number(chainId), blockData.block])),
    [actualBlockData],
  );

  const endSnapshotBlocks = useMemo(
    () => Object.fromEntries(Object.entries(endBlockData ?? {}).map(([chainId, blockData]) => [Number(chainId), blockData.block])),
    [endBlockData],
  );

  const transactionTimestampGte = useMemo(() => {
    if (isAllTime) {
      return requiresFullAllTimeHistory ? undefined : Math.max(0, selectedRange.endTimestamp - RECENT_POSITION_TRANSACTION_WINDOW_SECONDS);
    }

    const boundaryTimestamps = Object.values(actualBlockData ?? {}).map((blockData) => blockData.timestamp);
    if (boundaries) boundaryTimestamps.push(selectedRange.startTimestamp);
    return boundaryTimestamps.length > 0 ? Math.min(...boundaryTimestamps) : selectedRange.startTimestamp;
  }, [actualBlockData, boundaries, isAllTime, requiresFullAllTimeHistory, selectedRange.endTimestamp, selectedRange.startTimestamp]);

  // The block lookup can move the boundary by a few seconds. Starting with
  // the provisional timestamp replays the whole history under a second key.
  // A failed lookup still falls back to the requested range above.
  const waitingForHistoryStart =
    waitingForBalances || waitingForRates || (!isAllTime && (isLoadingBlockTimestamps || isLoadingEndBlockTimestamps));
  const {
    data: txData,
    error: historyError,
    isLoading: isLoadingTransactions,
    isFetching: isFetchingTransactions,
    changesByMarket,
    amountsOnly,
  } = usePositionEarningsHistory({
    ...request,
    supply,
    timestampGte: transactionTimestampGte,
    waiting: waitingForHistoryStart,
    starts: actualBlockData,
    ends: endBlockData,
  });

  const mergedTransactions = useMemo(
    () =>
      activeUser
        ? mergeUserTransactionsWithRecentCache({
            userAddress: activeUser,
            chainIds: uniqueChainIds,
            apiTransactions: txData?.items ?? [],
          })
        : [],
    [activeUser, uniqueChainIds, txData?.items],
  );

  useEffect(() => {
    if (!activeUser) {
      return;
    }

    reconcileUserTransactionHistoryCache({
      userAddress: activeUser,
      chainIds: uniqueChainIds,
      apiTransactions: txData?.items ?? [],
    });
  }, [activeUser, uniqueChainIds, txData?.items]);

  // Lifetime earnings start from a zero balance immediately before the first supply.
  // Deriving that boundary from complete history avoids an invalid contract read at chain block 0.
  const allTimeBoundary = useMemo(
    () => (isAllTime ? buildAllTimePositionBoundary(positions ?? [], mergedTransactions) : null),
    [isAllTime, mergedTransactions, positions],
  );

  const {
    data: allSnapshots,
    error: snapshotsError,
    isLoading: isLoadingSnapshots,
    isFetching: isFetchingSnapshots,
  } = usePositionSnapshots({
    positions,
    user: activeUser,
    snapshotBlocks,
    boundaryBlockData: actualBlockData ?? {},
    transactions: mergedTransactions,
    historyReady: !!txData && !historyError,
  });

  // An unavailable history cannot be interpreted as zero deposits. Preserve
  // balances but withhold earnings for any chain without a complete history.
  const startBlockData = useMemo(
    () => allTimeBoundary?.blockData ?? { ...actualBlockData, ...boundaries?.blocks },
    [allTimeBoundary, actualBlockData, boundaries],
  );
  // A retained balance can predate a deposit already visible in history.
  // Fixed windows with two independent archive reads don't need a live balance.
  const staleChains = useMemo(
    () => (balanceError ? uniqueChainIds.filter((id) => !requiresEndSnapshot || !supportsHistoricalStateRead(id)) : []),
    [balanceError, uniqueChainIds, requiresEndSnapshot],
  );
  const earningsBlockData = useMemo(() => {
    if (!txData || historyError) return {};
    const data = { ...startBlockData };
    for (const id of staleChains) delete data[id];
    for (const id of txData.failedChainIds ?? []) delete data[id];
    return data;
  }, [txData, historyError, startBlockData, staleChains]);
  const startSnapshotsByChain = useMemo(
    () => allTimeBoundary?.snapshotsByChain ?? { ...allSnapshots, ...boundaries?.opening },
    [allTimeBoundary, allSnapshots, boundaries],
  );

  const {
    data: endSnapshots,
    error: endSnapshotsError,
    isLoading: isLoadingEndSnapshots,
    isFetching: isFetchingEndSnapshots,
  } = usePositionSnapshots({
    positions,
    user: activeUser,
    snapshotBlocks: endSnapshotBlocks,
    boundaryBlockData: endBlockData ?? {},
    transactions: mergedTransactions,
    historyReady: !!txData && !historyError,
  });

  const endSnapshotsByChain = useMemo(() => ({ ...endSnapshots, ...boundaries?.closing }), [endSnapshots, boundaries]);
  const positionsWithEarnings = usePositionsWithEarnings(displayPositions, mergedTransactions, startSnapshotsByChain, earningsBlockData, {
    endSnapshotsByChain,
    endBlockData: endBlockData ?? {},
    fallbackEndTimestamp: selectedRange.endTimestamp,
    requiresEndSnapshots: requiresEndSnapshot,
    yesterday,
    useLifetimeHistory: isAllTime,
    changesByMarket,
    amountsOnly,
  });

  const earningsRangesByChain = useMemo(() => {
    const ranges: Record<number, EarningsTimeRange> = {};

    uniqueChainIds.forEach((chainId) => {
      const startTimestamp = startBlockData[chainId]?.timestamp;
      if (!startTimestamp) return;

      ranges[chainId] = {
        startTimestamp,
        endTimestamp: endBlockData?.[chainId]?.timestamp ?? selectedRange.endTimestamp,
      };
    });

    return ranges;
  }, [uniqueChainIds, startBlockData, endBlockData, selectedRange.endTimestamp]);

  const refetch = async (onSuccess?: () => void) => {
    if (!activeUser) {
      onSuccess?.();
      return;
    }

    try {
      setRefreshing(true);
      await refetchPositions();
      await queryClient.invalidateQueries({ queryKey: ['user-transactions'] }, { cancelRefetch: false });
      // Confirmed historical blocks are immutable. Retry failed lookups
      // without repeating every successful chain or cancelling a new window.
      await queryClient.invalidateQueries({ queryKey: ['blocks-at-timestamps'], predicate: (q) => q.state.status === 'error' });
      await queryClient.invalidateQueries({ queryKey: ['all-position-snapshots'] }, { cancelRefetch: false });

      onSuccess?.();
    } catch (refetchError) {
      console.error('Error refetching positions:', refetchError);
    } finally {
      setRefreshing(false);
    }
  };

  const earningsError =
    (staleChains.length ? balanceError : null) ??
    historyError ??
    startError ??
    endError ??
    snapshotsError ??
    endSnapshotsError ??
    (txData?.error ? new Error(txData.error) : null);
  const isEarningsLoading =
    enabled &&
    (isLoadingSnapshots ||
      isFetchingSnapshots ||
      isLoadingEndSnapshots ||
      isFetchingEndSnapshots ||
      isLoadingTransactions ||
      isFetchingTransactions ||
      waitingForHistoryStart ||
      isFetchingBlockTimestamps ||
      isLoadingEndBlockTimestamps ||
      isFetchingEndBlockTimestamps);
  const isInterestLoading = amountsOnly
    ? isLoadingSnapshots || isFetchingSnapshots || isLoadingEndSnapshots || isFetchingEndSnapshots
    : isEarningsLoading;

  const loadingStates = {
    positions: positionsLoading,
    snapshots: isLoadingSnapshots,
    transactions: waitingForHistoryStart || isLoadingTransactions,
  };

  return {
    positions: positionsWithEarnings,
    blacklistedPositionCount,
    periodStart: selectedRange.startTimestamp,
    periodEnd: requiresEndSnapshot ? selectedRange.endTimestamp : undefined,
    isPositionsLoading: positionsLoading,
    isEarningsLoading,
    isInterestLoading,
    isRefetching: refreshing || isRefetching || isFetchingTransactions,
    error: positionsError ?? earningsError,
    holdingsError: incomplete || !displayPositions.length ? positionsError : null,
    earningsError,
    refetch,
    loadingStates,
    actualBlockData: startBlockData,
    endSnapshotsByChain,
    earningsRangesByChain,
    snapshotsByChain: startSnapshotsByChain,
    transactions: mergedTransactions,
  };
};

export default useUserPositionsSummaryData;

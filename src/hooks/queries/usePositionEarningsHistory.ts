import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchPositionDailyFlows } from '@/data-sources/monarch-api/position-daily-flows';
import { supportsHistoricalStateRead } from '@/utils/networks';
import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { planSupplyHistory, supplyChangesForEarnings, supplyMarketKey, type SupplyChange } from '@/utils/position-earnings-history';
import { hasActiveSupplyPosition } from '@/utils/positions';
import { isSupplyPositionTransaction } from '@/utils/transactionGrouping';
import type { MarketPosition, UserTransaction } from '@/utils/types';
import { mergeUserTransactionsWithRecentCache } from '@/utils/user-transaction-history-cache';
import { emptyTransactionResponse } from '@/utils/user-transactions';
import { useUserTransactionsQuery } from './useUserTransactionsQuery';
import type { EarningsTimeRange } from '../usePositionsWithEarnings';

const EMPTY_HISTORY = emptyTransactionResponse();

export function usePositionEarningsHistory({
  user,
  positions,
  chainIds,
  range,
  starts,
  ends,
  timestampGte,
  waiting,
}: {
  user?: string;
  positions: MarketPosition[];
  chainIds: number[];
  range?: EarningsTimeRange;
  starts?: Record<number, { timestamp: number }>;
  ends?: Record<number, { timestamp: number }>;
  timestampGte?: number;
  waiting: boolean;
}) {
  const enabled = !!user && positions.length > 0;
  // Receipts need real transaction hashes to reconcile. Chains without
  // historical state also need borrow and collateral events through now.
  const eligible = useMemo(() => {
    if (!range || !enabled || mergeUserTransactionsWithRecentCache({ userAddress: user, chainIds, apiTransactions: [] }).length > 0)
      return [];
    return chainIds.filter(
      (id) =>
        supportsHistoricalStateRead(id) &&
        !positions.some(
          (p) => p.market.morphoBlue.chain.id === id && (p.hasSupplyHistory || hasActiveSupplyPosition(p)) && !p.supplyHistory,
        ),
    );
  }, [range, enabled, user, chainIds, positions]);
  const markets = useMemo(() => [...new Set(positions.map((p) => p.market.uniqueKey.toLowerCase()))], [positions]);
  const startDay = Math.floor((range?.startTimestamp ?? 0) / 86_400) * 86_400;
  const endDay = Math.floor((range?.endTimestamp ?? 0) / 86_400) * 86_400;
  const useDaily = enabled && eligible.length > 0;
  const daily = useQuery({
    // Share the transaction invalidation prefix, including after a deposit.
    queryKey: ['user-transactions', 'daily', user, eligible, markets, startDay, endDay],
    queryFn: ({ signal }) =>
      fetchPositionDailyFlows({
        userAddress: user ?? '',
        chainIds: eligible,
        marketIds: markets,
        startTimestamp: startDay,
        endTimestamp: endDay,
        includeCurrentBucket: true,
        signal,
      }),
    enabled: useDaily,
    ...paginatedQueryOptions,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const pending = waiting || (useDaily && daily.isLoading);
  const plan = useMemo(() => {
    if (!useDaily || !range || pending || daily.error || !daily.data) return null;
    const ranges = Object.fromEntries(
      eligible.map((id) => [
        id,
        {
          startTimestamp: starts?.[id]?.timestamp ?? range.startTimestamp,
          endTimestamp: ends?.[id]?.timestamp ?? range.endTimestamp,
        },
      ]),
    );
    const result = planSupplyHistory(daily.data, ranges);
    // An empty day is legitimate unless the independent Position cursor
    // says there was supply activity in that window. Fall back to raw history.
    for (const p of positions) {
      const id = p.market.morphoBlue.chain.id;
      const last = p.supplyHistory?.lastSupplyActivityTimestamp;
      if (!ranges[id] || !last || last <= ranges[id].startTimestamp || last > ranges[id].endTimestamp) continue;
      const rows = result.byMarket.get(supplyMarketKey(id, p.market.uniqueKey));
      if (!rows?.some((row) => row.lastActivityTimestamp >= last)) return null;
    }
    return result;
  }, [daily.data, daily.error, eligible, ends, pending, positions, range, starts, useDaily]);

  const fullChains = useMemo(() => (plan ? chainIds.filter((id) => !eligible.includes(id)) : chainIds), [plan, chainIds, eligible]);
  const timed = plan?.timed ?? [];
  const rawChains = useMemo(
    () => (plan ? [...new Set([...fullChains, ...plan.timed.map((f) => f.chainId)])] : fullChains),
    [fullChains, plan],
  );
  const rawMarkets = plan
    ? [
        ...new Set([
          ...positions.filter((p) => fullChains.includes(p.market.morphoBlue.chain.id)).map((p) => p.market.uniqueKey),
          ...timed.map((f) => f.marketId),
        ]),
      ]
    : markets;
  const supplyOnly = !!plan && !fullChains.length && timed.length > 0;
  // Fetch each required bucket in full so we can verify the response before
  // applying the snapshot's strict timestamp bounds. Batch markets together.
  const firstActivity = timed.reduce(
    (earliest, flow) => Math.min(earliest, flow.firstActivityTimestamp),
    supplyOnly ? Number.POSITIVE_INFINITY : (timestampGte ?? Number.POSITIVE_INFINITY),
  );
  const raw = useUserTransactionsQuery({
    filters: {
      userAddress: user ? [user] : [],
      chainIds: rawChains,
      marketUniqueKeys: rawMarkets,
      timestampGte: timed.length ? firstActivity : timestampGte,
      timestampLte: supplyOnly ? timed.reduce((latest, flow) => Math.max(latest, flow.lastActivityTimestamp), 0) : undefined,
    },
    paginate: true,
    supplyOnly,
    enabled: enabled && !pending && rawChains.length > 0,
  });
  const needsRaw = rawChains.length > 0;
  const loading = pending || (needsRaw && raw.isLoading);
  const amountsOnly = !!plan && !plan.needsSplit && supplyOnly && raw.isLoading;
  const history = useMemo(() => {
    // Raw history may cover only a subset of the portfolio. Never reuse
    // retained events on error or discard unrelated daily-only earnings.
    if (pending) return { data: undefined };
    const events = raw.error ? { ...emptyTransactionResponse(raw.error.message), failedChainIds: rawChains } : raw.data;
    const data = needsRaw && !amountsOnly ? events : EMPTY_HISTORY;
    if (!plan || !data) return { data };
    const failed = new Set(data.failedChainIds);
    const byMarket = new Map<string, UserTransaction[]>();
    for (const tx of data.items) {
      if (!tx.chainId || !isSupplyPositionTransaction(tx)) continue;
      const key = supplyMarketKey(tx.chainId, tx.data.market.uniqueKey);
      const list = byMarket.get(key) ?? [];
      list.push(tx);
      byMarket.set(key, list);
    }
    const resolved = new Map<string, SupplyChange[]>();
    for (const [key, days] of plan.byMarket) {
      const chainId = days[0].chainId;
      if (failed.has(chainId)) continue;
      const changes = supplyChangesForEarnings(days, byMarket.get(key) ?? [], amountsOnly);
      if (changes) resolved.set(key, changes);
      else failed.add(chainId);
    }
    // Match the paginated history contract so a bad bucket does not erase
    // confirmed amounts on unrelated chains or count as an empty day.
    return {
      changesByMarket: resolved,
      data:
        failed.size > (data.failedChainIds?.length ?? 0)
          ? {
              ...data,
              failedChainIds: [...failed],
              error: data.error ?? 'Supply activity changed while loading earnings. Refresh to try again.',
            }
          : data,
    };
  }, [amountsOnly, needsRaw, pending, plan, raw.data, raw.error, rawChains]);
  return {
    ...history,
    amountsOnly,
    error: needsRaw && !plan ? raw.error : null,
    isLoading: loading,
    isFetching: (useDaily && daily.isFetching) || (needsRaw && raw.isFetching),
  };
}

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchMarketBalances, getLiveMarketQuote } from '@/data-sources/rpc/market';
import { useCustomRpc } from '@/stores/useCustomRpc';
import { applyLiveMarketQuote, isNewerMarketState } from '@/utils/market-spot-rates';
import { getAnalyticsClient } from '@/utils/rpc';
import type { Market } from '@/utils/types';

const REFRESH_INTERVAL = 30_000;
type Quotes = Map<string, NonNullable<ReturnType<typeof getLiveMarketQuote>>>;

// A same-loan picker and its parent share the batch even if they sort the rows
// differently. Keep the query independent of selection, prices and metadata.
export function useFreshMarketsState(markets: Market[], enabled = true) {
  const chainId = markets[0]?.morphoBlue.chain.id;
  const rpcUrl = useCustomRpc((state) => state.customRpcUrls[chainId]);
  const byId = useMemo(
    () =>
      new Map(markets.filter((market) => market.morphoBlue.chain.id === chainId).map((market) => [market.uniqueKey.toLowerCase(), market])),
    [markets, chainId],
  );
  const ids = useMemo(() => [...byId.keys()].sort(), [byId]);

  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['fresh-markets-state', chainId, rpcUrl, ids],
    queryFn: async ({ signal, client, queryKey }) => {
      const rpc = getAnalyticsClient(chainId, rpcUrl, signal);
      const balances = await fetchMarketBalances(ids, chainId, rpc, undefined, true);
      signal.throwIfAborted();
      const previous = client.getQueryData<{ quotes: Quotes }>(queryKey);
      const quotes = new Map(previous?.quotes);
      let updated = 0;
      for (const [i, id] of ids.entries()) {
        const market = byId.get(id);
        const totals = balances[i];
        if (!market || !totals) continue;
        const live = getLiveMarketQuote(market, totals);
        if (!live || live.timestamp < (quotes.get(id)?.timestamp ?? 0)) continue;
        quotes.set(id, live);
        updated++;
      }
      if (!updated) throw new Error('Market quotes unavailable');
      return { quotes, incomplete: updated < ids.length };
    },
    enabled: enabled && !!ids.length,
    staleTime: REFRESH_INTERVAL,
    gcTime: 5 * 60_000,
    retry: false,
    retryOnMount: false,
    refetchInterval: REFRESH_INTERVAL,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  const freshMarkets = useMemo(() => {
    if (!enabled || !data) return markets;
    return markets.map((market) => {
      const live = data.quotes.get(market.uniqueKey.toLowerCase());
      if (!live || market.morphoBlue.chain.id !== chainId) return market;
      if ('ratesAsOf' in live && isNewerMarketState(market.state, live)) return market;
      return applyLiveMarketQuote(market, live);
    });
  }, [markets, data, enabled, chainId]);

  return { markets: freshMarkets, quotes: data?.quotes, stale: !!error || !!data?.incomplete, isFetching, refetch };
}

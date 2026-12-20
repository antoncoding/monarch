import { SharesMath } from '@morpho-org/blue-sdk';
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { usePublicClient } from 'wagmi';
import { supportsMorphoApi } from '@/config/dataSources';
import { fetchMonarchUserPositionStateForMarket } from '@/data-sources/monarch-api';
import { fetchMorphoUserPositionState } from '@/data-sources/morpho-api/positions';
import { fetchPositionSnapshot } from '@/utils/positions';
import type { MarketPosition } from '@/utils/types';

type SnapshotState = NonNullable<Awaited<ReturnType<typeof fetchPositionSnapshot>>>;

const buildPositionStateFromSnapshot = (snapshot: SnapshotState): MarketPosition['state'] => ({
  supplyAssets: snapshot.supplyAssets.toString(),
  supplyShares: snapshot.supplyShares.toString(),
  borrowAssets: snapshot.borrowAssets.toString(),
  borrowShares: snapshot.borrowShares.toString(),
  collateral: snapshot.collateral,
});

const buildPositionFromLiveMarket = (
  market: MarketPosition['market'],
  state: Pick<MarketPosition['state'], 'supplyShares' | 'borrowShares' | 'collateral'>,
): MarketPosition => {
  const supplyAssets = SharesMath.toAssets(
    BigInt(state.supplyShares),
    BigInt(market.state.supplyAssets),
    BigInt(market.state.supplyShares),
    'Down',
  ).toString();
  const borrowAssets = SharesMath.toAssets(
    BigInt(state.borrowShares),
    BigInt(market.state.borrowAssets),
    BigInt(market.state.borrowShares),
    'Up',
  ).toString();

  return {
    market,
    state: {
      supplyShares: state.supplyShares,
      supplyAssets,
      borrowShares: state.borrowShares,
      borrowAssets,
      collateral: state.collateral,
    },
  };
};

// Every launcher already has the market. Fetching the global registry here
// would also start unrelated price, listing and supplying-vault requests.
const useUserPosition = (user: string | undefined, market: MarketPosition['market'] | null | undefined) => {
  const chainId = market?.morphoBlue.chain.id;
  const marketKey = market?.uniqueKey.toLowerCase();
  const publicClient = usePublicClient({ chainId });
  const {
    data,
    isLoading,
    error,
    refetch: refetchQuery,
    isRefetching,
  } = useQuery({
    queryKey: ['userPosition', user, chainId, marketKey],
    queryFn: async ({ signal }): Promise<MarketPosition | null> => {
      if (!user || !market || !marketKey || !chainId) return null;
      if (publicClient) {
        const snapshot = await fetchPositionSnapshot(marketKey, user as Address, chainId, undefined, publicClient).catch(() => null);
        if (snapshot) return { market, state: buildPositionStateFromSnapshot(snapshot) };
      }
      signal.throwIfAborted();
      let state;
      try {
        state = await fetchMonarchUserPositionStateForMarket(marketKey, user, chainId, signal);
      } catch (cause) {
        signal.throwIfAborted();
        if (!supportsMorphoApi(chainId)) throw cause;
        state = await fetchMorphoUserPositionState(user, market, signal);
      }
      return state ? buildPositionFromLiveMarket(market, state) : null;
    },
    enabled: Boolean(user && marketKey && chainId),
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  // refetch with onsuccess callback
  const refetch = (onSuccess?: () => void) => {
    refetchQuery({ throwOnError: true })
      .then(() => {
        // Call onSuccess callback if provided after successful refetch
        onSuccess?.();
      })
      .catch((err) => {
        // Optional: Log error during refetch, but don't trigger onSuccess
        console.error('Error during refetch triggered by refetch function:', err);
      });
  };

  return {
    position: data ?? null,
    loading: isLoading,
    isRefetching,
    error,
    refetch,
  };
};

export default useUserPosition;

import { useMarketPageRefresh } from './useMarketPageRefresh';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { addListedTokens } from '@/data-sources/monarch-api/listed-tokens';
import { useListedTokensQuery } from './useListedTokensQuery';
import { useRobinhoodTokensQuery } from './useRobinhoodTokensQuery';
import { z } from 'zod';
import { SupportedNetworks, getViemChain } from '@/utils/networks';
import { supportedTokens } from '@/utils/tokens';
import type { ERC20Token } from '@/utils/tokens';

const PendleAssetSchema = z.object({
  address: z.string(),
  chainId: z.number(),
  symbol: z.string(),
  decimals: z.number(),
  proIcon: z.string().nullable(),
});

type PendleAsset = z.infer<typeof PendleAssetSchema>;

const localTokensWithSource: ERC20Token[] = supportedTokens.map((token) => ({
  ...token,
  source: 'local',
}));
const PENDLE_SUPPORTED_NETWORKS = [
  SupportedNetworks.Mainnet,
  SupportedNetworks.Optimism,
  SupportedNetworks.Base,
  SupportedNetworks.Arbitrum,
  SupportedNetworks.HyperEVM,
  SupportedNetworks.Monad,
] as const;
const TOKEN_METADATA_STALE_TIME = 30 * 60 * 1000;
const TOKEN_METADATA_REFETCH_INTERVAL = 30 * 60 * 1000;

async function fetchPendleAssets(chainId: number): Promise<PendleAsset[]> {
  const response = await fetch(`https://api-v2.pendle.finance/core/v1/${chainId}/assets/all`);
  if (!response.ok) {
    throw new Error(`Failed to fetch Pendle assets for chain ${chainId}: ${response.status}`);
  }

  const data = z.array(z.unknown()).parse(await response.json());
  const assets: PendleAsset[] = [];
  for (const item of data) {
    const parsedAsset = PendleAssetSchema.safeParse(item);
    if (parsedAsset.success) assets.push(parsedAsset.data);
  }
  return assets;
}

function convertPendleAssetToToken(asset: PendleAsset, chainId: SupportedNetworks): ERC20Token {
  return {
    symbol: asset.symbol,
    decimals: asset.decimals,
    img: asset.proIcon ?? undefined,
    networks: [
      {
        chain: getViemChain(chainId),
        address: asset.address,
      },
    ],
    isFactoryToken: true,
    protocol: {
      name: 'Pendle',
    },
    source: 'external',
  };
}

// Robinhood tokens are loaded separately after the market registry is ready.
export const useTokensQuery = ({ pollListedTokens = false } = {}) => {
  const query = useQuery({
    queryKey: ['tokens'],
    queryFn: async () => {
      const assetsByNetwork = await Promise.all(
        PENDLE_SUPPORTED_NETWORKS.map(async (network) => {
          const assets = await fetchPendleAssets(network);
          return assets.map((asset) => convertPendleAssetToToken(asset, network));
        }),
      );
      const pendleTokens = assetsByNetwork.flat();

      const filteredPendleTokens = pendleTokens.filter((pendleToken) => {
        return !pendleToken.networks.some((pendleNetwork) =>
          supportedTokens.some((supportedToken) =>
            supportedToken.networks.some(
              (supportedNetwork) =>
                supportedNetwork.address.toLowerCase() === pendleNetwork.address.toLowerCase() &&
                supportedNetwork.chain.id === pendleNetwork.chain.id,
            ),
          ),
        );
      });

      return [...localTokensWithSource, ...filteredPendleTokens];
    },
    staleTime: TOKEN_METADATA_STALE_TIME,
    refetchInterval: TOKEN_METADATA_REFETCH_INTERVAL,
    refetchOnWindowFocus: true,
    ...useMarketPageRefresh(),
  });

  const listed = useListedTokensQuery(pollListedTokens);
  const existing = query.data ?? localTokensWithSource;
  const registryTokens = useMemo(() => addListedTokens(existing, listed.data), [existing, listed.data]);
  const { data: robinhoodTokens } = useRobinhoodTokensQuery();
  const allTokens = useMemo(
    () => (robinhoodTokens?.length ? addListedTokens([...existing, ...robinhoodTokens], listed.data) : registryTokens),
    [existing, registryTokens, robinhoodTokens, listed.data],
  );

  const findToken = useCallback(
    (address: string, chainId: number) => {
      if (!address || !chainId) return undefined;
      return allTokens.find((token) =>
        token.networks.some((network) => network.address?.toLowerCase() === address.toLowerCase() && network.chain.id === chainId),
      );
    },
    [allTokens],
  );

  const getUniqueTokens = useCallback(
    (tokenList: { address: string; chainId: number }[]) => {
      return allTokens.filter((token) => {
        return tokenList.find((item) =>
          token.networks.find(
            (network) => network.address.toLowerCase() === item.address.toLowerCase() && network.chain.id === item.chainId,
          ),
        );
      });
    },
    [allTokens],
  );

  return {
    allTokens,
    registryTokens,
    robinhoodTokens,
    findToken,
    getUniqueTokens,
    listedRevision: listed.data?.updatedAt ?? 0,
    registryReady: !query.isPending && !listed.isPending,
    hasFetchedTokens: query.data !== undefined || listed.data !== undefined,
    isLoading: query.isPending || listed.isPending,
    isError:
      listed.isError ||
      (!!listed.data && Date.now() - listed.data.updatedAt > 24 * 60 * 60 * 1000) ||
      query.isError ||
      query.isRefetchError ||
      query.failureCount > 0,
    error: query.error ?? listed.error,
    refetch: () => Promise.all([query.refetch(), listed.refetch()]),
  };
};

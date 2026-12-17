import { envioPortfolioPositionsPageQuery, envioUserPositionForMarketQuery, envioUserPositionsPageQuery } from '@/graphql/envio-queries';
import { ALL_SUPPORTED_NETWORKS, type SupportedNetworks } from '@/utils/networks';
import type { SupplyPositionHistory } from '@/utils/types';
import { checkMarketPage, monarchGraphqlFetcher } from './fetchers';

type MonarchPositionMarket = {
  marketUniqueKey: string;
  chainId: number;
  hasSupplyHistory?: boolean;
  supplyHistory?: SupplyPositionHistory;
};

type MonarchUserPositionRow = {
  user?: string;
  marketId: string;
  chainId: number;
  supplyShares: string;
  borrowShares: string;
  collateral: string;
  firstSupplyTimestamp: string | null;
  lastSupplyActivityTimestamp: string | null;
  lastSupplyActivityBlockNumber: string | null;
  lastSupplyActivityLogIndex: number | null;
  supplyAssetsPrincipal: string;
  totalSuppliedAssets: string;
  totalWithdrawnAssets: string;
  supplyWeightedAssetsSeconds: string;
  supplyActiveSeconds: string;
};

type MonarchUserPositionsPageResponse = {
  data?: {
    Position?: MonarchUserPositionRow[];
  };
};

export type MonarchUserPositionState = {
  supplyShares: string;
  borrowShares: string;
  collateral: string;
};

export type MonarchAccountPositionMarket = MonarchPositionMarket & {
  account: string;
};

const MONARCH_POSITION_MARKETS_PAGE_SIZE = 500;

const isNonZero = (value: string | null | undefined): boolean => {
  return value !== null && value !== undefined && value !== '0';
};

const getSupplyHistory = (position: MonarchUserPositionRow): SupplyPositionHistory | undefined => {
  if (position.firstSupplyTimestamp === null || position.lastSupplyActivityTimestamp === null) {
    return undefined;
  }

  return {
    indexedSupplyShares: position.supplyShares,
    firstSupplyTimestamp: Number(position.firstSupplyTimestamp),
    lastSupplyActivityTimestamp: Number(position.lastSupplyActivityTimestamp),
    lastSupplyActivityBlockNumber:
      position.lastSupplyActivityBlockNumber === null ? undefined : Number(position.lastSupplyActivityBlockNumber),
    lastSupplyActivityLogIndex: position.lastSupplyActivityLogIndex ?? undefined,
    supplyAssetsPrincipal: position.supplyAssetsPrincipal,
    totalSuppliedAssets: position.totalSuppliedAssets,
    totalWithdrawnAssets: position.totalWithdrawnAssets,
    supplyWeightedAssetsSeconds: position.supplyWeightedAssetsSeconds,
    supplyActiveSeconds: Number(position.supplyActiveSeconds),
  };
};

export const fetchMonarchUserPositionMarketsForNetworks = async (
  userAddress: string,
  networks: SupportedNetworks[],
  signal?: AbortSignal,
): Promise<MonarchPositionMarket[]> => {
  if (networks.length === 0) {
    return [];
  }

  const requestedNetworks = new Set(networks);
  const supportedNetworks = new Set(ALL_SUPPORTED_NETWORKS);
  const positionMarkets = new Map<string, MonarchPositionMarket>();
  const seen = new Set<string>();
  let offset = 0;

  while (true) {
    const response = await monarchGraphqlFetcher<MonarchUserPositionsPageResponse>(
      envioUserPositionsPageQuery,
      {
        user: userAddress.toLowerCase(),
        chainIds: networks,
        limit: MONARCH_POSITION_MARKETS_PAGE_SIZE,
        offset,
      },
      { signal },
    );

    const positions = response.data?.Position;
    if (!Array.isArray(positions)) throw new Error('Monarch positions unavailable');

    for (const position of positions) {
      const chainId = position.chainId as SupportedNetworks;
      if (!supportedNetworks.has(chainId) || !requestedNetworks.has(chainId)) {
        continue;
      }

      const supplyHistory = getSupplyHistory(position);
      if (!supplyHistory && !isNonZero(position.supplyShares) && !isNonZero(position.borrowShares) && !isNonZero(position.collateral)) {
        continue;
      }

      const positionMarket = {
        marketUniqueKey: position.marketId,
        chainId,
        hasSupplyHistory: Boolean(supplyHistory),
        supplyHistory,
      };

      positionMarkets.set(`${positionMarket.marketUniqueKey.toLowerCase()}-${positionMarket.chainId}`, positionMarket);
    }

    if (positions.length < MONARCH_POSITION_MARKETS_PAGE_SIZE) {
      break;
    }

    checkMarketPage(seen, positions[0]);
    offset += positions.length;
  }

  return Array.from(positionMarkets.values());
};

export const fetchMonarchPortfolioPositionMarketsForNetworks = async (
  userAddresses: string[],
  networks: SupportedNetworks[],
  signal?: AbortSignal,
): Promise<MonarchAccountPositionMarket[]> => {
  if (userAddresses.length === 0 || networks.length === 0) return [];

  const users = Array.from(new Set(userAddresses.map((address) => address.toLowerCase())));
  const requestedUsers = new Set(users);
  const requestedNetworks = new Set(networks);
  const supportedNetworks = new Set(ALL_SUPPORTED_NETWORKS);
  const positionMarkets = new Map<string, MonarchAccountPositionMarket>();
  const seen = new Set<string>();
  let offset = 0;

  while (true) {
    const response = await monarchGraphqlFetcher<MonarchUserPositionsPageResponse>(
      envioPortfolioPositionsPageQuery,
      {
        users,
        chainIds: networks,
        limit: MONARCH_POSITION_MARKETS_PAGE_SIZE,
        offset,
      },
      { signal },
    );
    const positions = response.data?.Position;
    if (!Array.isArray(positions)) throw new Error('Monarch positions unavailable');

    for (const position of positions) {
      const account = position.user?.toLowerCase();
      const chainId = position.chainId as SupportedNetworks;
      if (!account || !requestedUsers.has(account) || !supportedNetworks.has(chainId) || !requestedNetworks.has(chainId)) continue;

      const supplyHistory = getSupplyHistory(position);
      if (!supplyHistory && !isNonZero(position.supplyShares) && !isNonZero(position.borrowShares) && !isNonZero(position.collateral)) {
        continue;
      }

      const positionMarket: MonarchAccountPositionMarket = {
        account,
        marketUniqueKey: position.marketId,
        chainId,
        hasSupplyHistory: Boolean(supplyHistory),
        supplyHistory,
      };
      positionMarkets.set(`${account}-${position.marketId.toLowerCase()}-${chainId}`, positionMarket);
    }

    if (positions.length < MONARCH_POSITION_MARKETS_PAGE_SIZE) break;
    checkMarketPage(seen, positions[0]);
    offset += positions.length;
  }

  return Array.from(positionMarkets.values());
};

export const fetchMonarchUserPositionStateForMarket = async (
  marketUniqueKey: string,
  userAddress: string,
  network: SupportedNetworks,
  signal?: AbortSignal,
): Promise<MonarchUserPositionState | null> => {
  const response = await monarchGraphqlFetcher<MonarchUserPositionsPageResponse>(
    envioUserPositionForMarketQuery,
    {
      user: userAddress.toLowerCase(),
      chainId: network,
      marketId: marketUniqueKey.toLowerCase(),
    },
    { signal },
  );

  if (!Array.isArray(response.data?.Position)) throw new Error('Monarch position unavailable');
  const [position] = response.data.Position;

  if (!position) {
    return null;
  }

  if (!isNonZero(position.supplyShares) && !isNonZero(position.borrowShares) && !isNonZero(position.collateral)) {
    return null;
  }

  return {
    supplyShares: position.supplyShares,
    borrowShares: position.borrowShares,
    collateral: position.collateral,
  };
};

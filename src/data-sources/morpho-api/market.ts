import { Market as BlueMarket, MarketParams as BlueMarketParams } from '@morpho-org/blue-sdk';
import { supportsMorphoApi, supportsMorphoApiChainId } from '@/config/dataSources';
import { marketDetailQuery, marketsQuery, MORPHO_MARKET_SELECTOR_LIMIT } from '@/graphql/morpho-api-queries';
import { isMarketRegistryEntryAllowed } from '@/utils/markets';
import type { SupportedNetworks } from '@/utils/networks';
import type { Market } from '@/utils/types';
import { morphoGraphqlFetcher } from './fetchers';
import { type Address, zeroAddress } from 'viem';

// API response type - matches the new Morpho API shape where oracleAddress is nested
type MorphoApiMarketState = Omit<
  Market['state'],
  'dailySupplyApy' | 'dailyBorrowApy' | 'weeklySupplyApy' | 'weeklyBorrowApy' | 'monthlySupplyApy' | 'monthlyBorrowApy'
> &
  Partial<
    Pick<
      Market['state'],
      'dailySupplyApy' | 'dailyBorrowApy' | 'weeklySupplyApy' | 'weeklyBorrowApy' | 'monthlySupplyApy' | 'monthlyBorrowApy'
    >
  >;

type MorphoApiMarket = Omit<Market, 'oracleAddress' | 'whitelisted' | 'state' | 'supplyingVaults'> & {
  oracle: { address: string } | null;
  state: MorphoApiMarketState | null;
  supplyingVaults?: { address: string }[];
};

type MarketGraphQLResponse = {
  data?: {
    marketByUniqueKey?: MorphoApiMarket | null;
  };
  errors?: { message: string }[];
};

type MarketsGraphQLResponse = {
  data?: {
    markets?: {
      items?: (MorphoApiMarket | null)[];
      pageInfo?: {
        countTotal: number;
      };
    };
  };
  errors?: { message: string }[];
};

type MorphoMarketsPage = {
  fetchedCount: number;
  items: Market[];
  totalCount: number;
};

const MORPHO_MARKETS_PAGE_SIZE = 500;
const MORPHO_MARKETS_TIMEOUT_MS = 20_000;

const computeApyAtTarget = (market: MorphoApiMarket, state: MorphoApiMarketState): number => {
  if (state.apyAtTarget != null) {
    return state.apyAtTarget;
  }

  if (state.rateAtTarget == null) {
    return 0;
  }

  try {
    const params = new BlueMarketParams({
      loanToken: market.loanAsset.address as Address,
      collateralToken: market.collateralAsset.address as Address,
      oracle: (market.oracle?.address ?? zeroAddress) as Address,
      irm: market.irmAddress as Address,
      lltv: BigInt(market.lltv),
    });
    const blueMarket = new BlueMarket({
      params,
      totalSupplyAssets: BigInt(state.supplyAssets),
      totalBorrowAssets: BigInt(state.borrowAssets),
      totalSupplyShares: BigInt(state.supplyShares),
      totalBorrowShares: BigInt(state.borrowShares),
      lastUpdate: BigInt(state.timestamp),
      fee: BigInt(Math.floor(state.fee * 1e18)),
      rateAtTarget: BigInt(state.rateAtTarget),
    });

    return blueMarket.apyAtTarget ?? 0;
  } catch (error) {
    console.warn(`Failed to derive target APY for Morpho market ${market.uniqueKey}.`, error);
    return 0;
  }
};

// Transform API response to internal Market type
const processMarketData = (market: MorphoApiMarket | null): Market | null => {
  if (!market) {
    return null;
  }

  const { oracle, state, supplyingVaults, ...rest } = market;
  if (!state) {
    return null;
  }

  return {
    ...rest,
    oracleAddress: (oracle?.address ?? zeroAddress) as Address,
    // Whitelist status is now overlaid by the dedicated whitelist-status hook.
    whitelisted: false,
    hasUSDPrice: true,
    supplyingVaults: supplyingVaults ?? [],
    state: {
      ...state,
      ratesAsOf: Number(state.timestamp),
      dailySupplyApy: state.dailySupplyApy ?? null,
      dailyBorrowApy: state.dailyBorrowApy ?? null,
      weeklySupplyApy: state.weeklySupplyApy ?? null,
      weeklyBorrowApy: state.weeklyBorrowApy ?? null,
      monthlySupplyApy: state.monthlySupplyApy ?? null,
      monthlyBorrowApy: state.monthlyBorrowApy ?? null,
      apyAtTarget: computeApyAtTarget(market, state),
    },
  };
};

const filterRegistryMarkets = (markets: Market[]): Market[] =>
  markets.filter((market) =>
    isMarketRegistryEntryAllowed({
      loanAssetAddress: market.loanAsset?.address,
      collateralAssetAddress: market.collateralAsset?.address,
      irmAddress: market.irmAddress,
    }),
  );

// Fetcher for market details from Morpho API
export const fetchMorphoMarket = async (uniqueKey: string, network: SupportedNetworks, signal?: AbortSignal): Promise<Market | null> => {
  if (!supportsMorphoApi(network)) {
    return null;
  }

  const response = await morphoGraphqlFetcher<MarketGraphQLResponse>(
    marketDetailQuery,
    {
      uniqueKey,
      chainId: network,
    },
    { signal },
  );
  if (response === null || response.data?.marketByUniqueKey === null) return null;
  if (!response.data?.marketByUniqueKey?.state) throw new Error('Market state unavailable in Morpho API response');
  const market = processMarketData(response.data.marketByUniqueKey);
  if (!market) return null;

  return filterRegistryMarkets([market])[0] ?? null;
};

const fetchMorphoMarketsPage = async (
  network: SupportedNetworks,
  skip: number,
  pageSize: number,
  signal?: AbortSignal,
): Promise<MorphoMarketsPage> => {
  const response = await morphoGraphqlFetcher<MarketsGraphQLResponse>(
    marketsQuery,
    {
      first: pageSize,
      skip,
      where: {
        chainId_in: [network],
      },
    },
    {
      timeoutMs: MORPHO_MARKETS_TIMEOUT_MS,
      signal,
    },
  );

  if (response === null && skip === 0) return { fetchedCount: 0, items: [], totalCount: 0 };
  const { items: rows, pageInfo } = response?.data?.markets ?? {};
  if (!Array.isArray(rows) || !pageInfo || !Number.isInteger(pageInfo.countTotal) || (!rows.length && skip < pageInfo.countTotal)) {
    throw new Error(`Incomplete Morpho market page for network ${network} at skip ${skip}.`);
  }

  const items: Market[] = [];
  for (const market of rows) {
    const processedMarket = processMarketData(market);
    if (processedMarket) {
      items.push(processedMarket);
    }
  }

  return {
    fetchedCount: rows.length,
    items,
    totalCount: pageInfo.countTotal,
  };
};

// Fetcher for multiple markets from Morpho API with pagination
export const fetchMorphoMarkets = async (network: SupportedNetworks, signal?: AbortSignal): Promise<Market[]> => {
  if (!supportsMorphoApi(network)) {
    return [];
  }

  const allMarkets: Market[] = [];
  // Do not enqueue the rest of the chain before the current page succeeds.
  let skip = 0;
  for (;;) {
    const page = await fetchMorphoMarketsPage(network, skip, MORPHO_MARKETS_PAGE_SIZE, signal);
    allMarkets.push(...page.items);
    skip += page.fetchedCount;
    if (skip >= page.totalCount) return filterRegistryMarkets(allMarkets);
  }
};

/** Batch only shells missing from Monarch; selectors keep chain and market paired. */
export const fetchMorphoMarketsByIds = async (
  marketKeys: { chainId: number; marketUniqueKey: string }[],
  signal?: AbortSignal,
): Promise<Market[]> => {
  const selectors = new Map<string, { chainId: number; marketId: string }>();
  for (const { chainId, marketUniqueKey } of marketKeys) {
    if (!supportsMorphoApiChainId(chainId)) continue;
    const marketId = marketUniqueKey.toLowerCase();
    selectors.set(`${chainId}:${marketId}`, { chainId, marketId });
  }
  const requested = Array.from(selectors.values());
  const markets: Market[] = [];
  for (let offset = 0; offset < requested.length; offset += MORPHO_MARKET_SELECTOR_LIMIT) {
    const batch = requested.slice(offset, offset + MORPHO_MARKET_SELECTOR_LIMIT);
    const response = await morphoGraphqlFetcher<MarketsGraphQLResponse>(
      marketsQuery,
      {
        first: batch.length,
        skip: 0,
        where: { selector_in: batch },
      },
      { timeoutMs: MORPHO_MARKETS_TIMEOUT_MS, signal },
    );
    if (response === null) continue;
    const items = response.data?.markets?.items;
    if (!Array.isArray(items)) throw new Error('Morpho market details unavailable');
    for (const item of items) {
      const market = processMarketData(item);
      if (market) markets.push(market);
    }
  }
  return filterRegistryMarkets(markets);
};

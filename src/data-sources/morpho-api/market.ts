import { MarketUtils } from '@morpho-org/blue-sdk';
import { supportsMorphoApi, supportsMorphoApiChainId } from '@/config/dataSources';
import { marketMetadataQuery, marketsQuery, MORPHO_MARKET_SELECTOR_LIMIT } from '@/graphql/morpho-api-queries';
import { isMarketRegistryEntryAllowed } from '@/utils/markets';
import type { SupportedNetworks } from '@/utils/networks';
import type { Market } from '@/utils/types';
import { z } from 'zod';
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
      apyAtTarget: state.apyAtTarget ?? (/^\d+$/.test(String(state.rateAtTarget)) ? MarketUtils.rateToApy(BigInt(state.rateAtTarget)) : 0),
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

const address = z.custom<Address>((value) => typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value));
const assetMetadata = z.object({
  id: z.string(),
  address,
  name: z.string(),
  symbol: z.string(),
  decimals: z.number().int().min(0).max(255),
  price: z.object({ usd: z.number() }).nullable(),
});
const metadataSchema = z.object({
  marketId: z.string(),
  morphoBlue: z.object({ chain: z.object({ id: z.number() }) }),
  warnings: z.array(z.object({ type: z.string(), level: z.string(), __typename: z.string() })),
  supplyingVaults: z.array(z.object({ address })),
  loanAsset: assetMetadata,
  collateralAsset: assetMetadata,
});

export async function fetchMorphoMarketMetadata(uniqueKey: string, chainId: SupportedNetworks, signal?: AbortSignal) {
  if (!supportsMorphoApi(chainId)) return null;
  const response = await morphoGraphqlFetcher<{ data: { marketById: unknown } }>(marketMetadataQuery, { uniqueKey, chainId }, { signal });
  if (response === null || response.data.marketById === null) return null;
  const metadata = metadataSchema.parse(response.data.marketById);
  if (metadata.morphoBlue.chain.id !== chainId || metadata.marketId.toLowerCase() !== uniqueKey.toLowerCase()) {
    throw new Error('Unexpected Morpho market metadata identity');
  }
  return metadata;
}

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

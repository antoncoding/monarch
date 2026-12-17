import { supportsMorphoApi } from '@/config/dataSources';
import { marketsRateFieldsQuery, MORPHO_MARKET_SELECTOR_LIMIT } from '@/graphql/morpho-api-queries';
import type { SupportedNetworks } from '@/utils/networks';
import type { Market } from '@/utils/types';
import { morphoGraphqlFetcher } from './fetchers';

type MorphoRateFields = Pick<
  Market['state'],
  | 'apyAtTarget'
  | 'rateAtTarget'
  | 'dailySupplyApy'
  | 'dailyBorrowApy'
  | 'weeklySupplyApy'
  | 'weeklyBorrowApy'
  | 'monthlySupplyApy'
  | 'monthlyBorrowApy'
>;

type MarketsRateFieldsGraphQLResponse = {
  data?: {
    markets?: {
      items?: ({
        uniqueKey?: string;
        state?: MorphoRateFields;
      } | null)[];
      pageInfo?: {
        countTotal: number;
      };
    };
  };
  errors?: { message: string }[];
};

const MORPHO_RATE_FIELDS_TIMEOUT_MS = 20_000;

const getMorphoRateFieldsKey = (network: SupportedNetworks, uniqueKey: string): string => `${network}:${uniqueKey.toLowerCase()}`;

const toMorphoRateFields = (state: Partial<MorphoRateFields> | undefined): MorphoRateFields => ({
  apyAtTarget: state?.apyAtTarget ?? 0,
  rateAtTarget: state?.rateAtTarget ?? '0',
  dailySupplyApy: state?.dailySupplyApy ?? null,
  dailyBorrowApy: state?.dailyBorrowApy ?? null,
  weeklySupplyApy: state?.weeklySupplyApy ?? null,
  weeklyBorrowApy: state?.weeklyBorrowApy ?? null,
  monthlySupplyApy: state?.monthlySupplyApy ?? null,
  monthlyBorrowApy: state?.monthlyBorrowApy ?? null,
});

export const getMorphoMarketRateFieldsKey = getMorphoRateFieldsKey;

export const fetchMorphoMarketRateEnrichments = async (
  network: SupportedNetworks,
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, MorphoRateFields>> => {
  const enrichments = new Map<string, MorphoRateFields>();
  if (!supportsMorphoApi(network)) {
    return enrichments;
  }

  let hasRows = false;
  const marketIds = [...new Set(ids.map((id) => id.toLowerCase()))];
  for (let start = 0; start < marketIds.length; start += MORPHO_MARKET_SELECTOR_LIMIT) {
    const selectors = marketIds.slice(start, start + MORPHO_MARKET_SELECTOR_LIMIT).map((marketId) => ({ chainId: network, marketId }));
    const response = await morphoGraphqlFetcher<MarketsRateFieldsGraphQLResponse>(
      marketsRateFieldsQuery,
      {
        first: selectors.length,
        skip: 0,
        where: { selector_in: selectors },
      },
      {
        timeoutMs: MORPHO_RATE_FIELDS_TIMEOUT_MS,
        signal,
      },
    );

    if (response === null) continue;
    const { items, pageInfo } = response.data?.markets ?? {};
    if (!Array.isArray(items) || !pageInfo || !Number.isInteger(pageInfo.countTotal) || items.length < pageInfo.countTotal) {
      throw new Error(`Incomplete Morpho rolling rates for network ${network}.`);
    }

    hasRows ||= items.length > 0;
    for (const item of items) {
      if (!item?.uniqueKey || !item.state) continue;
      enrichments.set(getMorphoRateFieldsKey(network, item.uniqueKey), toMorphoRateFields(item.state));
    }
  }
  if (hasRows && !enrichments.size) throw new Error('Invalid Morpho rate entries');

  return enrichments;
};

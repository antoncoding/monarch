import { supportsMorphoApiChainId } from '@/config/dataSources';
import { assetPricesQuery } from '@/graphql/morpho-api-queries';
import { morphoGraphqlFetcher } from './fetchers';

const MAX_ASSET_PRICE_ADDRESSES_PER_QUERY = 100;

// Type for token price input
export type TokenPriceInput = {
  address: string;
  chainId: number;
};

// Type for asset price response from Morpho API
type AssetPriceItem = {
  address: string;
  chain: {
    id: number;
  };
  price?: {
    usd?: number | null;
  } | null;
};

type AssetPricesResponse = {
  data: Record<string, { items: (AssetPriceItem | null)[] } | null>;
  errors?: { path?: unknown[] }[];
};

// Create a unique key for token prices
export const getTokenPriceKey = (address: string, chainId: number): string => {
  return `${address.toLowerCase()}-${chainId}`;
};

// Each alias has one chain and at most 100 addresses. A restored Markets
// tab used to send all of these filters as simultaneous POST requests.
const MAX_PRICE_FILTERS_PER_REQUEST = 16;

export async function fetchTokenPrices(tokens: TokenPriceInput[], signal?: AbortSignal): Promise<Map<string, number>> {
  const byChain = new Map<number, Set<string>>();
  for (const { address, chainId } of tokens) {
    if (!supportsMorphoApiChainId(chainId)) continue;
    const addresses = byChain.get(chainId) ?? new Set<string>();
    addresses.add(address.toLowerCase());
    byChain.set(chainId, addresses);
  }

  const filters: { chainId_in: number[]; address_in: string[] }[] = [];
  for (const [chainId, set] of byChain) {
    const addresses = Array.from(set);
    for (let i = 0; i < addresses.length; i += MAX_ASSET_PRICE_ADDRESSES_PER_QUERY) {
      filters.push({ chainId_in: [chainId], address_in: addresses.slice(i, i + MAX_ASSET_PRICE_ADDRESSES_PER_QUERY) });
    }
  }
  const prices = new Map<string, number>();
  for (let start = 0; start < filters.length; start += MAX_PRICE_FILTERS_PER_REQUEST) {
    const batch = filters.slice(start, start + MAX_PRICE_FILTERS_PER_REQUEST);
    const aliases = batch.map((_, i) => `p${i}`);
    const variables = Object.fromEntries(aliases.map((alias, i) => [alias, batch[i]]));
    const response = await morphoGraphqlFetcher<AssetPricesResponse>(assetPricesQuery(aliases), variables, { signal });
    if (response === null) continue;
    for (const [i, alias] of aliases.entries()) {
      // The shared fetcher only preserves partial data for NOT_FOUND.
      if (response.data[alias] === null && response.errors?.some((error) => error.path?.[0] === alias)) continue;
      const items = response.data[alias]?.items;
      if (!Array.isArray(items)) throw new Error('Morpho price data unavailable');
      const chainId = batch[i].chainId_in[0];
      for (const item of items) {
        const usd = item?.price?.usd;
        if (item?.chain?.id !== chainId || typeof item.address !== 'string' || !usd || usd <= 0 || !Number.isFinite(usd)) continue;
        const address = item.address.toLowerCase();
        if (byChain.get(chainId)?.has(address)) prices.set(getTokenPriceKey(address, chainId), usd);
      }
    }
  }
  return prices;
}

import { z } from 'zod';
import { supportsMorphoApiChainId } from '@/config/dataSources';
import { morphoGraphqlFetcher, morphoReadApiFetcher } from './fetchers';

export type TokenPriceInput = { address: string; chainId: number };
export const getTokenPriceKey = (address: string, chainId: number): string => `${address.toLowerCase()}-${chainId}`;

const priceCatalog = z.object({ data: z.array(z.unknown()).nonempty() });
const quote = z.object({
  chain_id: z.number().int(),
  address: z.string().regex(/^0x[0-9a-f]{40}$/i),
  price: z.object({ usd: z.number().finite().positive(), timestamp: z.number().int() }),
});
const MAX_PRICE_AGE_SECONDS = 24 * 60 * 60;

// The same bulk feed as Monarch's listed-token job includes timestamped USD
// prices. Do not use a daily token-list cache for prices or infer trust from it.
export async function fetchPriceCatalog(): Promise<Map<string, number>> {
  const { data } = priceCatalog.parse(await morphoReadApiFetcher('/markets/blue/tokens'));
  const prices = new Map<string, number>();
  const cutoff = Date.now() / 1000 - MAX_PRICE_AGE_SECONDS;
  for (const row of data) {
    const parsed = quote.safeParse(row);
    if (!parsed.success) continue;
    const { address, chain_id, price } = parsed.data;
    if (supportsMorphoApiChainId(chain_id) && price.timestamp >= cutoff) prices.set(getTokenPriceKey(address, chain_id), price.usd);
  }
  if (!prices.size) throw new Error('Morpho price catalog unavailable');
  return prices;
}

type PriceRow = { address: string; chain: { id: number }; price?: { usd?: number | null } | null };
type PriceResponse = { data: Record<string, { items: (PriceRow | null)[] }> };
const PAGE_SIZE = 100;

// The public /v0 price endpoint is per token. Until Monarch serves bulk
// quotes, keep unlisted assets in one request with a filter per chain.
export async function fetchMissingPrices(tokens: TokenPriceInput[]): Promise<Map<string, number>> {
  const byChain = new Map<number, Set<string>>();
  for (const { address, chainId } of tokens) {
    if (!supportsMorphoApiChainId(chainId)) continue;
    const addresses = byChain.get(chainId) ?? new Set<string>();
    addresses.add(address.toLowerCase());
    byChain.set(chainId, addresses);
  }

  const prices = new Map<string, number>();
  const chains = Array.from(byChain, ([chainId, addresses]) => ({ chainId, addresses: Array.from(addresses) }));
  for (let offset = 0; offset < Math.max(0, ...chains.map(({ addresses }) => addresses.length)); offset += PAGE_SIZE) {
    const filters: Record<string, unknown> = {};
    const fields: string[] = [];
    for (const { chainId, addresses } of chains) {
      if (addresses.length <= offset) continue;
      const name = `chain${chainId}`;
      filters[name] = { chainId_in: [chainId], address_in: addresses.slice(offset, offset + PAGE_SIZE) };
      fields.push(`${name}: assets(first: ${PAGE_SIZE}, where: $${name}) { items { address chain { id } price(maxLag: 24) { usd } } }`);
    }
    const params = Object.keys(filters).map((name) => `$${name}: AssetsFilters`);
    const response = await morphoGraphqlFetcher<PriceResponse>(
      `query MissingPrices(${params.join(', ')}) { ${fields.join(' ')} }`,
      filters,
    );
    if (response === null) continue;
    for (const name of Object.keys(filters)) {
      const items = response.data[name]?.items;
      if (!Array.isArray(items)) throw new Error('Morpho asset prices unavailable');
      for (const row of items) {
        const usd = row?.price?.usd;
        if (!row?.chain || typeof row.address !== 'string' || !Number.isFinite(usd) || !usd || usd <= 0) continue;
        const address = row.address.toLowerCase();
        if (byChain.get(row.chain.id)?.has(address)) prices.set(getTokenPriceKey(address, row.chain.id), usd);
      }
    }
  }
  return prices;
}

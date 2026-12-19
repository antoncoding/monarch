import { z } from 'zod';
import { MORPHO_API_SUPPORTED_NETWORKS, supportsMorphoApiChainId } from '@/config/dataSources';
import type { SupportedNetworks } from '@/utils/networks';
import { fetchMorphoList } from './fetchers';

export type MorphoWhitelistStatus = {
  chainId: number;
  uniqueKey: string;
  listed: boolean;
};

export type MorphoWhitelistStatusRefresh = {
  network: SupportedNetworks;
  statuses: MorphoWhitelistStatus[];
};

const listing = z.object({ chain_id: z.number().int(), market_id: z.string().regex(/^0x[0-9a-f]{64}$/i) });

export async function fetchMarketListing(chainId: SupportedNetworks, marketId: string, signal?: AbortSignal) {
  if (!supportsMorphoApiChainId(chainId)) throw new Error('Unsupported listing network');
  const id = marketId.toLowerCase();
  const rows = await fetchMorphoList('/v0/blue/markets', { listed: 'true', chain_id: String(chainId), market_id: id }, signal);
  if (!rows.length) return false;
  for (const item of rows) {
    const row = listing.safeParse(item).data;
    if (row?.chain_id === chainId && row.market_id.toLowerCase() === id) return true;
  }
  throw new Error('Unexpected Morpho market listing');
}

// Only a complete directory can establish that a market is absent. If a
// supported chain has malformed rows, preserve its previous flags instead.
export async function fetchListedMarkets(): Promise<MorphoWhitelistStatusRefresh[]> {
  const items = await fetchMorphoList('/v0/blue/markets', { listed: 'true', limit: '1000' });
  const byChain = new Map<SupportedNetworks, MorphoWhitelistStatus[]>();
  for (const network of MORPHO_API_SUPPORTED_NETWORKS) byChain.set(network, []);
  for (const item of items) {
    const row = listing.safeParse(item);
    if (!row.success) {
      const chain = z.object({ chain_id: z.number().int() }).safeParse(item);
      if (!chain.success) throw new Error('Incomplete Morpho listing directory');
      byChain.delete(chain.data.chain_id);
      continue;
    }
    const { chain_id, market_id } = row.data;
    if (supportsMorphoApiChainId(chain_id)) {
      byChain.get(chain_id)?.push({ chainId: chain_id, uniqueKey: market_id.toLowerCase(), listed: true });
    }
  }
  if (!byChain.size) throw new Error('Morpho listing directory unavailable');
  return Array.from(byChain, ([network, statuses]) => ({ network, statuses }));
}

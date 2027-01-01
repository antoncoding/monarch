import { z } from 'zod';
import { supportsMorphoApiChainId } from '@/config/dataSources';
import { getMarketIdentityKey } from '@/utils/market-identity';
import type { Market, MarketPosition } from '@/utils/types';
import { fetchMorphoList } from './fetchers';

const uint = z.string().regex(/^\d{1,78}$/);
const identity = z
  .object({
    market_id: z.string().regex(/^0x[0-9a-f]{64}$/i),
    chain_id: z.number().int(),
  })
  .passthrough();
const positionSchema = identity.extend({
  supply_shares: uint,
  borrow_shares: uint,
  collateral_assets: uint,
});

// A zero balance is still a discovery candidate. Supply events determine
// whether an exited position belongs in earnings and history.
async function fetchBluePositions(user: string, networks: number[], marketId?: string, signal?: AbortSignal) {
  const chains = new Set(networks.filter(supportsMorphoApiChainId));
  if (!chains.size) return [];
  const items = await fetchMorphoList(
    `/v0/blue/users/${user.toLowerCase()}/positions`,
    {
      chain_ids: Array.from(chains).join(','),
      ...(marketId ? { market_ids: marketId.toLowerCase() } : {}),
      active_only: 'false',
      limit: '100',
    },
    signal,
  );
  // Discovery needs only the identity. Live share and debt balances come
  // from RPC, so a missing REST amount must not hide a known market.
  const positions = new Map<string, z.infer<typeof identity>>();
  for (const item of items) {
    const parsed = identity.safeParse(item);
    if (!parsed.success || !chains.has(parsed.data.chain_id)) continue;
    const row = parsed.data;
    if (marketId && row.market_id.toLowerCase() !== marketId.toLowerCase()) continue;
    positions.set(getMarketIdentityKey(row.chain_id, row.market_id), row);
  }
  if (items.length && !positions.size) throw new Error('Morpho positions unavailable');
  return Array.from(positions.values());
}

// Keep the validated amounts from the same paginated read as discovery. A
// malformed or missing amount is unavailable, never a confirmed exit.
export async function fetchMorphoPortfolioPositions(user: string, networks: number[], signal?: AbortSignal) {
  const rows = await fetchBluePositions(user, networks, undefined, signal);
  const balances = new Map<string, Pick<MarketPosition['state'], 'supplyShares' | 'borrowShares' | 'collateral'>>();
  const markets = rows.map((row) => {
    const parsed = positionSchema.safeParse(row);
    if (parsed.success) {
      const { supply_shares, borrow_shares, collateral_assets } = parsed.data;
      balances.set(getMarketIdentityKey(row.chain_id, row.market_id), {
        supplyShares: supply_shares,
        borrowShares: borrow_shares,
        collateral: collateral_assets,
      });
    }
    return { marketUniqueKey: row.market_id.toLowerCase(), chainId: row.chain_id };
  });
  return { markets, balances, fetchedAt: Date.now() };
}

export async function fetchMorphoUserPositionMarketsForNetworks(user: string, networks: number[], signal?: AbortSignal) {
  return (await fetchMorphoPortfolioPositions(user, networks, signal)).markets;
}

export async function fetchMorphoUserPositionState(
  user: string,
  market: Market,
  signal?: AbortSignal,
): Promise<Pick<MarketPosition['state'], 'supplyShares' | 'borrowShares' | 'collateral'> | null> {
  const [position] = await fetchBluePositions(user, [market.morphoBlue.chain.id], market.uniqueKey, signal);
  if (!position) return null;
  const parsed = positionSchema.safeParse(position);
  if (!parsed.success) throw new Error('Morpho position balance unavailable');
  const row = parsed.data;
  if (row.supply_shares === '0' && row.borrow_shares === '0' && row.collateral_assets === '0') return null;
  return { supplyShares: row.supply_shares, borrowShares: row.borrow_shares, collateral: row.collateral_assets };
}

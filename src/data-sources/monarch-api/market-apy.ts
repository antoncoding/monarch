import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { morphoReadApiFetcher } from '@/data-sources/morpho-api/fetchers';
import { getMarketIdentityKey } from '@/utils/market-identity';
import type { MarketRateEnrichment } from '@/utils/market-rate-enrichment';
import { canRefreshPages } from '@/utils/paginatedQueryOptions';
import { fetchMonarchData } from './fetchers';

export const marketApySnapshotKey = ['market-apy-snapshot'] as const;
const rate = z.number().finite().nonnegative().nullable();
const windows = z.object({ '6h': rate, '24h': rate, '7d': rate, '30d': rate });
const marketId = z.string().regex(/^0x[0-9a-f]{64}$/i);
const row = z.object({
  marketId,
  chainId: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
  supplyApy: windows,
  borrowApy: windows,
});
type AverageRow = z.infer<typeof row>;
type Snapshot = Map<string, AverageRow>;

function toEnrichment({ supplyApy, borrowApy }: Pick<AverageRow, 'supplyApy' | 'borrowApy'>): MarketRateEnrichment {
  return {
    dailySupplyApy: supplyApy['24h'],
    dailyBorrowApy: borrowApy['24h'],
    weeklySupplyApy: supplyApy['7d'],
    weeklyBorrowApy: borrowApy['7d'],
    monthlySupplyApy: supplyApy['30d'],
    monthlyBorrowApy: borrowApy['30d'],
  };
}

async function fetchSnapshot(signal: AbortSignal): Promise<Snapshot> {
  const payload = await fetchMonarchData('/v1/markets/apy-averages', { signal, timeoutMs: 5000 });
  const { markets } = z.object({ markets: z.array(z.unknown()) }).parse(payload);
  const snapshot: Snapshot = new Map();
  for (const item of markets) {
    const parsed = row.safeParse(item);
    if (!parsed.success) continue;
    const market = parsed.data;
    snapshot.set(getMarketIdentityKey(market.chainId, market.marketId), market);
  }
  if (!snapshot.size) throw new Error('No valid market averages');
  return snapshot;
}

// All chains and detail views share one request. Losing a single observer
// must not cancel another chain's load, or start a new request per chain.
export async function getMarketApySnapshot(client: QueryClient) {
  const key = marketApySnapshotKey;
  const current = client.getQueryState<Snapshot>(key);
  if (current && !canRefreshPages({ state: current })) return undefined;
  return client
    .fetchQuery({
      queryKey: key,
      queryFn: ({ signal }) => fetchSnapshot(signal),
      staleTime: 15 * 60_000,
      gcTime: 30 * 60_000,
      retry: false,
    })
    .catch(() => undefined);
}

export function fromMarketApySnapshot(snapshot: Snapshot | undefined, key: string) {
  const entry = snapshot?.get(key);
  if (!entry || Date.now() - entry.updatedAt >= 2 * 3_600_000 || entry.updatedAt > Date.now() + 60_000) return;
  return toEnrichment(entry);
}

// The public REST resource is per market. Never map it over a table.
export async function fetchSingleMarketApy(chainId: number, id: string, signal?: AbortSignal) {
  const selector = marketId.parse(id).toLowerCase();
  const payload = await morphoReadApiFetcher(`/v0/blue/markets/${chainId}:${selector}/apy-averages`, undefined, signal);
  const { data } = z
    .object({
      data: z.object({
        chain_id: z.literal(chainId),
        market_id: marketId,
        supply_apy_averages: windows,
        borrow_apy_averages: windows,
      }),
    })
    .parse(payload);
  if (data.market_id.toLowerCase() !== selector) throw new Error('Unexpected Morpho market');
  return toEnrichment({ supplyApy: data.supply_apy_averages, borrowApy: data.borrow_apy_averages });
}

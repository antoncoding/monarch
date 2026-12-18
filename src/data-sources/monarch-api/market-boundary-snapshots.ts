import { AdaptiveCurveIrmLib, MarketUtils } from '@morpho-org/blue-sdk';
import { z } from 'zod';
import { envioMarketBoundarySnapshotQuery } from '@/graphql/envio-queries';
import type { SupportedNetworks } from '@/utils/networks';
import { monarchGraphqlFetcher } from './fetchers';

export type MonarchMarketBoundarySnapshot = {
  timestamp: number;
  blockNumber: number;
  totalSupplyAssets: string;
  totalSupplyShares: string;
  totalBorrowAssets: string;
  totalBorrowShares: string;
};

type MonarchMarketBoundarySnapshotRow = {
  timestamp: string | number;
  blockNumber: string | number;
  totalSupplyAssets: string;
  totalSupplyShares: string;
  totalBorrowAssets: string;
  totalBorrowShares: string;
};

type MonarchMarketBoundarySnapshotResponse = {
  data?: {
    hourly?: MonarchMarketBoundarySnapshotRow[];
    daily?: MonarchMarketBoundarySnapshotRow[];
  };
};

const normalizeSnapshot = (row: MonarchMarketBoundarySnapshotRow | undefined): MonarchMarketBoundarySnapshot | null => {
  if (!row) return null;

  const timestamp = Number(row.timestamp);
  const blockNumber = Number(row.blockNumber);
  if (!Number.isFinite(timestamp) || !Number.isFinite(blockNumber)) {
    return null;
  }

  return {
    timestamp,
    blockNumber,
    totalSupplyAssets: row.totalSupplyAssets,
    totalSupplyShares: row.totalSupplyShares,
    totalBorrowAssets: row.totalBorrowAssets,
    totalBorrowShares: row.totalBorrowShares,
  };
};

export const fetchMonarchMarketBoundarySnapshot = async (
  marketId: string,
  chainId: SupportedNetworks,
  timestamp: number,
): Promise<MonarchMarketBoundarySnapshot | null> => {
  const response = await monarchGraphqlFetcher<MonarchMarketBoundarySnapshotResponse>(envioMarketBoundarySnapshotQuery, {
    chainId,
    marketId: marketId.toLowerCase(),
    timestamp: String(timestamp),
  });

  return normalizeSnapshot(response.data?.hourly?.[0]) ?? normalizeSnapshot(response.data?.daily?.[0]);
};

export const fetchMonarchMarketBoundarySnapshots = async (
  marketIds: string[],
  chainId: SupportedNetworks,
  timestamp: number,
): Promise<Map<string, MonarchMarketBoundarySnapshot>> => {
  const uniqueMarketIds = Array.from(new Set(marketIds.map((marketId) => marketId.toLowerCase())));
  const entries = await Promise.all(
    uniqueMarketIds.map(async (marketId) => {
      const snapshot = await fetchMonarchMarketBoundarySnapshot(marketId, chainId, timestamp);
      return snapshot ? ([marketId, snapshot] as const) : null;
    }),
  );

  return new Map(entries.filter((entry): entry is readonly [string, MonarchMarketBoundarySnapshot] => entry !== null));
};

const uint = z.string().regex(/^\d+$/).transform(BigInt);
const dailyMarket = z.object({
  market_id: z.string(),
  bucketStart: uint,
  lastUpdate: uint,
  totalSupplyAssets: uint,
  totalSupplyShares: uint,
  totalBorrowAssets: uint,
  fee: uint,
  rateAtTarget: uint,
});
const states = z.array(z.object({ market_id: z.string() }).passthrough());
const dailyMarkets = z.object({ opening: states, closing: states });

function accrueSupply(market: z.infer<typeof dailyMarket>, timestamp: number) {
  const elapsed = BigInt(timestamp) - market.lastUpdate;
  const { avgBorrowRate } = AdaptiveCurveIrmLib.getBorrowRate(MarketUtils.getUtilization(market), market.rateAtTarget, elapsed);
  const { interest, feeShares } = MarketUtils.getAccruedInterest(avgBorrowRate, market, elapsed);
  return { totalSupplyAssets: market.totalSupplyAssets + interest, totalSupplyShares: market.totalSupplyShares + feeShares };
}

export type DailySupplyRate = {
  opening?: ReturnType<typeof accrueSupply>;
  closing: ReturnType<typeof accrueSupply>;
  updated: boolean;
};

export function parseDailySupplyRates(data: unknown, ids: string[], start: number) {
  const { opening, closing } = dailyMarkets.parse(data);
  const requested = new Set(ids);
  const result = new Map<string, DailySupplyRate | Error>();
  const byMarket = (rows: typeof opening, isClosing: boolean) => {
    const byId = new Map<string, z.infer<typeof dailyMarket>>();
    for (const raw of rows) {
      if (!requested.has(raw.market_id)) throw new Error('Unexpected market in daily supply history');
      const row = dailyMarket.safeParse(raw).data;
      if (
        !row ||
        byId.has(row.market_id) ||
        row.bucketStart % 86_400n !== 0n ||
        (isClosing ? row.bucketStart !== BigInt(start) : row.bucketStart >= start) ||
        row.lastUpdate >= row.bucketStart + 86_400n ||
        row.totalBorrowAssets > row.totalSupplyAssets ||
        row.fee > 10n ** 18n
      ) {
        // A malformed closing row must never look like a quiet day.
        result.set(raw.market_id, new Error('Invalid daily market state'));
        continue;
      }
      byId.set(row.market_id, row);
    }
    return byId;
  };
  const before = byMarket(opening, false);
  const after = byMarket(closing, true);
  for (const id of ids) {
    const first = before.get(id);
    // With no market events, accrue independently from the same on-chain
    // state to each midnight. Chaining simulations would compound twice.
    const last = after.get(id) ?? first;
    if (!last || result.has(id)) continue;
    result.set(id, { opening: first && accrueSupply(first, start), closing: accrueSupply(last, start + 86_400), updated: after.has(id) });
  }
  return result;
}

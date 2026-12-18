import { buildEnvioPositionDailyFlowsPageQuery } from '@/graphql/envio-queries';
import { monarchGraphqlFetcher } from './fetchers';
import { parseDailySupplyRates, type DailySupplyRate } from './market-boundary-snapshots';

export type PositionDailyFlow = {
  chainId: number;
  bucketStart: number;
  firstActivityTimestamp: number;
  openingSupplyShares: string;
  closingSupplyShares: string;
  suppliedAssets: string;
  withdrawnAssets: string;
  id: string;
  marketId: string;
  lastActivityTimestamp: number;
  netSupplyAssets: string;
};

type PositionDailyFlowRow = Omit<PositionDailyFlow, 'lastActivityTimestamp' | 'firstActivityTimestamp' | 'bucketStart'> & {
  firstActivityTimestamp: string;
  bucketStart: string;
  lastActivityTimestamp: string;
};

type PositionDailyFlowsResponse = {
  data?: {
    PositionDailyFlow?: PositionDailyFlowRow[];
  };
};

const SECONDS_PER_DAY = 86_400;
const PAGE_SIZE = 1_000;
const MAX_PAGES = 50;

const getDayStart = (timestamp: number): number => Math.floor(timestamp / SECONDS_PER_DAY) * SECONDS_PER_DAY;

export async function fetchSupplyDays({
  rateIds = [],
  userAddress,
  chainIds,
  signal,
  marketIds,
  startTimestamp,
  endTimestamp,
  includeCurrentBucket = false,
}: {
  rateIds?: string[];
  userAddress: string;
  chainIds: number[];
  signal?: AbortSignal;
  marketIds: string[];
  startTimestamp: number;
  endTimestamp: number;
  includeCurrentBucket?: boolean;
}) {
  const startBucket = getDayStart(startTimestamp);
  const currentBucket = getDayStart(Math.floor(Date.now() / 1000));
  const shouldIncludeCurrentBucket = includeCurrentBucket && endTimestamp >= currentBucket;
  // All-time history excludes the mutable current bucket so pagination stays
  // stable. Bounded charts include it to avoid a stale penultimate point; the
  // live on-chain position remains the final source of truth.
  const lastBucket = shouldIncludeCurrentBucket ? currentBucket + SECONDS_PER_DAY : currentBucket;
  const requestedEndBucket = getDayStart(endTimestamp) + (shouldIncludeCurrentBucket ? SECONDS_PER_DAY : 0);
  const endBucket = Math.min(requestedEndBucket, lastBucket);
  const flows: PositionDailyFlow[] = [];
  const rates = new Map<string, DailySupplyRate | Error>();
  if ((!marketIds.length && !rateIds.length) || endBucket <= startBucket) return { flows, rates };
  const markets = new Set(marketIds.map((id) => id.toLowerCase()));
  const seen = new Set<string>();
  let cursor: { bucketStart: string; id: string } | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    // Fetch both day-end prices in the same round trip as the wallet flows.
    // Each selection advances independently, even on a flow-only continuation.
    const ids = rateIds.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const response = await monarchGraphqlFetcher<PositionDailyFlowsResponse>(
      buildEnvioPositionDailyFlowsPageQuery(Boolean(cursor), ids.length > 0),
      {
        ...(ids.length ? { ids } : {}),
        user: userAddress.toLowerCase(),
        chainIds,
        marketIds: page && !cursor ? [] : [...markets],
        startBucket: String(startBucket),
        endBucket: String(endBucket),
        limit: PAGE_SIZE,
        ...(cursor ? { cursorBucket: cursor.bucketStart, cursorId: cursor.id } : {}),
      },
      { signal, timeoutMs: 15_000 },
    );
    if (ids.length) {
      for (const [id, rate] of parseDailySupplyRates(response.data, ids, startBucket)) rates.set(id, rate);
    }
    const rows = response.data?.PositionDailyFlow;
    if (!Array.isArray(rows)) throw new Error('Position daily flows unavailable');

    for (const row of rows) {
      const bucketStart = Number(row.bucketStart);
      const firstActivityTimestamp = Number(row.firstActivityTimestamp);
      const lastActivityTimestamp = Number(row.lastActivityTimestamp);
      const marketId = row.marketId.toLowerCase();
      const key = `${row.chainId}:${marketId}:${bucketStart}`;
      if (
        !row.id ||
        seen.has(key) ||
        !chainIds.includes(row.chainId) ||
        !markets.has(marketId) ||
        !Number.isSafeInteger(bucketStart) ||
        bucketStart % SECONDS_PER_DAY !== 0 ||
        bucketStart < startBucket ||
        bucketStart >= endBucket ||
        !Number.isSafeInteger(firstActivityTimestamp) ||
        !Number.isSafeInteger(lastActivityTimestamp) ||
        firstActivityTimestamp < bucketStart ||
        lastActivityTimestamp < firstActivityTimestamp ||
        lastActivityTimestamp >= bucketStart + SECONDS_PER_DAY ||
        ![row.suppliedAssets, row.withdrawnAssets, row.openingSupplyShares, row.closingSupplyShares].every(
          (value) => typeof value === 'string' && /^\d+$/.test(value),
        ) ||
        (BigInt(row.suppliedAssets) - BigInt(row.withdrawnAssets)).toString() !== row.netSupplyAssets
      )
        throw new Error('Invalid position daily flow');
      seen.add(key);
      flows.push({ ...row, marketId, bucketStart, firstActivityTimestamp, lastActivityTimestamp });
    }

    const lastRow = rows.at(-1);
    if (!lastRow || rows.length < PAGE_SIZE) {
      if ((page + 1) * PAGE_SIZE >= rateIds.length) return { flows, rates };
      cursor = undefined;
      continue;
    }
    const nextCursor = { bucketStart: lastRow.bucketStart, id: lastRow.id };
    if (cursor?.bucketStart === nextCursor.bucketStart && cursor.id === nextCursor.id) {
      throw new Error('Position daily flow pagination did not advance');
    }
    cursor = nextCursor;
  }

  throw new Error(`Position daily flow history exceeded the safe pagination limit (${MAX_PAGES * PAGE_SIZE} rows)`);
}

export const fetchPositionDailyFlows = async (options: Omit<Parameters<typeof fetchSupplyDays>[0], 'rateIds'>) =>
  (await fetchSupplyDays(options)).flows;

export const fetchCompletedPositionDailyFlows = (options: Omit<Parameters<typeof fetchPositionDailyFlows>[0], 'includeCurrentBucket'>) =>
  fetchPositionDailyFlows(options);

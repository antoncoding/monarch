import type { PositionDailyFlow } from '@/data-sources/monarch-api/position-daily-flows';
import { type UserTransaction, UserTxTypes } from './types';

export type SupplyChange = Pick<UserTransaction, 'timestamp' | 'type'> & { data: { assets: string } };
type Range = { startTimestamp: number; endTimestamp: number };
export const supplyMarketKey = (chain: number, market: string) => `${chain}:${market.toLowerCase()}`;

// A bucket may overlap a cutoff even when none of its activity does.
// Only the latter determines whether the gross amounts can be reused.
export function planSupplyHistory(flows: PositionDailyFlow[], ranges: Record<number, Range>) {
  const byMarket = new Map<string, PositionDailyFlow[]>();
  const timed: PositionDailyFlow[] = [];
  let needsSplit = false;
  for (const flow of flows) {
    const range = ranges[flow.chainId];
    if (!range || flow.lastActivityTimestamp <= range.startTimestamp || flow.firstActivityTimestamp >= range.endTimestamp) continue;
    const key = supplyMarketKey(flow.chainId, flow.marketId);
    const market = byMarket.get(key) ?? [];
    market.push(flow);
    byMarket.set(key, market);
    if (flow.firstActivityTimestamp !== flow.lastActivityTimestamp) {
      timed.push(flow);
      if (flow.firstActivityTimestamp <= range.startTimestamp || flow.lastActivityTimestamp >= range.endTimestamp) needsSplit = true;
    }
  }
  return { byMarket, timed, needsSplit };
}

// Only earnings calculations consume these changes. A daily total is never
// a transaction, a receipt, or an input to historical share reconstruction.
export function supplyChangesForEarnings(days: PositionDailyFlow[], events: UserTransaction[], amountsOnly = false): SupplyChange[] | null {
  const changes: SupplyChange[] = [];
  const byDay = new Map<number, UserTransaction[]>();
  for (const event of events) {
    const bucket = Math.floor(event.timestamp / 86_400) * 86_400;
    const entries = byDay.get(bucket) ?? [];
    entries.push(event);
    byDay.set(bucket, entries);
  }
  for (const day of days) {
    const timestamp = day.lastActivityTimestamp;
    if (!amountsOnly && day.firstActivityTimestamp !== timestamp) {
      const entries = byDay.get(day.bucketStart) ?? [];
      let supplied = 0n;
      let withdrawn = 0n;
      let first = Number.POSITIVE_INFINITY;
      let last = 0;
      for (const tx of entries) {
        if (!/^\d+$/.test(tx.data.assets) || !Number.isSafeInteger(tx.timestamp)) return null;
        if (tx.type === UserTxTypes.MarketSupply) supplied += BigInt(tx.data.assets);
        if (tx.type === UserTxTypes.MarketWithdraw) withdrawn += BigInt(tx.data.assets);
        first = Math.min(first, tx.timestamp);
        last = Math.max(last, tx.timestamp);
      }
      if (
        first !== day.firstActivityTimestamp ||
        last !== timestamp ||
        supplied.toString() !== day.suppliedAssets ||
        withdrawn.toString() !== day.withdrawnAssets
      )
        return null;
      changes.push(...entries);
      continue;
    }
    if (day.suppliedAssets !== '0') changes.push({ timestamp, type: UserTxTypes.MarketSupply, data: { assets: day.suppliedAssets } });
    if (day.withdrawnAssets !== '0') changes.push({ timestamp, type: UserTxTypes.MarketWithdraw, data: { assets: day.withdrawnAssets } });
  }
  return changes;
}

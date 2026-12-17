import { addresses, SharesMath } from '@morpho-org/blue-sdk';
import type { PositionDailyFlow } from '@/data-sources/monarch-api/position-daily-flows';
import { fetchMonarchMarketBoundarySnapshots, type DailySupplyRate } from '@/data-sources/monarch-api/market-boundary-snapshots';
import type { PositionSnapshot } from '@/utils/positions';
import { UserTxTypes, type MarketPosition, type UserTransaction } from '@/utils/types';
import type { SupportedNetworks } from './networks';

type BuildIndexedPositionSnapshotsParams = {
  positions: MarketPosition[];
  transactions: UserTransaction[];
  chainId: SupportedNetworks;
  boundaryTimestamp: number;
  endTimestamp?: number;
};

type ReconstructedShares = {
  supplyShares: bigint;
  borrowShares: bigint;
  collateral: bigint;
};

const ZERO_POSITION_SNAPSHOT: PositionSnapshot = {
  supplyShares: '0',
  supplyAssets: '0',
  borrowShares: '0',
  borrowAssets: '0',
  collateral: '0',
};

const getTransactionMarketKey = (transaction: UserTransaction): string | null => transaction.data?.market?.uniqueKey?.toLowerCase() ?? null;

export const buildAllTimePositionBoundary = (positions: MarketPosition[], transactions: UserTransaction[] = []) => {
  const blockData: Record<number, { block: number; timestamp: number }> = {};
  const snapshotsByChain: Record<number, Map<string, PositionSnapshot>> = {};
  const firstSupplyByMarket = new Map<string, number>();

  for (const transaction of transactions) {
    const marketKey = getTransactionMarketKey(transaction);
    const timestamp = Number(transaction.timestamp);
    if (transaction.type !== UserTxTypes.MarketSupply || !marketKey || !Number.isFinite(timestamp)) continue;

    const transactionMarketKey = `${transaction.chainId ?? 'unknown'}:${marketKey}`;
    const currentTimestamp = firstSupplyByMarket.get(transactionMarketKey);
    if (currentTimestamp === undefined || timestamp < currentTimestamp) {
      firstSupplyByMarket.set(transactionMarketKey, timestamp);
    }
  }

  for (const position of positions) {
    const marketKey = position.market.uniqueKey.toLowerCase();
    const chainId = position.market.morphoBlue.chain.id;
    const firstSupplyTimestamp =
      position.supplyHistory?.firstSupplyTimestamp ??
      firstSupplyByMarket.get(`${chainId}:${marketKey}`) ??
      firstSupplyByMarket.get(`unknown:${marketKey}`);
    if (firstSupplyTimestamp === undefined) continue;

    const startTimestamp = Math.max(0, firstSupplyTimestamp - 1);
    const currentBoundary = blockData[chainId];
    if (!currentBoundary || startTimestamp < currentBoundary.timestamp) {
      blockData[chainId] = { block: 0, timestamp: startTimestamp };
    }

    const chainSnapshots = snapshotsByChain[chainId] ?? new Map<string, PositionSnapshot>();
    chainSnapshots.set(marketKey, ZERO_POSITION_SNAPSHOT);
    snapshotsByChain[chainId] = chainSnapshots;
  }

  return { blockData, snapshotsByChain };
};

function supplySnapshot(shares: string, rate?: DailySupplyRate['closing']) {
  if (shares === '0') return ZERO_POSITION_SNAPSHOT;
  if (!rate || BigInt(shares) > rate.totalSupplyShares) return null;
  const assets = SharesMath.toAssets(BigInt(shares), rate.totalSupplyAssets, rate.totalSupplyShares, 'Down');
  return { ...ZERO_POSITION_SNAPSHOT, supplyShares: shares, supplyAssets: assets.toString() };
}

export function buildYesterdaySupplyBoundaries(
  positions: MarketPosition[],
  flows: PositionDailyFlow[],
  rates: Map<string, DailySupplyRate | Error>,
  start: number,
) {
  const opening: Record<number, Map<string, PositionSnapshot>> = {};
  const closing: Record<number, Map<string, PositionSnapshot>> = {};
  const blocks: Record<number, { block: number; timestamp: number }> = {};
  const failed = new Set<number>();
  const days = new Map(flows.map((row) => [`${row.chainId}_${row.marketId}_${row.bucketStart}`, row]));
  for (const { market, state, supplyHistory } of positions) {
    const chain = market.morphoBlue.chain.id;
    const key = market.uniqueKey.toLowerCase();
    const id = `${chain}_${key}`;
    const yesterday = days.get(`${id}_${start}`);
    const today = days.get(`${id}_${start + 86_400}`);
    const last = today ?? yesterday;
    const rate = rates.get(id);
    if (rate instanceof Error) {
      failed.add(chain);
      continue;
    }
    // With no activity the share count carries through, even when the market
    // accrues interest. Today's opening shares undo any activity since midnight.
    const endShares = yesterday?.closingSupplyShares ?? today?.openingSupplyShares ?? state.supplyShares;
    const before = supplySnapshot(yesterday?.openingSupplyShares ?? endShares, rate?.opening);
    const after = supplySnapshot(endShares, rate?.closing);
    const cursor = supplyHistory?.lastSupplyActivityTimestamp;
    if (
      !before ||
      !after ||
      (supplyHistory && (supplyHistory.indexedSupplyShares !== state.supplyShares || !cursor)) ||
      (last ? last.lastActivityTimestamp !== cursor || last.closingSupplyShares !== state.supplyShares : cursor && cursor >= start) ||
      (today && today.openingSupplyShares !== endShares) ||
      (yesterday && !rate?.updated) ||
      ((before.supplyShares !== '0' || after.supplyShares !== '0') &&
        addresses[chain]?.adaptiveCurveIrm?.toLowerCase() !== market.irmAddress.toLowerCase())
    ) {
      failed.add(chain);
      continue;
    }
    opening[chain] ??= new Map();
    closing[chain] ??= new Map();
    opening[chain].set(key, before);
    closing[chain].set(key, after);
    blocks[chain] = { block: 0, timestamp: start };
  }
  // A chain uses one clock throughout, including grouped APY and charts.
  for (const chain of failed) {
    delete opening[chain];
    delete closing[chain];
    delete blocks[chain];
  }
  return { opening, closing, blocks };
}

const isTransactionInBoundaryWindow = (transaction: UserTransaction, start: number, end: number): boolean => {
  const timestamp = Number(transaction.timestamp);
  return timestamp > start && timestamp <= end;
};

const sumShares = (transactions: UserTransaction[], type: UserTxTypes): bigint =>
  transactions
    .filter((transaction) => transaction.type === type)
    .reduce((sum, transaction) => sum + BigInt(transaction.data?.shares ?? '0'), 0n);

const sumAssets = (transactions: UserTransaction[], type: UserTxTypes): bigint =>
  transactions
    .filter((transaction) => transaction.type === type)
    .reduce((sum, transaction) => sum + BigInt(transaction.data?.assets ?? '0'), 0n);

const reverseSharePosition = (position: MarketPosition, transactionsAfterBoundary: UserTransaction[]): ReconstructedShares | null => {
  const supplyShares =
    BigInt(position.state.supplyShares) -
    sumShares(transactionsAfterBoundary, UserTxTypes.MarketSupply) +
    sumShares(transactionsAfterBoundary, UserTxTypes.MarketWithdraw);

  const borrowShares =
    BigInt(position.state.borrowShares) -
    sumShares(transactionsAfterBoundary, UserTxTypes.MarketBorrow) +
    sumShares(transactionsAfterBoundary, UserTxTypes.MarketRepay);

  const collateral =
    BigInt(position.state.collateral) -
    sumAssets(transactionsAfterBoundary, UserTxTypes.MarketSupplyCollateral) +
    sumAssets(transactionsAfterBoundary, UserTxTypes.MarketWithdrawCollateral);

  if (supplyShares < 0n || borrowShares < 0n || collateral < 0n) {
    return null;
  }

  return {
    supplyShares,
    borrowShares,
    collateral,
  };
};

/**
 * Builds per-market user position snapshots at a historical boundary without historical RPC state.
 *
 * High-level flow:
 * 1. Start from the latest user position shares.
 * 2. Reverse indexed Morpho events after the boundary timestamp to recover boundary shares.
 * 3. Convert recovered shares to assets using indexed market totals nearest the boundary.
 *
 * Returns a map keyed by lowercase market id. Markets that cannot be reconstructed safely
 * are omitted so callers fail closed instead of treating missing data as a zero balance.
 */
export const buildIndexedPositionSnapshotsAtBoundary = async ({
  positions,
  transactions,
  chainId,
  boundaryTimestamp,
  endTimestamp = Math.floor(Date.now() / 1000),
}: BuildIndexedPositionSnapshotsParams): Promise<Map<string, PositionSnapshot>> => {
  const snapshots = new Map<string, PositionSnapshot>();
  if (positions.length === 0 || !Number.isFinite(boundaryTimestamp) || boundaryTimestamp <= 0) {
    return snapshots;
  }

  const transactionsByMarket = new Map<string, UserTransaction[]>();
  for (const transaction of transactions) {
    if (transaction.chainId !== undefined && transaction.chainId !== chainId) continue;
    if (!isTransactionInBoundaryWindow(transaction, boundaryTimestamp, endTimestamp)) continue;

    const marketKey = getTransactionMarketKey(transaction);
    if (!marketKey) continue;

    const marketTransactions = transactionsByMarket.get(marketKey) ?? [];
    marketTransactions.push(transaction);
    transactionsByMarket.set(marketKey, marketTransactions);
  }

  const reconstructedByMarket = new Map<string, ReconstructedShares>();
  const marketsNeedingBoundaryState: string[] = [];

  for (const position of positions) {
    const marketKey = position.market.uniqueKey.toLowerCase();
    const reconstructed = reverseSharePosition(position, transactionsByMarket.get(marketKey) ?? []);
    if (!reconstructed) {
      continue;
    }

    reconstructedByMarket.set(marketKey, reconstructed);

    if (reconstructed.supplyShares === 0n && reconstructed.borrowShares === 0n && reconstructed.collateral === 0n) {
      snapshots.set(marketKey, ZERO_POSITION_SNAPSHOT);
      continue;
    }

    marketsNeedingBoundaryState.push(marketKey);
  }

  if (marketsNeedingBoundaryState.length === 0) {
    return snapshots;
  }

  const marketSnapshots = await fetchMonarchMarketBoundarySnapshots(marketsNeedingBoundaryState, chainId, boundaryTimestamp);

  for (const marketKey of marketsNeedingBoundaryState) {
    const reconstructed = reconstructedByMarket.get(marketKey);
    const marketSnapshot = marketSnapshots.get(marketKey);
    if (!reconstructed || !marketSnapshot) {
      continue;
    }

    const totalSupplyAssets = BigInt(marketSnapshot.totalSupplyAssets);
    const totalSupplyShares = BigInt(marketSnapshot.totalSupplyShares);
    const totalBorrowAssets = BigInt(marketSnapshot.totalBorrowAssets);
    const totalBorrowShares = BigInt(marketSnapshot.totalBorrowShares);
    if ((reconstructed.supplyShares > 0n && totalSupplyShares === 0n) || (reconstructed.borrowShares > 0n && totalBorrowShares === 0n)) {
      continue;
    }

    snapshots.set(marketKey, {
      supplyShares: reconstructed.supplyShares.toString(),
      supplyAssets: SharesMath.toAssets(reconstructed.supplyShares, totalSupplyAssets, totalSupplyShares, 'Down').toString(),
      borrowShares: reconstructed.borrowShares.toString(),
      borrowAssets: SharesMath.toAssets(reconstructed.borrowShares, totalBorrowAssets, totalBorrowShares, 'Up').toString(),
      collateral: reconstructed.collateral.toString(),
    });
  }

  return snapshots;
};

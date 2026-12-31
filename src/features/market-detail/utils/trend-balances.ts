import { blacklistedMarkets, hasBlacklistedMarketAsset } from '@/utils/markets';
import { previewMarketState } from '@/utils/morpho';
import type { Market } from '@/utils/types';

// A stranded loan can go months between on-chain updates. Joining accrued
// historical points to the stored balance would chart a fictitious withdrawal.
// Only indexer/RPC snapshots carry a separate projected target. Morpho API
// totals already include interest through their quote timestamp.
export function getAccruedTrendBalances(market: Market) {
  const { state } = market;
  if (
    state.projectedRateAtTarget == null ||
    !state.ratesAsOf ||
    state.ratesAsOf <= state.timestamp ||
    !(blacklistedMarkets.includes(market.uniqueKey.toLowerCase()) || hasBlacklistedMarketAsset(market))
  ) {
    return;
  }
  const estimate = previewMarketState(market);
  if (!estimate || estimate.totalSupplyAssets.toString() === state.supplyAssets) return;
  return {
    supplyAssets: estimate.totalSupplyAssets.toString(),
    borrowAssets: estimate.totalBorrowAssets.toString(),
    liquidityAssets: state.liquidityAssets,
  };
}

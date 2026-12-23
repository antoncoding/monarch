import type { Market as BlueMarket } from '@morpho-org/blue-sdk';
import { formatUnits } from 'viem';
import { computeAssetUsdValue, deriveAssetPriceUsd } from './assetDisplay';
import type { Market } from './types';

export function getMarketBalanceState(market: BlueMarket) {
  return {
    supplyAssets: String(market.totalSupplyAssets),
    supplyShares: String(market.totalSupplyShares),
    borrowAssets: String(market.totalBorrowAssets),
    borrowShares: String(market.totalBorrowShares),
    liquidityAssets: String(market.liquidity),
    timestamp: Number(market.lastUpdate),
    fee: Number(formatUnits(market.fee, 18)),
  };
}

// The registry, position snapshots and rebalance all start from the stored
// balances and target. Accrue once for the quote, keeping the raw simulation inputs.
export function getMarketSpotState(market: BlueMarket) {
  const timestamp = BigInt(Math.max(Number(market.lastUpdate), Math.floor(Date.now() / 1000)));
  const accrued = market.accrueInterest(timestamp);
  return {
    ...getMarketBalanceState(market),
    rateAtTarget: String(market.rateAtTarget),
    projectedRateAtTarget: accrued.rateAtTarget?.toString(),
    utilization: Number(formatUnits(accrued.utilization, 18)),
    supplyApy: accrued.getSupplyApy(timestamp),
    borrowApy: accrued.getBorrowApy(timestamp),
    apyAtTarget: accrued.apyAtTarget ?? 0,
    ratesAsOf: Number(timestamp),
  };
}

// A cached USD total belongs to the previous token amount. Keep the unit
// price and revalue all three loan-side amounts, or let price enrichment fill them.
export function applyLiveMarketQuote(
  market: Market,
  quote: ReturnType<typeof getMarketBalanceState> | ReturnType<typeof getMarketSpotState>,
): Market {
  const {
    state,
    loanAsset: { decimals },
  } = market;
  const price =
    deriveAssetPriceUsd(state.supplyAssets, state.supplyAssetsUsd, decimals) ??
    deriveAssetPriceUsd(state.borrowAssets, state.borrowAssetsUsd, decimals) ??
    deriveAssetPriceUsd(state.liquidityAssets, state.liquidityAssetsUsd, decimals);
  return {
    ...market,
    hasUSDPrice: market.hasUSDPrice && price != null,
    state: {
      ...state,
      ...quote,
      supplyAssetsUsd: computeAssetUsdValue(BigInt(quote.supplyAssets), decimals, price) ?? 0,
      borrowAssetsUsd: computeAssetUsdValue(BigInt(quote.borrowAssets), decimals, price) ?? 0,
      liquidityAssetsUsd: computeAssetUsdValue(BigInt(quote.liquidityAssets), decimals, price) ?? 0,
    },
  };
}

// The indexer may project a lagging block later than the RPC read. Compare
// on-chain updates first, then quote times (the only clock for Morpho API data).
type QuoteTime = Pick<Market['state'], 'timestamp' | 'ratesAsOf' | 'projectedRateAtTarget'>;

export function isNewerMarketState(next: QuoteTime, current: QuoteTime) {
  if (!next.ratesAsOf) return false;
  if (current.projectedRateAtTarget != null && next.projectedRateAtTarget != null && next.timestamp !== current.timestamp) {
    return next.timestamp > current.timestamp;
  }
  return next.ratesAsOf > (current.ratesAsOf ?? 0);
}

// A market's display rates can refresh independently of registry metadata and
// transaction balances. Keep the four displayed metrics from one observation.
export function applyNewerMarketRates(market: Market, other: Market | undefined): Market {
  if (
    !other ||
    other.morphoBlue.chain.id !== market.morphoBlue.chain.id ||
    other.uniqueKey.toLowerCase() !== market.uniqueKey.toLowerCase() ||
    !isNewerMarketState(other.state, market.state)
  )
    return market;

  const rates = other.state;
  return {
    ...market,
    state: {
      ...market.state,
      supplyApy: rates.supplyApy,
      borrowApy: rates.borrowApy,
      apyAtTarget: rates.apyAtTarget,
      projectedRateAtTarget: rates.projectedRateAtTarget ?? rates.rateAtTarget,
      utilization: rates.utilization,
      ratesAsOf: rates.ratesAsOf,
    },
  };
}

// After Back, a manually refreshed list can be older than the detail view.
// Only a validated raw snapshot can replace balances. Keep the registry's
// metadata and historical windows, and let its price pass revalue the amounts.
export function applyNewerMarketRow(row: Market, detail: Market | undefined): Market {
  const market = applyNewerMarketRates(row, detail);
  if (market === row || !detail || detail.state.projectedRateAtTarget == null || row.state.projectedRateAtTarget == null) return market;
  const state = detail.state;
  return {
    ...market,
    state: {
      ...market.state,
      supplyAssets: state.supplyAssets,
      supplyShares: state.supplyShares,
      borrowAssets: state.borrowAssets,
      borrowShares: state.borrowShares,
      liquidityAssets: state.liquidityAssets,
      supplyAssetsUsd: 0,
      borrowAssetsUsd: 0,
      liquidityAssetsUsd: 0,
      fee: state.fee,
      timestamp: state.timestamp,
      rateAtTarget: state.rateAtTarget,
    },
  };
}

// The directory paints a saved snapshot but checks it once per document.
// Detail keeps its short TTL unless that specific market was reloaded.
export function marketQuoteStaleTime(path: string, updatedAt: number, ttl: number, manual = false): number {
  if (typeof window === 'undefined' || !updatedAt) return ttl;
  const timing = window.performance;
  if (!timing) return ttl;
  if (updatedAt >= timing.timeOrigin) return manual ? Number.POSITIVE_INFINITY : ttl;
  const expected = path.toLowerCase();
  if (window.location.pathname.toLowerCase().replace(/\/$/, '') !== expected) return ttl;
  if (manual && expected === '/markets') return 0;
  const navigation = timing.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type !== 'reload') return ttl;
  const entryPath = new URL(navigation.name).pathname.toLowerCase().replace(/\/$/, '');
  return entryPath === expected ? 0 : ttl;
}

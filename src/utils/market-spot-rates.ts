import type { Market } from './types';

// A market's display rates can refresh independently of registry metadata and
// transaction balances. Keep the four displayed metrics from one observation.
export function applyNewerMarketRates(market: Market, other: Market | undefined): Market {
  const rates = other?.state;
  if (
    !other ||
    !rates?.ratesAsOf ||
    rates.ratesAsOf <= (market.state.ratesAsOf ?? 0) ||
    // Morpho's timestamp is its quote time. Only Monarch's raw snapshots
    // have comparable last-update timestamps for detecting an indexer lag.
    (market.state.projectedRateAtTarget != null && rates.projectedRateAtTarget != null && rates.timestamp < market.state.timestamp) ||
    other.morphoBlue.chain.id !== market.morphoBlue.chain.id ||
    other.uniqueKey.toLowerCase() !== market.uniqueKey.toLowerCase()
  ) {
    return market;
  }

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

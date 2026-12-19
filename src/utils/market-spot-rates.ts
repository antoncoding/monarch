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

// Revalidate a saved quote once on a browser reload of its own route. Once a
// read completes in this document, normal navigation and focus use the usual TTL.
export function marketQuoteStaleTime(path: string, updatedAt: number, ttl: number): number {
  if (typeof window === 'undefined' || !updatedAt) return ttl;
  const timing = window.performance;
  if (!timing || updatedAt >= timing.timeOrigin) return ttl;
  const navigation = timing.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type !== 'reload') return ttl;
  const expected = path.toLowerCase();
  const entryPath = new URL(navigation.name).pathname.toLowerCase().replace(/\/$/, '');
  return entryPath === expected && window.location.pathname.toLowerCase().replace(/\/$/, '') === expected ? 0 : ttl;
}

import { monarchRead, monarchReadSignal } from '@/data-sources/monarch-api/fetchers';
import { paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDeferredQueryEnable } from '@/hooks/useDeferredQueryEnable';
import { useMarketPreferences, type CustomTagConfig, type FlowTimeWindow } from '@/stores/useMarketPreferences';
import { getMonarchApiAuthHeaders } from '@/utils/monarchApiAuth';
import { DATA_API_BASE_URL } from '@/utils/urls';

// Re-export types for convenience
export type { FlowTimeWindow } from '@/stores/useMarketPreferences';

// Legacy alias
export type TrendingConfig = CustomTagConfig;

// Flow data for a specific time window
export type MarketFlowData = {
  // Native token units (BigInt as string) - use loanAsset.decimals to convert
  supplyFlowAssets: string;
  borrowFlowAssets: string;
  // USD values
  supplyFlowUsd: number;
  borrowFlowUsd: number;
  supplyFlowPct: number;
  // Breakdown by source
  individualSupplyFlowUsd: number;
  vaultSupplyFlowUsd: number;
};

// Current state snapshot
export type MarketCurrentState = {
  supplyUsd: number;
  borrowUsd: number;
  supplyApy: number;
  borrowApy: number;
  utilization: number;
  vaultSupplyUsd: number;
  individualSupplyUsd: number;
};

export type MarketPriceDebtRisk = {
  hasWarning: boolean;
  unrealizedBadDebtUsd: number | null;
  debtAtRiskUsd: number | null;
  borrowerCount: number | null;
  worstBorrower: string | null;
  worstBorrowerLtv: number | null;
  minCollateralRatio: number | null;
  sampledBorrowerCount: number | null;
  priceSource: string | null;
};

// Enhanced market metrics from Monarch API
export type MarketMetrics = {
  marketUniqueKey: string;
  chainId: number;
  marketCreatedAt: string | null;
  marketCreationBlockNumber: number | null;
  loanAsset: { address: string; symbol: string; decimals: number };
  collateralAsset: { address: string; symbol: string; decimals: number } | null;
  lltv: number;
  // Key flags
  everLiquidated: boolean;
  marketScore: number | null;
  marketPriceDebtRisk?: MarketPriceDebtRisk;
  // Backend-computed growing signal (legacy API field name)
  isTrending: boolean;
  trendingReason: string | null;
  // State and flows
  currentState: MarketCurrentState;
  flows: Record<FlowTimeWindow, MarketFlowData>;
  blockNumber: number;
  updatedAt: string;
};

export type MarketMetricsResponse = {
  total: number;
  limit: number;
  offset: number;
  markets: MarketMetrics[];
};

// Composite key for market lookup
export const getMetricsKey = (chainId: number, uniqueKey: string): string => `${chainId}-${uniqueKey.toLowerCase()}`;

type MarketMetricsParams = {
  chainId?: number | number[];
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  enabled?: boolean;
  defer?: boolean;
};

const PAGE_SIZE = 1000;
const MARKET_METRICS_REFRESH_MS = 15 * 60 * 1000;
const MARKET_METRICS_QUERY_SCHEMA_VERSION = 3;

const getMarketMetricsClientUrl = (searchParams?: URLSearchParams): string => {
  if (!DATA_API_BASE_URL) {
    throw new Error('NEXT_PUBLIC_DATA_API_BASE_URL is required.');
  }

  const baseUrl = `${DATA_API_BASE_URL}/v1/markets/metrics`;
  if (!searchParams || searchParams.size === 0) {
    return baseUrl;
  }

  return `${baseUrl}?${searchParams.toString()}`;
};

const fetchMarketMetricsPage = async (
  params: MarketMetricsParams,
  limit: number,
  offset: number,
  signal: AbortSignal,
): Promise<MarketMetricsResponse> => {
  const searchParams = new URLSearchParams();

  if (params.chainId !== undefined) {
    const chainIds = Array.isArray(params.chainId) ? params.chainId.join(',') : String(params.chainId);
    searchParams.set('chain_id', chainIds);
  }
  if (params.sortBy) searchParams.set('sort_by', params.sortBy);
  if (params.sortOrder) searchParams.set('sort_order', params.sortOrder);
  searchParams.set('limit', String(limit));
  searchParams.set('offset', String(offset));

  return monarchRead(async () => {
    const response = await fetch(getMarketMetricsClientUrl(searchParams), {
      signal: monarchReadSignal(signal),
      headers: getMonarchApiAuthHeaders(),
    });

    if (!response.ok) {
      throw new Error('Failed to fetch market metrics');
    }

    return response.json();
  }, signal);
};

/**
 * Fetches all market metrics by paginating through the API.
 * Uses PAGE_SIZE per request to minimize number of calls.
 */
const fetchAllMarketMetrics = async (params: MarketMetricsParams, signal: AbortSignal): Promise<MarketMetricsResponse> => {
  // First request to get total count
  const firstPage = await fetchMarketMetricsPage(params, PAGE_SIZE, 0, signal);
  const allMarkets = [...firstPage.markets];
  const total = firstPage.total;

  // If we got all markets in first request, return early
  if (allMarkets.length >= total) {
    return { ...firstPage, markets: allMarkets };
  }

  for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) {
    const page = await fetchMarketMetricsPage(params, PAGE_SIZE, offset, signal);
    allMarkets.push(...page.markets);
  }

  return {
    total,
    limit: total,
    offset: 0,
    markets: allMarkets,
  };
};

/**
 * Fetches enhanced market metrics from the Monarch monitoring API.
 * Pre-fetched and cached for 15 minutes.
 *
 * Returns rich metadata including:
 * - Flow data (1h, 24h, 7d, 30d) for supply/borrow
 * - Individual vs vault supply breakdown
 * - Liquidation history flag
 * - Backend-computed growing signal
 * - Market scores (future)
 */
export const useMarketMetricsQuery = (params: MarketMetricsParams = {}) => {
  const { chainId, sortBy, sortOrder, enabled = true, defer = false } = params;
  const queryEnabled = useDeferredQueryEnable(enabled, defer, 2000);

  return useQuery({
    queryKey: ['market-metrics', MARKET_METRICS_QUERY_SCHEMA_VERSION, { chainId, sortBy, sortOrder }],
    ...paginatedQueryOptions,
    retryOnMount: false,
    queryFn: ({ signal }) => fetchAllMarketMetrics({ chainId, sortBy, sortOrder }, signal),
    staleTime: MARKET_METRICS_REFRESH_MS,
    refetchInterval: MARKET_METRICS_REFRESH_MS,
    refetchOnWindowFocus: false, // Don't refetch on focus since data is slow-changing
    enabled: queryEnabled,
  });
};

/**
 * Returns a Map for O(1) lookup of market metrics by key.
 * Key format: `${chainId}-${uniqueKey.toLowerCase()}`
 */
export const useMarketMetricsMap = (params: MarketMetricsParams = {}) => {
  const { data, isLoading, ...rest } = useMarketMetricsQuery(params);

  const metricsMap = useMemo(() => {
    const map = new Map<string, MarketMetrics>();
    if (!data?.markets) return map;

    for (const market of data.markets) {
      const key = getMetricsKey(market.chainId, market.marketUniqueKey);
      map.set(key, market);
    }

    return map;
  }, [data?.markets, data?.total]);

  return { metricsMap, isLoading, data, ...rest };
};

/**
 * Convert flow assets (BigInt string) to human-readable number.
 */
export const parseFlowAssets = (flowAssets: string, decimals: number): number => {
  return Number(flowAssets) / 10 ** decimals;
};

/**
 * Check if a market matches a custom tag config.
 * All non-empty thresholds must be met (AND logic).
 * Supports both positive (inflows) and negative (outflows) thresholds.
 *
 * Logic:
 * - Positive threshold (e.g., "5"): actual >= threshold (growth of 5% or more)
 * - Negative threshold (e.g., "-3"): actual <= threshold (decline of 3% or more)
 */
export const matchesCustomTag = (metrics: MarketMetrics, config: CustomTagConfig): boolean => {
  if (!config.enabled) return false;

  let hasAnyValidThreshold = false;

  for (const [window, windowConfig] of Object.entries(config.windows)) {
    const supplyPct = windowConfig?.supplyFlowPct ?? '';
    const borrowPct = windowConfig?.borrowFlowPct ?? '';

    const supplyThreshold = Number(supplyPct);
    const borrowThreshold = Number(borrowPct);

    // Only consider thresholds that are valid numbers
    const hasSupplyThreshold = supplyPct !== '' && Number.isFinite(supplyThreshold);
    const hasBorrowThreshold = borrowPct !== '' && Number.isFinite(borrowThreshold);

    if (!hasSupplyThreshold && !hasBorrowThreshold) continue;

    hasAnyValidThreshold = true;

    const flow = metrics.flows[window as FlowTimeWindow];
    if (!flow) return false;

    // Check supply threshold
    if (hasSupplyThreshold) {
      const actual = flow.supplyFlowPct ?? 0;
      // Positive threshold: actual must be >= threshold
      // Negative threshold: actual must be <= threshold (more negative)
      if (supplyThreshold >= 0 && actual < supplyThreshold) return false;
      if (supplyThreshold < 0 && actual > supplyThreshold) return false;
    }

    // Check borrow threshold
    if (hasBorrowThreshold) {
      const borrowBase = metrics.currentState.borrowUsd;
      const actual = borrowBase > 0 ? ((flow.borrowFlowUsd ?? 0) / borrowBase) * 100 : 0;
      if (borrowThreshold >= 0 && actual < borrowThreshold) return false;
      if (borrowThreshold < 0 && actual > borrowThreshold) return false;
    }
  }

  return hasAnyValidThreshold;
};

// Legacy alias
export const isMarketTrending = matchesCustomTag;

/**
 * Returns a Set of market keys that are officially growing (backend-computed).
 * Uses the legacy isTrending field from Monarch API.
 */
export const useOfficialTrendingMarketKeys = (params: Pick<MarketMetricsParams, 'enabled' | 'defer'> = {}) => {
  const { metricsMap } = useMarketMetricsMap(params);

  return useMemo(() => {
    const keys = new Set<string>();
    for (const [key, metrics] of metricsMap) {
      if (metrics.isTrending) {
        keys.add(key);
      }
    }
    return keys;
  }, [metricsMap]);
};

/**
 * Returns a Set of market keys matching user's custom tag config.
 */
export const useCustomTagMarketKeys = (params: Pick<MarketMetricsParams, 'enabled' | 'defer'> = {}) => {
  const { metricsMap } = useMarketMetricsMap(params);
  const { customTagConfig } = useMarketPreferences();

  return useMemo(() => {
    const keys = new Set<string>();
    if (!customTagConfig.enabled) return keys;

    for (const [key, metrics] of metricsMap) {
      if (matchesCustomTag(metrics, customTagConfig)) {
        keys.add(key);
      }
    }
    return keys;
  }, [metricsMap, customTagConfig]);
};

// Legacy alias - now returns official growing keys.
export const useTrendingMarketKeys = useOfficialTrendingMarketKeys;

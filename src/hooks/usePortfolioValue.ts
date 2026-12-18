import { useMemo } from 'react';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import type { UserVaultV2 } from '@/data-sources/monarch-api/vaults';
import type { MarketPositionWithEarnings } from '@/utils/types';
import {
  type AssetBreakdownItem,
  type PortfolioAnalytics,
  type PortfolioAnalyticsRange,
  calculateAssetBreakdown,
  calculateDebtBreakdown,
  calculatePortfolioAnalytics,
  calculatePortfolioValue,
  groupAssetBreakdown,
} from '@/utils/portfolio';
import { supportsMorphoApiChainId } from '@/config/dataSources';
import { usePriceCatalog } from './useTokenPrices';

const EMPTY_PRICES = new Map<string, number>();

// One catalog for both the portfolio and row-level earnings. A missing quote
// stays unpriced and never starts another request for a different set of rows.
export function usePortfolioPrices(positions: MarketPositionWithEarnings[], vaults?: UserVaultV2[]) {
  const enabled =
    positions.some((p) => supportsMorphoApiChainId(p.market.morphoBlue.chain.id)) ||
    Boolean(vaults?.some((vault) => supportsMorphoApiChainId(vault.networkId)));
  const { data, isLoading, error } = usePriceCatalog(enabled);
  return { prices: data?.prices ?? EMPTY_PRICES, isLoading: enabled && isLoading, error: enabled ? (error ?? data?.error ?? null) : null };
}

type UsePortfolioValueReturn = {
  totalUsd: number;
  totalDebtUsd: number;
  nativeSuppliesUsd: number;
  vaultsUsd: number;
  assetBreakdown: AssetBreakdownItem[];
  debtBreakdown: AssetBreakdownItem[];
  portfolioAnalytics: PortfolioAnalytics;
  isLoading: boolean;
  error: Error | null;
};

/**
 * Hook to calculate total portfolio value from positions and vaults
 * @param positions - Array of market positions with earnings
 * @param vaults - Optional array of user vaults
 * @returns Portfolio value breakdown and loading/error states
 */
export const usePortfolioValue = (
  positions: MarketPositionWithEarnings[],
  vaults?: UserVaultV2[],
  earningsRangesByChain: Record<number, PortfolioAnalyticsRange> = {},
): UsePortfolioValueReturn => {
  const { findToken } = useTokensQuery();

  const { prices, isLoading, error } = usePortfolioPrices(positions, vaults);

  const { portfolioValue, assetBreakdown, debtBreakdown, portfolioAnalytics } = useMemo(
    () => ({
      portfolioValue: calculatePortfolioValue(positions, vaults, prices, findToken),
      assetBreakdown: groupAssetBreakdown(calculateAssetBreakdown(positions, vaults, prices, findToken), findToken),
      debtBreakdown: groupAssetBreakdown(calculateDebtBreakdown(positions, prices), findToken),
      portfolioAnalytics: calculatePortfolioAnalytics(positions, vaults, prices, findToken, earningsRangesByChain),
    }),
    [positions, vaults, prices, findToken, earningsRangesByChain],
  );

  return {
    totalUsd: portfolioValue.total,
    totalDebtUsd: portfolioValue.breakdown.nativeBorrows,
    nativeSuppliesUsd: portfolioValue.breakdown.nativeSupplies,
    vaultsUsd: portfolioValue.breakdown.vaults,
    assetBreakdown,
    debtBreakdown,
    portfolioAnalytics,
    isLoading,
    error,
  };
};

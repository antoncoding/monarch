import { supportsMorphoApi } from '@/config/dataSources';
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import { fetchMorphoVaultV2History, fetchCurrentVaultApy, VAULT_APY_WINDOW } from '@/data-sources/morpho-api/vault-history';
import { fetchRpcVaultHistory } from '@/data-sources/rpc/vault-history';
import { TIMEFRAME_CONFIG, type ChartTimeframe } from '@/stores/useMarketDetailChartState';
import { supportsHistoricalStateRead, type SupportedNetworks } from '@/utils/networks';
import { computeAnnualizedApySeriesFromValueGrowth, getLatestSeriesIntervalSeconds } from '@/utils/rateMath';
import type { TimeseriesOptions } from '@/utils/types';

export type VaultHistoryPoint = {
  blockNumber?: number;
  timestamp: number;
  value: number;
};

export type VaultHistory = {
  nativeApy: VaultHistoryPoint[];
  nativeApyLookbackSeconds: number | null;
  sharePrice: VaultHistoryPoint[];
  sharePriceSource: 'morpho-api' | 'none' | 'rpc';
  totalAssets: VaultHistoryPoint[];
  totalAssetsSource: 'morpho-api' | 'none' | 'rpc';
};

export function useVaultHistoryQuery({
  assetDecimals,
  vaultAddress,
  chainId,
  timeframe,
  timeRange,
}: {
  assetDecimals?: number;
  vaultAddress?: Address;
  chainId?: SupportedNetworks;
  timeframe: ChartTimeframe;
  timeRange: TimeseriesOptions;
}) {
  const { customRpcUrls } = useCustomRpcContext();
  const customRpcUrl = chainId ? customRpcUrls[chainId] : undefined;

  const history = useQuery<VaultHistory | null>({
    queryKey: [
      'vault-history',
      vaultAddress?.toLowerCase() ?? null,
      chainId ?? null,
      timeframe,
      timeRange.startTimestamp,
      timeRange.endTimestamp,
      assetDecimals ?? null,
      customRpcUrl ?? null,
    ],
    queryFn: async ({ signal }) => {
      if (!vaultAddress || !chainId || assetDecimals === undefined) {
        return null;
      }

      // Monarch indexes cumulative flows, but historical total assets must also include accrued yield.
      // Morpho's snapshots provide that accrued value; RPC is the exact fallback when they are unavailable.
      const morphoHistory = await fetchMorphoVaultV2History({
        signal,
        vaultAddress,
        chainId,
        timeframe,
        assetDecimals,
        startTimestamp: timeRange.startTimestamp,
        endTimestamp: timeRange.endTimestamp,
      }).catch((error: unknown) => {
        signal.throwIfAborted();
        if (!supportsHistoricalStateRead(chainId)) throw error;
        return null;
      });
      const apiNativeApy = morphoHistory?.nativeApy ?? [];
      const sharePrice = morphoHistory?.sharePrice ?? [];
      const apiTotalAssets = morphoHistory?.totalAssets ?? [];
      const hasApiSharePrice = sharePrice.length >= 2;
      const hasApiTotalAssets = apiTotalAssets.length >= 2;
      const hasApiNativeApy = apiNativeApy.length >= 2;

      if (hasApiSharePrice && hasApiTotalAssets) {
        return {
          nativeApy: hasApiNativeApy ? apiNativeApy : computeAnnualizedApySeriesFromValueGrowth(sharePrice),
          nativeApyLookbackSeconds: hasApiNativeApy
            ? (morphoHistory?.nativeApyLookbackSeconds ?? null)
            : getLatestSeriesIntervalSeconds(sharePrice),
          sharePrice,
          sharePriceSource: 'morpho-api',
          totalAssets: apiTotalAssets,
          totalAssetsSource: 'morpho-api',
        };
      }

      if (!supportsHistoricalStateRead(chainId)) {
        return {
          nativeApy: hasApiNativeApy ? apiNativeApy : computeAnnualizedApySeriesFromValueGrowth(sharePrice),
          nativeApyLookbackSeconds: hasApiNativeApy
            ? (morphoHistory?.nativeApyLookbackSeconds ?? null)
            : hasApiSharePrice
              ? getLatestSeriesIntervalSeconds(sharePrice)
              : null,
          sharePrice,
          sharePriceSource: hasApiSharePrice ? 'morpho-api' : 'none',
          totalAssets: apiTotalAssets,
          totalAssetsSource: hasApiTotalAssets ? 'morpho-api' : 'none',
        };
      }

      signal.throwIfAborted();
      const rpcHistory = await fetchRpcVaultHistory({
        signal,
        assetDecimals,
        chainId,
        customRpcUrl,
        endTimestamp: timeRange.endTimestamp,
        intervalSeconds: TIMEFRAME_CONFIG[timeframe].intervalSeconds,
        startTimestamp: timeRange.startTimestamp,
        vaultAddress,
      });
      const resolvedSharePrice = hasApiSharePrice ? sharePrice : rpcHistory.sharePrice;
      // Morpho can omit V2 history for an otherwise supported chain. Share-price
      // growth is the canonical on-chain fallback for the vault's native yield.
      const resolvedNativeApy = hasApiNativeApy ? apiNativeApy : computeAnnualizedApySeriesFromValueGrowth(resolvedSharePrice);

      return {
        nativeApy: resolvedNativeApy,
        nativeApyLookbackSeconds: hasApiNativeApy
          ? (morphoHistory?.nativeApyLookbackSeconds ?? null)
          : resolvedNativeApy.length >= 2
            ? getLatestSeriesIntervalSeconds(resolvedSharePrice)
            : null,
        sharePrice: resolvedSharePrice,
        sharePriceSource: hasApiSharePrice ? 'morpho-api' : rpcHistory.sharePrice.length >= 2 ? 'rpc' : 'none',
        totalAssets: hasApiTotalAssets ? apiTotalAssets : rpcHistory.totalAssets,
        totalAssetsSource: hasApiTotalAssets ? 'morpho-api' : rpcHistory.totalAssets.length >= 2 ? 'rpc' : 'none',
      };
    },
    enabled: Boolean(vaultAddress && chainId && timeframe && timeRange && assetDecimals !== undefined),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  // A time-range change should not change the meaning of "Current APY".
  const hasSixHourRates = history.data?.nativeApyLookbackSeconds === VAULT_APY_WINDOW;
  const current = useQuery({
    queryKey: ['vault-current-apy', chainId, vaultAddress?.toLowerCase()],
    queryFn: ({ signal }) => (chainId && vaultAddress ? fetchCurrentVaultApy(chainId, vaultAddress, signal) : null),
    enabled: Boolean(chainId && supportsMorphoApi(chainId) && vaultAddress && history.data && !hasSixHourRates),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return { ...history, currentApy: hasSixHourRates ? history.data?.nativeApy.at(-1)?.value : current.data };
}

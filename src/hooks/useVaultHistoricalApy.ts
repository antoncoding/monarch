import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { vaultv2Abi } from '@/abis/vaultv2';
import { useCustomRpcContext } from '@/components/providers/CustomRpcProvider';
import type { UserVaultV2 } from '@/data-sources/monarch-api/vaults';
import { supportsHistoricalStateRead, type SupportedNetworks } from '@/utils/networks';
import { getVaultReadKey } from '@/utils/vaultAllocation';
import { getAnalyticsClient } from '@/utils/rpc';
import { useBlocksAtTimestamps } from './queries/useBlocksAtTimestamps';

const ONE_SHARE = 10n ** 18n;

type VaultApyData = {
  actualApy: number;
  earnedAssets?: bigint;
  periodEndAssets?: bigint;
  periodSeconds: number;
};

/**
 * Compares the opening share price with the selected closing block or live price.
 * APY = (endSharePrice / pastSharePrice) ^ (365 * 86400 / periodSeconds) - 1
 */
export const useVaultHistoricalApy = (vaults: UserVaultV2[], timestamp: number, periodEnd?: number, account?: Address) => {
  const { customRpcUrls } = useCustomRpcContext();

  const targetTimestamps = useMemo(() => {
    if (!timestamp) return {};
    return Object.fromEntries(vaults.filter((v) => supportsHistoricalStateRead(v.networkId)).map((v) => [v.networkId, timestamp]));
  }, [timestamp, vaults]);

  const { data: actualBlockData, isLoading: isBoundaryLoading, error: boundaryError } = useBlocksAtTimestamps(targetTimestamps);

  const endTargets = useMemo(
    () => (periodEnd ? Object.fromEntries(Object.keys(targetTimestamps).map((id) => [id, periodEnd])) : {}),
    [periodEnd, targetTimestamps],
  );
  const { data: endBlocks, isLoading: endLoading, error: endError } = useBlocksAtTimestamps(endTargets);

  // Create a stable key for the query
  const vaultAddresses = useMemo(
    () =>
      vaults
        .map((v) => `${getVaultReadKey(v.address, v.networkId)}:${v.balance?.toString() ?? ''}`)
        .sort()
        .join(','),
    [vaults],
  );

  const query = useQuery({
    queryKey: [
      'vault-historical-apy',
      vaultAddresses,
      timestamp,
      actualBlockData,
      customRpcUrls,
      periodEnd,
      endBlocks,
      periodEnd ? account : undefined,
    ],
    queryFn: async ({ signal }) => {
      if (!actualBlockData) {
        return new Map<string, VaultApyData>();
      }

      const results = new Map<string, VaultApyData>();

      // Group vaults by network for efficient batching
      const vaultsByNetwork = vaults.reduce(
        (acc, vault) => {
          if (!acc[vault.networkId]) {
            acc[vault.networkId] = [];
          }
          acc[vault.networkId].push(vault);
          return acc;
        },
        {} as Record<SupportedNetworks, UserVaultV2[]>,
      );

      // Process each network in parallel
      await Promise.all(
        Object.entries(vaultsByNetwork).map(async ([networkIdStr, networkVaults]) => {
          const networkId = Number(networkIdStr) as SupportedNetworks;
          if (!supportsHistoricalStateRead(networkId)) {
            return;
          }

          const client = getAnalyticsClient(networkId, customRpcUrls[networkId], signal);
          const blockData = actualBlockData[networkId];

          const endBlock = endBlocks?.[networkId];
          if (!blockData || (periodEnd && !endBlock)) {
            return;
          }

          const startTimestamp = blockData.timestamp;
          const endTimestamp = endBlock?.timestamp ?? Math.floor(Date.now() / 1000);

          // Create multicall contracts for share price queries (same for current and past)
          const contracts = networkVaults.map((vault) => ({
            address: vault.address as Address,
            abi: vaultv2Abi,
            functionName: 'convertToAssets' as const,
            args: [ONE_SHARE],
          }));

          try {
            // A completed day must use the shares held at its close. Include
            // those balances in the same multicall as the closing prices.
            const balances =
              endBlock && account
                ? networkVaults.map((vault) => ({
                    address: vault.address as Address,
                    abi: vaultv2Abi,
                    functionName: 'balanceOf' as const,
                    args: [account] as const,
                  }))
                : [];

            const [endResults, pastResults] = await Promise.all([
              client.multicall({
                contracts: [...contracts, ...balances],
                batchSize: 4096,
                allowFailure: true,
                blockNumber: endBlock ? BigInt(endBlock.block) : undefined,
              }),
              client.multicall({ contracts, batchSize: 4096, allowFailure: true, blockNumber: BigInt(blockData.block) }),
            ]);

            // Calculate APY for each vault
            for (const [index, vault] of networkVaults.entries()) {
              const endResult = endResults[index];
              const pastResult = pastResults[index];

              if (endResult.status === 'success' && pastResult.status === 'success' && endResult.result && pastResult.result) {
                const endSharePrice = endResult.result as bigint;
                const pastSharePrice = pastResult.result as bigint;

                if (pastSharePrice === 0n) {
                  continue;
                }

                // Calculate APY
                const periodSeconds = endTimestamp - startTimestamp;
                if (periodSeconds <= 0) {
                  continue;
                }

                const periodsPerYear = (365 * 86400) / periodSeconds;
                const priceRatio = Number(endSharePrice) / Number(pastSharePrice);
                const apy = priceRatio ** periodsPerYear - 1;
                let periodEndAssets = vault.balance;
                if (endBlock) {
                  const shares = endResults[networkVaults.length + index];
                  if (shares?.status !== 'success' || typeof shares.result !== 'bigint') continue;
                  periodEndAssets = (shares.result * endSharePrice) / ONE_SHARE;
                }
                const earnedAssets =
                  periodEndAssets && endSharePrice >= pastSharePrice
                    ? (periodEndAssets * (endSharePrice - pastSharePrice)) / endSharePrice
                    : undefined;

                // Only include valid, non-negative APY
                if (Number.isFinite(apy) && apy >= 0) {
                  results.set(getVaultReadKey(vault.address, vault.networkId), {
                    actualApy: apy,
                    earnedAssets,
                    periodSeconds,
                    periodEndAssets,
                  });
                }
              }
            }
          } catch (error) {
            signal.throwIfAborted();
            console.error(`Failed to fetch vault APY for network ${networkId}:`, error);
          }
        }),
      );

      return results;
    },
    enabled: vaults.length > 0 && !!actualBlockData && !endLoading,
    staleTime: 2 * 60 * 1000, // 2 minutes
    gcTime: 5 * 60 * 1000, // 5 minutes
    refetchOnWindowFocus: false,
    retry: false,
  });
  return { ...query, error: boundaryError ?? endError ?? query.error, isLoading: isBoundaryLoading || endLoading || query.isLoading };
};

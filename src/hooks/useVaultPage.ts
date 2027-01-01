import { useCallback, useMemo } from 'react';
import type { Address } from 'viem';
import type { SupportedNetworks } from '@/utils/networks';
import { useMorphoMarketAdapters } from './useMorphoMarketAdapters';
import { useVaultAllocations } from './useVaultAllocations';
import { useVaultV2 } from './useVaultV2';
import { useVaultV2Data } from './useVaultV2Data';
import { useVaultV2InitializationStatus } from './useVaultV2InitializationStatus';
import { formatBalance } from '@/utils/balance';

type UseVaultPageArgs = {
  vaultAddress: Address;
  chainId: SupportedNetworks;
  connectedAddress?: Address;
  enabled?: boolean;
  includeAllocationApy?: boolean;
};

/**
 * Simplified vault page hook - ONLY computes complex derived state.
 * Components should pull raw data themselves using individual hooks.
 *
 * Use this for:
 * - Complex computations requiring multiple data sources
 * - Expensive calculations (APY)
 * - Aggregated refetch functions
 *
 * DON'T use this for:
 * - Raw data (use useVaultV2Data, etc. directly)
 * - Simple 1-liner computations (do in component)
 */
export function useVaultPage({ vaultAddress, chainId, connectedAddress, enabled = true, includeAllocationApy = true }: UseVaultPageArgs) {
  // Pull only what we need for computations
  const vaultDataQuery = useVaultV2Data({ vaultAddress, chainId });
  const activeVault = enabled ? vaultAddress : undefined;
  const contract = useVaultV2({ vaultAddress: activeVault, chainId, connectedAddress, onTransactionSuccess: vaultDataQuery.refetch });
  const adapterQuery = useMorphoMarketAdapters({ vaultAddress: activeVault, chainId });
  const initializationStatus = useVaultV2InitializationStatus({
    adapterAddress: adapterQuery.primaryAdapter,
    chainId,
    vaultAddress: activeVault,
  });
  const allocationsQuery = useVaultAllocations({ vaultAddress, chainId, enabled: enabled && includeAllocationApy });
  const { refetch: refetchVaultData } = vaultDataQuery;
  const { refetch: refetchContract } = contract;
  const { refetch: refetchAdapter } = adapterQuery;
  const { refetch: refetchInitializationStatus } = initializationStatus;
  const { refetch: refetchAllocations } = allocationsQuery;
  const hasResolvedAdapterState = enabled && !adapterQuery.isLoading && !adapterQuery.error;
  const hasResolvedInitializationState = !initializationStatus.isLoading && !initializationStatus.error;
  const hasResolvedVaultState = !vaultDataQuery.isLoading && !vaultDataQuery.isError;

  // Complex derived state: isVaultInitialized (needs multiple sources)
  const isVaultInitialized = useMemo(() => {
    if (!hasResolvedAdapterState || !hasResolvedInitializationState || !hasResolvedVaultState) return false;
    if (!adapterQuery.primaryAdapter) return false;
    return vaultDataQuery.data !== null && vaultDataQuery.data !== undefined && initializationStatus.isComplete;
  }, [
    adapterQuery.primaryAdapter,
    hasResolvedAdapterState,
    hasResolvedInitializationState,
    hasResolvedVaultState,
    initializationStatus.isComplete,
    vaultDataQuery.data,
  ]);

  const needsAdapterDeployment = useMemo(
    () => hasResolvedAdapterState && !adapterQuery.primaryAdapter,
    [adapterQuery.primaryAdapter, hasResolvedAdapterState],
  );

  // Weighted average across current vault assets. Idle vault assets are part of
  // the denominator at 0% yield, matching the vault's real deployed capital.
  const vaultAPY = useMemo(() => {
    if (!includeAllocationApy || allocationsQuery.marketAllocations.length === 0) return null;

    const tokenDecimals = vaultDataQuery.data?.tokenDecimals ?? 18;
    let totalAllocated = 0;
    let weightedAPY = 0;

    for (const allocation of allocationsQuery.marketAllocations) {
      if (allocation.allocation <= 0n) continue;

      const allocated = formatBalance(allocation.allocation, tokenDecimals);
      totalAllocated += allocated;
      weightedAPY += allocated * (allocation.market.state.supplyApy ?? 0);
    }

    const totalVaultAssets = contract.totalAssets > 0n ? formatBalance(contract.totalAssets, tokenDecimals) : 0;
    const denominator = Math.max(totalVaultAssets, totalAllocated);
    if (denominator === 0) return null;
    return weightedAPY / denominator;
  }, [includeAllocationApy, allocationsQuery.marketAllocations, contract.totalAssets, vaultDataQuery.data?.tokenDecimals]);

  // Complex derived state: needsInitialization
  const needsInitialization = useMemo(() => {
    const isLoading = vaultDataQuery.isLoading || contract.isLoading || adapterQuery.isLoading || initializationStatus.isLoading;
    if (isLoading) return false;
    if (!hasResolvedAdapterState || !hasResolvedInitializationState || !hasResolvedVaultState) return false;
    if (isVaultInitialized) return false;
    return true;
  }, [
    vaultDataQuery.isLoading,
    contract.isLoading,
    adapterQuery.isLoading,
    hasResolvedAdapterState,
    hasResolvedInitializationState,
    hasResolvedVaultState,
    initializationStatus.isLoading,
    isVaultInitialized,
  ]);

  // Aggregated refetch function (convenience)
  const refetchAll = useCallback(() => {
    if (!enabled) return;
    void refetchVaultData();
    void refetchContract();
    void refetchAdapter();
    void refetchInitializationStatus();
    if (includeAllocationApy) void refetchAllocations();
  }, [enabled, includeAllocationApy, refetchVaultData, refetchContract, refetchAdapter, refetchInitializationStatus, refetchAllocations]);

  // Return ONLY computed/derived state - no raw data!
  return {
    // Complex computed state
    isVaultInitialized,
    needsAdapterDeployment,
    needsInitialization,
    missingInitializationRequirements: initializationStatus.missingRequirements,
    vaultAPY,
    vault24hEarnings: null,
    isAPYLoading: allocationsQuery.loading,

    // Aggregated utilities
    refetchAll,
  };
}

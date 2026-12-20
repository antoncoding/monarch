import { addresses, MarketParams } from '@morpho-org/blue-sdk';
import { type Address, type PublicClient, isHex, size } from 'viem';
import morphoAbi from '@/abis/morpho';
import { morphoIrmAbi } from '@/abis/morpho-irm';
import type { MonarchMarketRow } from '@/data-sources/monarch-api/markets';
import { getMorphoAddress } from '@/utils/morpho';
import type { SupportedNetworks } from '@/utils/networks';
import { getAnalyticsClient } from '@/utils/rpc';

// Read the raw totals and stored rate at the same block. Their common lastUpdate
// is the starting point for the same SDK accrual used by the registry.
export async function fetchRpcMarketRow(
  uniqueKey: string,
  network: SupportedNetworks,
  customRpcUrl: string | undefined,
  signal: AbortSignal,
  publicClient?: PublicClient,
): Promise<MonarchMarketRow | null> {
  const adaptiveIrm = addresses[network]?.adaptiveCurveIrm;
  if (!adaptiveIrm) throw new Error('AdaptiveCurveIRM deployment unavailable');
  if (!isHex(uniqueKey, { strict: true }) || size(uniqueKey) !== 32) throw new Error('Invalid market ID');
  const args = [uniqueKey] as const;
  const morpho = { address: getMorphoAddress(network) as Address, abi: morphoAbi, args };
  const client = publicClient ?? getAnalyticsClient(network, customRpcUrl, signal);
  const [params, state, rateAtTarget] = await client.multicall({
    contracts: [
      { ...morpho, functionName: 'idToMarketParams' },
      { ...morpho, functionName: 'market' },
      { address: adaptiveIrm, abi: morphoIrmAbi, functionName: 'rateAtTarget', args },
    ],
    allowFailure: false,
  });
  const [loanToken, collateralToken, oracle, irm, lltv] = params;
  const [totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee] = state;
  if (lastUpdate === 0n) return null;
  const marketId = uniqueKey.toLowerCase();
  if (new MarketParams({ loanToken, collateralToken, oracle, irm, lltv }).id !== marketId) throw new Error('Unexpected market parameters');
  if (irm.toLowerCase() !== adaptiveIrm.toLowerCase() || rateAtTarget < 0n) throw new Error('Unsupported market rate model');
  return {
    chainId: network,
    marketId,
    loanToken,
    collateralToken,
    oracle,
    irm,
    lltv: String(lltv),
    totalSupplyAssets: String(totalSupplyAssets),
    totalSupplyShares: String(totalSupplyShares),
    totalBorrowAssets: String(totalBorrowAssets),
    totalBorrowShares: String(totalBorrowShares),
    lastUpdate: String(lastUpdate),
    fee: String(fee),
    rateAtTarget: String(rateAtTarget),
  };
}

import { addresses, Market as BlueMarket, MarketParams } from '@morpho-org/blue-sdk';
import { type Address, type PublicClient, isHex, size } from 'viem';
import morphoAbi from '@/abis/morpho';
import { morphoIrmAbi } from '@/abis/morpho-irm';
import type { MonarchMarketRow } from '@/data-sources/monarch-api/markets';
import { getMarketBalanceState, getMarketSpotState } from '@/utils/market-spot-rates';
import { getBlueMarketParams, getMorphoAddress } from '@/utils/morpho';
import type { SupportedNetworks } from '@/utils/networks';
import type { Market } from '@/utils/types';
import { getAnalyticsClient, POSITION_MULTICALL_BYTES } from '@/utils/rpc';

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

// Pair each balance with its IRM read. Both calls use 36 bytes, so a batch
// boundary never separates two halves of a quote, even for large USDC lists.
export async function fetchMarketBalances(
  marketIds: string[],
  network: SupportedNetworks,
  client: PublicClient,
  blockNumber?: number,
  withRates = false,
) {
  const adaptiveIrm = withRates ? addresses[network]?.adaptiveCurveIrm : undefined;
  const address = getMorphoAddress(network) as Address;
  const contracts = marketIds.flatMap((id) => {
    const args = [id as Address] as const;
    const market = { address, abi: morphoAbi, functionName: 'market', args } as const;
    if (!adaptiveIrm) return [market];
    return [market, { address: adaptiveIrm, abi: morphoIrmAbi, functionName: 'rateAtTarget', args } as const];
  });
  const results = await client.multicall({
    contracts,
    allowFailure: true,
    blockNumber: blockNumber === undefined ? undefined : BigInt(blockNumber),
    batchSize: adaptiveIrm ? 100 * 72 : POSITION_MULTICALL_BYTES,
  });

  return marketIds.map((_, i) => {
    const index = adaptiveIrm ? 2 * i : i;
    const totals = results[index]?.result;
    if (!totals || typeof totals === 'bigint') return null;
    const [totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee] = totals;
    const rate = adaptiveIrm && results[index + 1]?.result;
    const rateAtTarget = typeof rate === 'bigint' && rate >= 0n ? rate : undefined;
    return { totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee, rateAtTarget };
  });
}

export type MarketBalances = NonNullable<Awaited<ReturnType<typeof fetchMarketBalances>>[number]>;

export function getLiveMarketQuote(market: Market, balances: MarketBalances) {
  const chainId = market.morphoBlue.chain.id;
  if (balances.lastUpdate === 0n || (market.state.projectedRateAtTarget != null && Number(balances.lastUpdate) < market.state.timestamp))
    return;
  try {
    const params = getBlueMarketParams(market);
    if (params.id !== market.uniqueKey.toLowerCase()) return;
    const snapshot = new BlueMarket({ params, ...balances });
    // Other models still have valid totals. Leave their provider rates and quote time intact.
    if (market.irmAddress.toLowerCase() !== addresses[chainId]?.adaptiveCurveIrm?.toLowerCase()) {
      return { ...getMarketBalanceState(snapshot), utilization: Number(snapshot.utilization) / 1e18 };
    }
    if (balances.rateAtTarget === undefined) return;
    return getMarketSpotState(snapshot);
  } catch {
    // A malformed row must not discard other markets or hide a wallet balance.
    return;
  }
}

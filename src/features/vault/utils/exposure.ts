import { formatUnits, type Address } from 'viem';
import type { MidnightMarket, MidnightPosition } from '@/data-sources/morpho-api/midnight';
import type { VaultGovernanceData } from '@/data-sources/morpho-api/vault-governance';
import type { VaultOverviewAdapter } from '@/data-sources/morpho-api/vault-overview';
import { getSlicedAddress } from '@/utils/address';

export type VaultAsset = { address: Address; decimals: number; symbol: string };
export type AllocationKind = 'Blue' | 'Midnight' | 'Other adapters' | 'Idle';

// Display only. Deposit and withdrawal still require the vault's own asset lookup.
export function resolveVaultDisplayAsset({
  assetAddress,
  token,
  morphoAsset,
  pending,
}: {
  assetAddress?: Address;
  token?: Pick<VaultAsset, 'symbol' | 'decimals'> | null;
  morphoAsset?: VaultGovernanceData['asset'];
  pending: boolean;
}) {
  if (assetAddress && token) {
    return { asset: { address: assetAddress, symbol: token.symbol, decimals: token.decimals }, loading: false };
  }
  if (morphoAsset && (!assetAddress || morphoAsset.address === assetAddress.toLowerCase())) {
    return { asset: { ...morphoAsset, symbol: morphoAsset.symbol || getSlicedAddress(morphoAsset.address) }, loading: false };
  }
  return { asset: undefined, loading: pending };
}

export function adapterKind(adapter: Pick<VaultOverviewAdapter, 'kind' | 'target'>): Exclude<AllocationKind, 'Idle'> {
  if (adapter.kind === 'midnight' && adapter.target === 'midnight') return 'Midnight';
  if (adapter.target === 'blue_market') return 'Blue';
  return 'Other adapters';
}

// Caps can overlap. Only the adapter's real assets count toward the current mix.
// Midnight face value and a residual after subtracting Blue are not idle assets.
export function allocationMix(adapters: VaultOverviewAdapter[], idle: bigint | undefined) {
  const groups = new Map<AllocationKind, bigint | null>();
  for (const adapter of adapters) {
    const kind = adapterKind(adapter);
    const previous = groups.get(kind);
    groups.set(kind, previous === null || adapter.realAssets === null ? null : (previous ?? 0n) + adapter.realAssets);
  }
  groups.set('Idle', idle ?? null);
  const order: AllocationKind[] = ['Blue', 'Midnight', 'Other adapters', 'Idle'];
  return order.flatMap((kind) => (groups.has(kind) ? [{ kind, value: groups.get(kind) ?? null }] : []));
}

export function formatAssets(amount: bigint | undefined | null, asset?: VaultAsset, compact = false) {
  if (amount == null || !asset) return '-';
  return `${formatAssetValue(amount, asset.decimals, compact ? 'compact' : 'standard')} ${asset.symbol}`;
}

export function formatAssetValue(amount: bigint, decimals: number, format: 'compact' | 'standard' | 'column') {
  const value = Number(formatUnits(amount, decimals));
  return value > 0 && value < 0.01
    ? '<0.01'
    : value.toLocaleString('en-US', {
        notation: format === 'compact' && value >= 10_000 ? 'compact' : 'standard',
        minimumFractionDigits: format === 'column' ? Math.min(2, decimals) : 0,
        maximumFractionDigits: 2,
      });
}

// Both tables use current vault assets as the common scale. Do not infer a
// Midnight present value from its face amount or from other visible positions.
export function percentOfAssets(amount: bigint | null, total?: bigint) {
  if (amount === null || total == null || total <= 0n) return null;
  return (Number(amount) / Number(total)) * 100;
}

export function percentage(amount: bigint | null, total?: bigint) {
  const percent = percentOfAssets(amount, total);
  if (percent === null) return '-';
  return percent > 0 && percent < 0.01 ? '<0.01%' : `${percent.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
}

export function activeVaultCredit(positions: MidnightPosition[], assetAddress: string) {
  if (positions.some((p) => p.loanToken !== assetAddress.toLowerCase() || p.debt > 0n || p.type !== 'lend')) {
    throw new Error('Unexpected asset or position type for this Midnight adapter');
  }
  return positions.filter((p) => p.credit > 0n).sort((a, b) => a.maturity - b.maturity || a.marketId.localeCompare(b.marketId));
}

export function matchesMarket(p: MidnightPosition, market: MidnightMarket) {
  return (
    market.marketId === p.marketId &&
    market.chainId === p.chainId &&
    market.loanToken === p.loanToken &&
    market.maturity === p.maturity &&
    market.marketFamilyId === p.marketFamilyId
  );
}

// Morpho's fixed-price contracts for loan-token collateral on supported chains.
// https://api.morpho.org/v0/midnight/mempool/rules?types=loan_collateral&limit=100
// Only label known deployments. Unlisted markets may use other pricing rules.
const loanCollateralOracles: Partial<Record<number, Address>> = {
  1: '0x8d1a84515b54c58bac3b18315b6b1f17da5cf6ca',
  10: '0x14bd0c82ff2c7c06501cc7289eed96d93ecb2d92',
  130: '0x0d608af44011fc05cf1dfdcf83ecb2fe212dfb9e',
  137: '0x4fea1214d578dc8bce44aa44867618b2a5f80e8f',
  143: '0x6a99cc46825a724b41f8e5656935929fa0a2cb2c',
  4663: '0xf822fa27eb9dfd53e49da8cc7fcfe84247641460',
  8453: '0x4429112b3c00b40cf295db81cfcde39d7d5adc1d',
  42161: '0x0fc9450fbf1b5bbc231e45d9a8b52a21f3bef699',
  747474: '0x0640b0736c3b30d5edaf5084cc67acd46a432c49',
};

export function isFixedLoanCollateral(market: Pick<MidnightMarket, 'loanToken' | 'chainId'>, item: MidnightMarket['collaterals'][number]) {
  return (
    item.token.toLowerCase() === market.loanToken.toLowerCase() &&
    item.lltv === 980000000000000000n &&
    item.oracle.toLowerCase() === loanCollateralOracles[market.chainId]
  );
}

// The standard two-token market accepts the loan asset for market making.
// Match the complete configuration, independent of the API's collateral order.
// A sole collateral or a custom configuration must remain in the summary.
export function midnightCollateralDisplay(market: MidnightMarket) {
  const { collaterals, loanToken } = market;
  if (collaterals.length === 2) {
    const auxiliary = collaterals.find((c) => isFixedLoanCollateral(market, c) && c.liquidationCursor === 300000000000000000n);
    const primary = collaterals.find((c) => c.token.toLowerCase() !== loanToken.toLowerCase());
    if (primary && auxiliary) return { summary: [primary], auxiliary };
  }
  return { summary: collaterals, auxiliary: undefined };
}

import { type Address, type Hex, keccak256 } from 'viem';
import { z } from 'zod';
import { parseCapIdParams } from '@/utils/morpho';
import type { SupportedNetworks } from '@/utils/networks';
import { morphoReadApiFetcher } from './fetchers';

const address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((value) => value.toLowerCase() as Address);
const amount = z
  .string()
  .regex(/^\d{1,78}$/)
  .transform(BigInt);
const identity = z.object({ chain_id: z.number().int().positive(), last_indexed_block: amount });
const cap = z.object({ absolute_cap: amount, relative_cap_wad: amount, allocated_assets: amount });
const adapterCap = cap.extend({ cap_type: z.literal('adapter'), real_assets: amount.nullable() });
const marketCap = cap.extend({
  cap_type: z.literal('market_v1'),
  cap_data: z.string().regex(/^0x([0-9a-fA-F]{2})*$/),
  market_id: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/)
    .transform((id) => id.toLowerCase() as Hex),
  expected_supply_assets: amount.nullable(),
});
const adapter = z.object({
  adapter_address: address,
  adapter_kind: z.string().min(1),
  target: z.object({ type: z.string().min(1) }),
  // An unrelated cap (e.g. on a collateral) must not hide funded adapters.
  // Still validate every cap used in the balances below.
  caps: z.array(z.object({ cap_type: z.string().min(1) }).passthrough()).transform((items) =>
    items
      .map((item) => {
        if (item.cap_type === 'adapter') return adapterCap.parse(item);
        if (item.cap_type === 'market_v1') return marketCap.parse(item);
        return null;
      })
      .filter((item) => item !== null),
  ),
});
const allocations = z.object({ data: identity.extend({ vault_address: address, allocations: z.array(adapter) }) });
const state = z.object({
  data: identity.extend({
    address,
    total_assets: amount,
    allocated_assets: amount,
    idle_assets: amount,
    withdrawable_assets: amount,
    share_price_ray: amount.nullable(),
  }),
});

function readMarket(row: z.infer<typeof marketCap>, adapterAddress: Address) {
  const decoded = parseCapIdParams(row.cap_data);
  const params =
    decoded.adapterAddress?.toLowerCase() === adapterAddress && decoded.marketId === row.market_id ? decoded.marketParams : undefined;
  // A newly supplied market can appear before the accrual snapshot catches up.
  // Only a positive recorded allocation is useful as an estimate in that case.
  const isEstimated = !row.expected_supply_assets && row.allocated_assets > 0n;
  return {
    marketId: row.market_id,
    capId: params ? keccak256(row.cap_data as Hex) : undefined,
    expectedSupplyAssets: row.expected_supply_assets,
    allocatedAssets: row.allocated_assets,
    supplyAssets: isEstimated ? row.allocated_assets : row.expected_supply_assets,
    isEstimated,
    collateralAddress: params?.collateralToken,
    oracleAddress: params?.oracle,
    lltv: params?.lltv,
    absoluteCap: row.absolute_cap,
    relativeCapWad: row.relative_cap_wad,
  };
}

function readAdapter(row: z.infer<typeof adapter>) {
  // Market and collateral caps overlap the adapter-wide balance. Only
  // real_assets on the adapter cap represents its contribution to the vault.
  const adapterCaps = row.caps.filter((item) => item.cap_type === 'adapter');
  if (adapterCaps.length > 1) throw new Error('Duplicate vault adapter cap');
  const totals = adapterCaps.at(0);
  const markets = row.caps.flatMap((item) => (item.cap_type === 'market_v1' ? [readMarket(item, row.adapter_address)] : []));
  if (new Set(markets.map((market) => market.marketId)).size !== markets.length) throw new Error('Duplicate vault market cap');
  return {
    address: row.adapter_address,
    kind: row.adapter_kind,
    target: row.target.type,
    realAssets: totals?.real_assets ?? null,
    allocatedAssets: totals?.allocated_assets ?? null,
    absoluteCap: totals?.absolute_cap ?? null,
    relativeCapWad: totals?.relative_cap_wad ?? null,
    markets,
  };
}

export async function fetchVaultOverviewAllocations(chainId: SupportedNetworks, vaultAddress: Address, signal?: AbortSignal) {
  const vault = address.parse(vaultAddress);
  const response = await morphoReadApiFetcher(`/v0/vaults-v2/${chainId}:${vault}/allocations`, undefined, signal);
  const { data } = allocations.parse(response);
  if (data.chain_id !== chainId || data.vault_address !== vault) throw new Error('Mismatched vault allocations');
  const adapters = data.allocations.map(readAdapter);
  if (new Set(adapters.map((item) => item.address)).size !== adapters.length) throw new Error('Duplicate vault adapter');
  return { lastIndexedBlock: data.last_indexed_block, adapters };
}

export async function fetchVaultOverviewState(chainId: SupportedNetworks, vaultAddress: Address, signal?: AbortSignal) {
  const vault = address.parse(vaultAddress);
  const response = await morphoReadApiFetcher(`/v1/vaults-v2/${chainId}:${vault}/state`, undefined, signal);
  const { data } = state.parse(response);
  if (data.chain_id !== chainId || data.address !== vault) throw new Error('Mismatched vault state');
  return {
    lastIndexedBlock: data.last_indexed_block,
    totalAssets: data.total_assets,
    allocatedAssets: data.allocated_assets,
    idleAssets: data.idle_assets,
    withdrawableAssets: data.withdrawable_assets,
    sharePriceRay: data.share_price_ray,
  };
}

export type VaultOverviewMarket = ReturnType<typeof readMarket>;
export type VaultOverviewAdapter = ReturnType<typeof readAdapter>;
export type VaultOverviewAllocations = Awaited<ReturnType<typeof fetchVaultOverviewAllocations>>;
export type VaultOverviewState = Awaited<ReturnType<typeof fetchVaultOverviewState>>;

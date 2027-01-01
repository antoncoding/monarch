import type { Address } from 'viem';
import { z } from 'zod';
import type { SupportedNetworks } from '@/utils/networks';
import { fetchMorphoList, morphoReadApiFetcher } from './fetchers';

const address = z
  .string()
  .regex(/^0x[0-9a-f]{40}$/i)
  .transform((value) => value.toLowerCase() as Address);
const uint = z.string().regex(/^\d{1,78}$/);
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000);
const timelock = z.object({
  function_name: z.string().min(1),
  timelock_seconds: uint.transform(BigInt),
  is_abdicated: z.boolean(),
  abdicated_at_timestamp: timestamp.nullable(),
});

const metadata = z.object({
  data: z.object({
    chain_id: z.number().int().positive(),
    address,
    name: z.string().nullable(),
    symbol: z.string().nullable(),
    asset: z.object({ address, symbol: z.string().nullable(), decimals: z.number().int().min(0).max(255) }),
    management_fee_wad: uint.nullable(),
    performance_fee_wad: uint.nullable(),
    governance: z.object({ timelocks: z.array(timelock) }).nullable(),
  }),
});

const pendingAction = z.object({
  action_type: z.string().min(1),
  executable_at_timestamp: timestamp,
  submitted_transaction_hash: z.string().regex(/^0x[0-9a-f]{64}$/i),
  parameters: z.record(z.unknown()).nullable(),
});

export type VaultTimelock = z.infer<typeof timelock>;
export type VaultPendingAction = z.infer<typeof pendingAction>;

export type VaultGovernanceData = Awaited<ReturnType<typeof fetchVaultGovernance>>;

export function feeRate(wad: bigint, management: boolean) {
  return Number(management ? wad * 31_536_000n : wad) / 1e18;
}

export async function fetchVaultGovernance(chainId: SupportedNetworks, vaultAddress: Address, signal?: AbortSignal) {
  const vault = address.parse(vaultAddress);
  const { data } = metadata.parse(await morphoReadApiFetcher(`/v0/vaults-v2/${chainId}:${vault}`, undefined, signal));
  if (data.chain_id !== chainId || data.address !== vault) throw new Error('Unexpected vault in governance response');
  // The vault charges management fees per second on assets, performance fees once on interest.
  return {
    name: data.name,
    symbol: data.symbol,
    asset: data.asset,
    annualManagementFee: data.management_fee_wad === null ? null : feeRate(BigInt(data.management_fee_wad), true),
    performanceFee: data.performance_fee_wad === null ? null : feeRate(BigInt(data.performance_fee_wad), false),
    timelocks: data.governance?.timelocks ?? [],
  };
}

export async function fetchPendingVaultActions(chainId: SupportedNetworks, vaultAddress: Address, signal?: AbortSignal) {
  const path = `/v0/vaults-v2/${chainId}:${address.parse(vaultAddress)}/pending-governance-actions`;
  const rows = await fetchMorphoList(path, { limit: '100' }, signal);
  return rows.map((row) => pendingAction.parse(row)).sort((a, b) => a.executable_at_timestamp - b.executable_at_timestamp);
}

import { isAddress, isHex, parseAbi, type Address, type Hex } from 'viem';
import { publicAllocatorAbi } from '@/abis/public-allocator';
import { getClient } from '@/utils/rpc';
import { supportsMorphoApi } from '@/config/dataSources';
import { publicAllocatorVaultsQuery } from '@/graphql/public-allocator-query';
import { PUBLIC_ALLOCATOR_ADDRESSES } from '@/constants/public-allocator';
import type { SupportedNetworks } from '@/utils/networks';
import { morphoGraphqlFetcher } from './fetchers';
import type { VaultAllocation } from './vault-allocations';

const vaultRolesAbi = parseAbi(['function isAllocator(address account) view returns (bool)']);

type Vault = {
  address: Address;
  name: string;
  symbol: string;
  asset: { address: string; symbol: string; decimals: number };
  state: { totalAssets: string; allocation: VaultAllocation[] };
};

export type PublicAllocatorVault = Vault & {
  feeBigInt: bigint;
  flowCapsByMarket: Map<string, { maxIn: bigint; maxOut: bigint }>;
};

type PublicAllocatorVaultsApiResponse = { data: { vaults: { items: (Vault | null)[] } } };

// The old allocator and cap fields were removed from GraphQL. Verify the
// V1 role and fee onchain, then read caps only for authorized vaults.
export async function fetchPublicAllocatorVaults(
  addresses: string[],
  chainId: SupportedNetworks,
  customRpcUrl?: string,
): Promise<PublicAllocatorVault[]> {
  const allocator = PUBLIC_ALLOCATOR_ADDRESSES[chainId];
  if (!allocator || !supportsMorphoApi(chainId) || !addresses.length) return [];
  const requested = new Set(addresses.map((address) => address.toLowerCase()));
  const response = await morphoGraphqlFetcher<PublicAllocatorVaultsApiResponse>(publicAllocatorVaultsQuery, {
    addresses: [...requested],
    chainId: [chainId],
  });
  if (response === null) return [];
  const items = response.data.vaults?.items;
  if (!Array.isArray(items)) throw new Error('Public allocator vaults unavailable');
  const vaults = items.filter((v): v is Vault =>
    Boolean(
      v?.asset &&
        isAddress(v.address) &&
        requested.has(v.address.toLowerCase()) &&
        Array.isArray(v.state?.allocation) &&
        v.state.allocation.every((a) => isHex(a?.market?.uniqueKey) && a.market.uniqueKey.length === 66),
    ),
  );
  if (!vaults.length) return [];

  const client = getClient(chainId, customRpcUrl);
  const roles = await client.multicall({
    contracts: vaults.map(({ address }) => ({
      address,
      abi: vaultRolesAbi,
      functionName: 'isAllocator' as const,
      args: [allocator] as const,
    })),
    allowFailure: false,
    batchSize: 4096,
  });
  const authorized = vaults.filter((_, i) => roles[i] === true);
  if (!authorized.length) return [];
  const fees = await client.multicall({
    contracts: authorized.map(({ address }) => ({
      address: allocator,
      abi: publicAllocatorAbi,
      functionName: 'fee' as const,
      args: [address] as const,
    })),
    allowFailure: false,
    batchSize: 4096,
  });
  const caps = await client.multicall({
    contracts: authorized.flatMap((vault) =>
      vault.state.allocation.map(({ market }) => ({
        address: allocator,
        abi: publicAllocatorAbi,
        functionName: 'flowCaps' as const,
        args: [vault.address, market.uniqueKey as Hex] as const,
      })),
    ),
    allowFailure: false,
    batchSize: 8192,
  });
  let index = 0;
  return authorized.map((vault, i) => {
    const flowCapsByMarket: PublicAllocatorVault['flowCapsByMarket'] = new Map();
    for (const { market } of vault.state.allocation) {
      const [maxIn, maxOut] = caps[index++];
      flowCapsByMarket.set(market.uniqueKey, { maxIn, maxOut });
    }
    return { ...vault, feeBigInt: fees[i], flowCapsByMarket };
  });
}

import { maxUint128, type Address } from 'viem';
import { vaultv2Abi } from '@/abis/vaultv2';
import { formatBalance, formatReadable } from '@/utils/balance';
import type { SupportedNetworks } from '@/utils/networks';
import type { CustomRpcUrls } from '@/stores/useCustomRpc';
import { getAnalyticsClient, getClient, POSITION_MULTICALL_BYTES } from '@/utils/rpc';

export const RELATIVE_CAP_SCALE = 1e16;

export const getVaultReadKey = (address: Address | string, networkId: SupportedNetworks) => `${address.toLowerCase()}-${networkId}`;

/**
 * Calculate allocation percentage relative to total
 */
export function calculateAllocationPercent(amount: bigint, total: bigint): string {
  if (total === 0n) return '0.00';
  const percent = (Number(amount) / Number(total)) * 100;
  return percent.toFixed(2);
}

export function parseRelativeCap(cap: string): number | undefined {
  try {
    return Number(BigInt(cap)) / RELATIVE_CAP_SCALE;
  } catch (_error) {
    return undefined;
  }
}

export function formatVaultAbsoluteCap(cap: string, tokenDecimals: number, tokenSymbol: string): string {
  if (!cap) return 'No absolute cap';

  try {
    const capValue = BigInt(cap);
    if (capValue === 0n || capValue >= maxUint128) return 'No absolute cap';

    const formattedCap = formatReadable(formatBalance(capValue, tokenDecimals).toString());
    return `${formattedCap} ${tokenSymbol}`;
  } catch (_error) {
    return 'No absolute cap';
  }
}

export function hasPositiveVaultCap(cap: { relativeCap: string; absoluteCap: string }): boolean {
  try {
    return BigInt(cap.relativeCap) > 0n || BigInt(cap.absoluteCap) > 0n;
  } catch (_error) {
    return false;
  }
}

const groupVaultsByNetwork = (vaults: { address: Address; networkId: SupportedNetworks }[]): Record<SupportedNetworks, Address[]> => {
  return vaults.reduce(
    (acc, vault) => {
      if (!acc[vault.networkId]) {
        acc[vault.networkId] = [];
      }
      acc[vault.networkId].push(vault.address);
      return acc;
    },
    {} as Record<SupportedNetworks, Address[]>,
  );
};

/**
 * Batch fetch user's vault shares and convert to redeemable assets
 * @param vaults - Array of vaults with address and networkId
 * @param userAddress - User's address
 * @returns Map of vault address to redeemable assets (previewRedeem result)
 */
export async function fetchUserVaultShares(
  vaults: { address: Address; networkId: SupportedNetworks }[],
  userAddress: Address,
  customRpcUrls: CustomRpcUrls = {},
  signal?: AbortSignal,
  onUnavailable?: (key: string, error: unknown) => void,
): Promise<Map<string, bigint>> {
  const results = new Map<string, bigint>();
  await Promise.all(
    Object.entries(groupVaultsByNetwork(vaults)).map(async ([chainId, addresses]) => {
      const networkId = Number(chainId) as SupportedNetworks;
      const url = customRpcUrls[networkId];
      const client = signal ? getAnalyticsClient(networkId, url, signal) : getClient(networkId, url);
      const key = (address: Address) => getVaultReadKey(address, networkId);
      const unavailable = (address: Address, error: unknown) => {
        signal?.throwIfAborted();
        if (!onUnavailable) throw error;
        onUnavailable(key(address), error);
      };

      // Keep every successful result, including a confirmed exit, even when a
      // sibling vault reverts or another chain is offline.
      const shares = await client.multicall({
        batchSize: POSITION_MULTICALL_BYTES,
        contracts: addresses.map((address) => ({ address, abi: vaultv2Abi, functionName: 'balanceOf', args: [userAddress] }) as const),
        allowFailure: true,
      });
      signal?.throwIfAborted();
      const heldVaults = addresses.flatMap((address, index) => {
        const read = shares[index];
        if (read.status === 'failure') unavailable(address, read.error);
        else if (read.result > 0n) return [{ address, shares: read.result }];
        else results.set(key(address), 0n);
        return [];
      });
      if (heldVaults.length === 0) return;
      const assets = await client.multicall({
        batchSize: POSITION_MULTICALL_BYTES,
        contracts: heldVaults.map(
          ({ address, shares: balance }) => ({ address, abi: vaultv2Abi, functionName: 'previewRedeem', args: [balance] }) as const,
        ),
        allowFailure: true,
      });
      signal?.throwIfAborted();
      for (const [index, { address }] of heldVaults.entries()) {
        const read = assets[index];
        if (read.status === 'failure') unavailable(address, read.error);
        else results.set(key(address), read.result);
      }
    }),
  );
  return results;
}

export async function fetchVaultTotalAssets(
  vaults: { address: Address; networkId: SupportedNetworks }[],
  customRpcUrls: CustomRpcUrls = {},
): Promise<Map<string, bigint>> {
  const vaultsByNetwork = groupVaultsByNetwork(vaults);
  const results = new Map<string, bigint>();

  await Promise.all(
    Object.entries(vaultsByNetwork).map(async ([networkIdStr, vaultAddresses]) => {
      const networkId = Number(networkIdStr) as SupportedNetworks;
      const client = getClient(networkId, customRpcUrls[networkId]);

      try {
        const totalAssetsResults = await client.multicall({
          contracts: vaultAddresses.map((vaultAddress) => ({
            address: vaultAddress,
            abi: vaultv2Abi,
            functionName: 'totalAssets' as const,
            args: [],
          })),
          allowFailure: true,
        });

        vaultAddresses.forEach((vaultAddress, index) => {
          const result = totalAssetsResults[index];
          if (result.status === 'success' && typeof result.result === 'bigint') {
            results.set(getVaultReadKey(vaultAddress, networkId), result.result);
          }
        });
      } catch (error) {
        console.error(`Failed to fetch vault total assets for network ${networkId}:`, error);
      }
    }),
  );

  return results;
}

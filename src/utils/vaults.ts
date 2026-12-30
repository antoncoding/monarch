import { type TrustedVault, getVaultKey } from '@/constants/vaults/known_vaults';
import type { ListedVaultV2, MorphoVault, MorphoVaultCurator } from '@/data-sources/morpho-api/vaults';
import type { MarketV2SupplyingVault } from '@/data-sources/monarch-api/vaults';
import type { Market } from '@/utils/types';

export function getTrustedVaultImageSrc(src?: string) {
  if (!src) return undefined;
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:' || url.host !== 'cdn.morpho.org' || url.username || url.password) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function getMonarchVaultHref(chainId: number, address: string): string {
  return `/vault/${chainId}/${address}`;
}

export function morphoVaultToTrustedVault(vault: MorphoVault): TrustedVault {
  return {
    address: vault.address as `0x${string}`,
    chainId: vault.chainId,
    name: vault.name,
    asset: vault.assetAddress as `0x${string}`,
    metadataImage: vault.metadataImage,
    version: 'v1',
  };
}

// Membership comes exclusively from Morpho's current directories. Logo
// snapshots and previously saved personal selections never add vaults.
export function buildListedVaultMap(v1: MorphoVault[], v2: ListedVaultV2[], curators?: Map<string, MorphoVaultCurator | null>) {
  const listed = new Map<string, TrustedVault>();
  for (const vault of v1) {
    listed.set(getVaultKey(vault.address, vault.chainId), morphoVaultToTrustedVault(vault));
  }
  for (const { chain_id: chainId, vault_address: address, asset_address: asset, name, symbol, curator } of v2) {
    const profile = curator ? curators?.get(getVaultKey(curator, chainId)) : undefined;
    listed.set(getVaultKey(address, chainId), {
      address: address as TrustedVault['address'],
      asset: asset as TrustedVault['asset'],
      chainId,
      name: name?.trim() || symbol?.trim() || `${address.slice(0, 6)}…${address.slice(-4)}`,
      metadataImage: profile?.image,
      version: 'v2',
    });
  }
  return listed;
}

export function getTrustedVaultsForMarket(
  market: Market,
  listed: Map<string, TrustedVault>,
  v2Positions: MarketV2SupplyingVault[] = [],
): TrustedVault[] {
  const chainId = market.morphoBlue.chain.id;
  const matches = new Set<TrustedVault>();
  for (const supplier of market.supplyingVaults ?? []) {
    const vault = listed.get(getVaultKey(supplier.address, chainId));
    if (vault?.version === 'v1') matches.add(vault);
  }
  for (const position of v2Positions) {
    if (position.chainId !== chainId || position.marketId.toLowerCase() !== market.uniqueKey.toLowerCase()) continue;
    const vault = listed.get(getVaultKey(position.vaultAddress, chainId));
    if (vault?.version === 'v2') matches.add(vault);
  }
  return [...matches].sort((a, b) => a.name.localeCompare(b.name));
}

export function formatVaultAdapterType(adapterType?: string): string {
  const trimmedAdapterType = adapterType?.trim();
  if (!trimmedAdapterType) {
    return 'Vault adapter';
  }

  return trimmedAdapterType.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\bV\s+(\d+)\b/g, 'V$1');
}

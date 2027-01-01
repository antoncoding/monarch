import { MORPHO_API_SUPPORTED_NETWORKS, supportsMorphoApiChainId } from '@/config/dataSources';
import { allVaultsQuery, vaultV2MetadataQuery } from '@/graphql/vault-queries';
import { z } from 'zod';
import { getVaultKey } from '@/constants/vaults/known_vaults';
import { morphoGraphqlFetcher, fetchMorphoList } from './fetchers';

export type VaultAddressByNetwork = {
  address: string;
  chainId?: number;
  networkId?: number;
};

// Constants for Morpho listed vault fetching
const MORPHO_SUPPORTED_CHAIN_IDS = MORPHO_API_SUPPORTED_NETWORKS;
const MAX_VAULTS_PAGE_SIZE = 500;
const MAX_VAULT_V2_METADATA_PAGE_SIZE = 500;
const MAX_VAULT_FILTER_ADDRESSES = 100;

// Type for vault from Morpho API
export type MorphoVault = {
  marketIds: string[] | null;
  address: string;
  chainId: number;
  name: string;
  totalAssets: string;
  assetAddress: string;
  assetSymbol: string;
  metadataDescription?: string;
  metadataImage?: string;
};

export type MorphoVaultCurator = {
  name: string;
  image?: string;
};

export type MorphoVaultV2Metadata = {
  address: string;
  assetAddress: string;
  assetSymbol: string;
  chainId: number;
  curator?: MorphoVaultCurator;
  listed: boolean;
  metadataDescription?: string;
  metadataImage?: string;
  name: string;
  symbol: string;
};

// API response types
type ApiVault = {
  address: string;
  chain?: {
    id: number;
  } | null;
  name: string;
  metadata?: {
    description?: string | null;
  } | null;
  state?: {
    curators?: ({ image?: string | null } | null)[] | null;
    allocation?: ({ market?: { marketId?: string } | null } | null)[] | null;
    totalAssets: string;
  } | null;
  asset?: {
    address: string;
    symbol: string;
  } | null;
};

type AllVaultsApiResponse = {
  data?: {
    vaults?: {
      items?: (ApiVault | null)[];
      pageInfo?: {
        countTotal: number;
      };
    };
  };
  errors?: { message: string }[];
};

type ApiVaultV2 = {
  address: string;
  curator: { address: string };
  curators: {
    items:
      | {
          name: string;
          image: string | null;
          addresses: { address: string; chainId?: number }[];
        }[]
      | null;
  };
  asset?: {
    address: string;
    symbol: string;
  } | null;
  chain?: {
    id: number;
  } | null;
  listed: boolean;
  metadata?: {
    description?: string | null;
    image?: string | null;
  } | null;
  name: string;
  symbol: string;
};

type VaultV2MetadataApiResponse = {
  data?: {
    vaultV2s?: {
      items?: (ApiVaultV2 | null)[];
    };
  };
  errors?: { message: string }[];
};

const getVaultNetworkId = (vault: VaultAddressByNetwork) => vault.chainId ?? vault.networkId;
const getSupportedVaultNetworkId = (vault: VaultAddressByNetwork) => {
  const chainId = getVaultNetworkId(vault);
  return chainId != null && supportsMorphoApiChainId(chainId) ? chainId : null;
};
const getVaultRequestKey = (vault: VaultAddressByNetwork) => {
  const chainId = getSupportedVaultNetworkId(vault);
  return chainId ? `${chainId}:${vault.address.toLowerCase()}` : null;
};

/**
 * Transforms API vault response to internal MorphoVault format
 */
function transformVault(apiVault: ApiVault | null): MorphoVault | null {
  if (!apiVault?.chain || !apiVault.state || !apiVault.asset) {
    return null;
  }

  // V1 publishes branding on the vault's curator list, not its asset.
  const curators = apiVault.state.curators;
  return {
    address: apiVault.address,
    chainId: apiVault.chain.id,
    name: apiVault.name,
    totalAssets: apiVault.state.totalAssets,
    marketIds: apiVault.state.allocation?.flatMap((entry) => (entry?.market?.marketId ? [entry.market.marketId] : [])) ?? null,
    assetAddress: apiVault.asset.address,
    assetSymbol: apiVault.asset.symbol,
    metadataDescription: apiVault.metadata?.description ?? undefined,
    metadataImage: curators?.length === 1 ? (curators[0]?.image ?? undefined) : undefined,
  };
}

function transformVaultV2Metadata(apiVault: ApiVaultV2 | null): MorphoVaultV2Metadata | null {
  if (!apiVault?.chain || !apiVault.asset) {
    return null;
  }

  const curatorAddress = apiVault.curator?.address.toLowerCase();
  const chainId = apiVault.chain.id;
  // When the API omits curator chain IDs, require an unambiguous match within the vault.
  const matchingCurators = apiVault.curators?.items?.filter((candidate) =>
    candidate.addresses.some((account) => (account.chainId ?? chainId) === chainId && account.address.toLowerCase() === curatorAddress),
  );
  const curator = matchingCurators?.length === 1 ? matchingCurators[0] : undefined;

  return {
    address: apiVault.address,
    assetAddress: apiVault.asset.address,
    assetSymbol: apiVault.asset.symbol,
    chainId,
    curator: curator ? { name: curator.name, image: curator.image ?? undefined } : undefined,
    listed: apiVault.listed,
    metadataDescription: apiVault.metadata?.description ?? undefined,
    metadataImage: apiVault.metadata?.image ?? undefined,
    name: apiVault.name,
    symbol: apiVault.symbol,
  };
}

/**
 * Fetches listed vaults from Morpho API across supported chains
 *
 * @returns Array of MorphoVault
 */
export const fetchAllMorphoVaults = async (signal?: AbortSignal): Promise<MorphoVault[]> => {
  const vaults: MorphoVault[] = [];

  for (let skip = 0; ; skip += MAX_VAULTS_PAGE_SIZE) {
    const response = await morphoGraphqlFetcher<AllVaultsApiResponse>(
      allVaultsQuery,
      {
        first: MAX_VAULTS_PAGE_SIZE,
        skip,
        where: {
          listed: true,
          chainId_in: MORPHO_SUPPORTED_CHAIN_IDS,
        },
      },
      { signal },
    );
    if (response === null) return vaults;

    const items = response.data?.vaults?.items;
    if (!Array.isArray(items)) {
      throw new Error('Morpho vault catalog unavailable');
    }

    for (const item of items) {
      const vault = transformVault(item);
      if (vault) {
        vaults.push(vault);
      }
    }

    const totalCount = response.data?.vaults?.pageInfo?.countTotal ?? skip + items.length;
    if (items.length === 0 || skip + items.length >= totalCount) {
      return vaults;
    }
  }
};

export const fetchMorphoVaultV2Metadata = async (
  vaults: VaultAddressByNetwork[],
  signal?: AbortSignal,
): Promise<MorphoVaultV2Metadata[]> => {
  const vaultsByKey = new Map<string, VaultAddressByNetwork>();
  for (const vault of vaults) {
    const key = getVaultRequestKey(vault);
    if (key) {
      vaultsByKey.set(key, vault);
    }
  }

  const requestedKeys = new Set(vaultsByKey.keys());
  if (requestedKeys.size === 0) {
    return [];
  }

  const uniqueVaults = Array.from(vaultsByKey.values());
  const addresses = Array.from(new Set(uniqueVaults.map((vault) => vault.address.toLowerCase())));
  const chainIds = Array.from(
    new Set(uniqueVaults.map((vault) => getSupportedVaultNetworkId(vault)).filter((chainId): chainId is number => chainId !== null)),
  );

  const metadataByKey = new Map<string, MorphoVaultV2Metadata>();

  // The address filter accepts fewer entries than the result page. Page each
  // batch independently since an address can have vaults on multiple chains.
  for (let start = 0; start < addresses.length; start += MAX_VAULT_FILTER_ADDRESSES) {
    const batch = addresses.slice(start, start + MAX_VAULT_FILTER_ADDRESSES);
    for (let skip = 0; ; skip += MAX_VAULT_V2_METADATA_PAGE_SIZE) {
      const response = await morphoGraphqlFetcher<VaultV2MetadataApiResponse>(
        vaultV2MetadataQuery,
        {
          first: MAX_VAULT_V2_METADATA_PAGE_SIZE,
          skip,
          where: {
            address_in: batch,
            chainId_in: chainIds,
          },
        },
        { signal },
      );
      if (response === null) break;

      const items = response.data?.vaultV2s?.items;
      if (!Array.isArray(items)) {
        throw new Error('Morpho V2 vault metadata is unavailable');
      }

      for (const item of items) {
        const metadata = transformVaultV2Metadata(item);
        if (!metadata) continue;

        const key = getVaultRequestKey({ address: metadata.address, chainId: metadata.chainId });
        if (key && requestedKeys.has(key)) {
          metadataByKey.set(key, metadata);
        }
      }

      if (items.length < MAX_VAULT_V2_METADATA_PAGE_SIZE) break;
    }
  }

  return Array.from(metadataByKey.values());
};

const addressSchema = z.string().regex(/^0x[0-9a-f]{40}$/i);
const listedVaultV2Schema = z.object({
  vault_address: addressSchema,
  chain_id: z.number().int(),
  asset_address: addressSchema,
  name: z.string().nullable(),
  symbol: z.string().nullable(),
  curator: addressSchema.nullable(),
});

export type ListedVaultV2 = z.infer<typeof listedVaultV2Schema>;

export async function fetchListedVaultsV2(signal?: AbortSignal): Promise<ListedVaultV2[]> {
  // This directory is already restricted to Morpho-listed V2 vaults. Reject
  // malformed pages so that a failed refresh cannot erase a good directory.
  const rows = await fetchMorphoList('/v0/vaults-v2', { limit: '1000' }, signal);
  return rows.map((row) => listedVaultV2Schema.parse(row)).filter((row) => supportsMorphoApiChainId(row.chain_id));
}

export type VaultV2PositionReference = { address: string; chainId: number; assets?: bigint };

const indexedVaultBalance = z.object({
  shares: z
    .string()
    .regex(/^\d{1,78}$/)
    .transform(BigInt),
  assets: z
    .string()
    .regex(/^\d{1,78}$/)
    .transform(BigInt),
});

const vaultPositionReferenceSchema = z.object({
  vault_address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  chain_id: z.number().int().positive(),
});

/** Discover all tracked holders, including unlisted, transferred and exited shares.
 * The REST endpoint spans supported chains in one page instead of one call per chain.
 * Live balances are still confirmed onchain by the positions query.
 */
export const fetchUserVaultV2PositionReferences = async (
  userAddress: string,
  signal?: AbortSignal,
): Promise<VaultV2PositionReference[]> => {
  const items = await fetchMorphoList(
    `/v0/vaults-v2/users/${userAddress.toLowerCase()}/positions`,
    {
      chain_ids: MORPHO_API_SUPPORTED_NETWORKS.join(','),
      active_only: 'false',
      limit: '100',
    },
    signal,
  );
  const positions = new Map<string, VaultV2PositionReference>();
  for (const item of items) {
    const parsed = vaultPositionReferenceSchema.safeParse(item);
    if (!parsed.success || !supportsMorphoApiChainId(parsed.data.chain_id)) continue;
    const { vault_address, chain_id } = parsed.data;
    const address = vault_address.toLowerCase();
    const balance = indexedVaultBalance.safeParse(item);
    // Keep the candidate for RPC even if the optional amounts are malformed.
    const position: VaultV2PositionReference = { address, chainId: chain_id };
    if (balance.success && (balance.data.shares > 0n || balance.data.assets === 0n)) {
      position.assets = balance.data.assets;
    }
    positions.set(`${chain_id}:${address}`, position);
  }
  if (items.length && !positions.size) throw new Error('Morpho vault positions unavailable');
  return Array.from(positions.values());
};

const curatorSchema = z.object({
  name: z.string().min(1),
  image_url: z.string().url().startsWith('https://').nullable(),
});
const curatorClaims = z.object({ addresses: z.array(z.unknown()) });
const curatorAddress = z.object({ chain_id: z.number().int(), curator_address: z.string().regex(/^0x[0-9a-f]{40}$/i) });

// Holdings already contain the onchain curator, including on unlisted vaults.
// The registry can associate one address with multiple profiles.
export async function fetchCurators(signal?: AbortSignal) {
  const rows = await fetchMorphoList('/v0/curators', { limit: '1000' }, signal);
  const curators = new Map<string, MorphoVaultCurator | null>();
  for (const item of rows) {
    // Even an unusable profile can make another curator's claim ambiguous.
    const claims = curatorClaims.safeParse(item);
    if (!claims.success) continue;
    const profile = curatorSchema.safeParse(item);
    const curator = profile.success ? { name: profile.data.name, image: profile.data.image_url ?? undefined } : null;
    for (const address of claims.data.addresses) {
      const entry = curatorAddress.safeParse(address);
      if (!entry.success || !supportsMorphoApiChainId(entry.data.chain_id)) continue;
      const key = getVaultKey(entry.data.curator_address, entry.data.chain_id);
      const previous = curators.get(key);
      curators.set(key, previous === undefined || previous === curator ? curator : null);
    }
  }
  if (rows.length && !curators.size) throw new Error('Morpho curator registry unavailable');
  return curators;
}

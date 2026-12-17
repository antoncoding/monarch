import { MORPHO_API_SUPPORTED_NETWORKS, supportsMorphoApiChainId } from '@/config/dataSources';
import { allVaultsQuery, vaultApysQuery, vaultV2MetadataQuery } from '@/graphql/vault-queries';
import { z } from 'zod';
import { morphoGraphqlFetcher, morphoReadApiFetcher } from './fetchers';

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
    allocation?: ({ market?: { marketId?: string } | null } | null)[] | null;
    apy?: number | null;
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

type VaultApysApiResponse = {
  data?: {
    vaults?: {
      items?: (Pick<ApiVault, 'address' | 'chain' | 'state'> | null)[];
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

const getVaultApyKey = (address: string, chainId: number) => `${address.toLowerCase()}-${chainId}`;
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

  return {
    address: apiVault.address,
    chainId: apiVault.chain.id,
    name: apiVault.name,
    totalAssets: apiVault.state.totalAssets,
    marketIds: apiVault.state.allocation?.flatMap((entry) => (entry?.market?.marketId ? [entry.market.marketId] : [])) ?? null,
    assetAddress: apiVault.asset.address,
    assetSymbol: apiVault.asset.symbol,
    metadataDescription: apiVault.metadata?.description ?? undefined,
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

export const fetchListedMorphoVaultV2Metadata = async (): Promise<MorphoVaultV2Metadata[]> => {
  const metadata: MorphoVaultV2Metadata[] = [];

  try {
    for (let skip = 0; ; skip += MAX_VAULT_V2_METADATA_PAGE_SIZE) {
      const response = await morphoGraphqlFetcher<VaultV2MetadataApiResponse>(vaultV2MetadataQuery, {
        first: MAX_VAULT_V2_METADATA_PAGE_SIZE,
        skip,
        where: {
          chainId_in: MORPHO_SUPPORTED_CHAIN_IDS,
          listed: true,
        },
      });

      const items = response?.data?.vaultV2s?.items ?? [];
      for (const item of items) {
        const vault = transformVaultV2Metadata(item);
        if (vault) {
          metadata.push(vault);
        }
      }

      if (items.length < MAX_VAULT_V2_METADATA_PAGE_SIZE) {
        break;
      }
    }

    return metadata;
  } catch (error) {
    console.warn('Error fetching listed Morpho V2 vault metadata:', error);
    return [];
  }
};

export const fetchMorphoVaultApys = async (vaults: VaultAddressByNetwork[]): Promise<Map<string, number>> => {
  if (vaults.length === 0) {
    return new Map();
  }

  const supportedVaults = vaults.filter((vault) => getVaultRequestKey(vault));
  const requestedKeys = new Set(
    supportedVaults
      .map((vault) => {
        const chainId = getSupportedVaultNetworkId(vault);
        return chainId ? getVaultApyKey(vault.address, chainId) : null;
      })
      .filter((key): key is string => Boolean(key)),
  );
  if (requestedKeys.size === 0) {
    return new Map();
  }

  const addresses = [...new Set(supportedVaults.map((vault) => vault.address.toLowerCase()))];
  const chainIds = [
    ...new Set(supportedVaults.map((vault) => getSupportedVaultNetworkId(vault)).filter((chainId): chainId is number => chainId !== null)),
  ];

  try {
    const response = await morphoGraphqlFetcher<VaultApysApiResponse>(vaultApysQuery, {
      first: addresses.length * chainIds.length,
      where: {
        address_in: addresses,
        chainId_in: chainIds,
      },
    });

    if (!response) {
      return new Map();
    }

    const items = response.data?.vaults?.items ?? [];
    const apys = new Map<string, number>();

    for (const vault of items) {
      if (!vault?.chain || !vault.state) {
        continue;
      }

      const key = getVaultApyKey(vault.address, vault.chain.id);
      const apy = vault.state.apy;
      if (apy === null || apy === undefined) {
        continue;
      }
      if (!requestedKeys.has(key)) {
        continue;
      }
      apys.set(key, apy);
    }

    return apys;
  } catch (error) {
    console.warn('Error fetching Morpho vault APYs:', error);
    return new Map();
  }
};

export type VaultV2PositionReference = { address: string; chainId: number };

const vaultPositionPageSchema = z.object({
  cursor: z.string().min(1).nullable(),
  data: z.array(z.unknown()),
});
const vaultPositionReferenceSchema = z.object({
  vault_address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  chain_id: z.number().int().positive(),
});

/** Discover all tracked holders, including unlisted, transferred and exited shares.
 * The REST endpoint spans supported chains in one page instead of one call per chain.
 * Live balances are still confirmed onchain by the positions query.
 */
export const fetchUserVaultV2PositionReferences = async (userAddress: string): Promise<VaultV2PositionReference[]> => {
  const params = new URLSearchParams({
    chain_ids: MORPHO_API_SUPPORTED_NETWORKS.join(','),
    active_only: 'false',
    limit: '100',
  });
  const positions = new Map<string, VaultV2PositionReference>();
  const cursors = new Set<string>();
  let hasMalformedPositions = false;
  for (;;) {
    const parsedPage = vaultPositionPageSchema.safeParse(
      await morphoReadApiFetcher(`/v0/vaults-v2/users/${userAddress.toLowerCase()}/positions`, params),
    );
    if (!parsedPage.success) throw new Error('Morpho vault positions unavailable');
    const page = parsedPage.data;
    for (const item of page.data) {
      const parsed = vaultPositionReferenceSchema.safeParse(item);
      if (!parsed.success) {
        hasMalformedPositions = true;
        continue;
      }
      if (!supportsMorphoApiChainId(parsed.data.chain_id)) continue;
      const { vault_address, chain_id } = parsed.data;
      const address = vault_address.toLowerCase();
      positions.set(`${chain_id}:${address}`, { address, chainId: chain_id });
    }
    if (page.cursor === null) {
      if (hasMalformedPositions && positions.size === 0) throw new Error('Morpho vault positions unavailable');
      return Array.from(positions.values());
    }
    if (cursors.has(page.cursor)) throw new Error('Morpho vault positions pagination did not advance');
    cursors.add(page.cursor);
    params.set('cursor', page.cursor);
  }
};

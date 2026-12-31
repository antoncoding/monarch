import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createMonarchFetch } from '@/data-sources/monarch-api/fetchers';
import { useDeferredQueryEnable } from '@/hooks/useDeferredQueryEnable';
import { usePersistedApiResponse } from '@/hooks/usePersistedApiResponse';
import { SupportedNetworks } from '@/utils/networks';
import { canRefreshPages, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { createPersistedApiResponseKey } from '@/utils/persistedApiResponseCache';
import { createReadQueue } from '@/utils/read-queue';

/**
 * Oracle Metadata Types
 *
 * These types mirror the output from the oracles scanner (monarch-xyz/oracles repo).
 * For the complete type system documentation, see:
 * https://github.com/monarch-xyz/oracles/blob/master/docs/TYPES.md
 *
 * Data flow:
 * 1. Oracles scanner fetches from provider APIs (Chainlink, Redstone, etc.)
 * 2. Scanner publishes enriched data to GitHub Gist
 * 3. This hook fetches directly from the centralized Gist
 * 4. Components read the scanner-native shapes directly via
 *    getOracleFromMetadata(), getStandardOracleDataFromMetadata(), and
 *    getMetaOracleDataFromMetadata()
 */

export type OracleFeedProvider = string | null;
export type KnownOracleFeedType = 'market' | 'fundamental' | 'dex' | 'nav' | 'constant';
export type OracleFeedType = KnownOracleFeedType | (string & {});

export type EnrichedFeed = {
  address: string;
  description: string;
  pair: [string, string] | [];
  provider: OracleFeedProvider;
  vendor?: string;
  builtBy?: string;
  noAdmin?: boolean;
  decimals?: number;
  tier?: string; // Chainlink feed category: "verified", "high", "medium", "low", "custom", etc.
  heartbeat?: number;
  deviationThreshold?: number;
  ens?: string; // Chainlink ENS name for feed URL (e.g. "eth-usd")
  riskTier?: number; // Chronicle dashboard risk tier
  updateInterval?: number; // Chronicle update cadence in seconds
  updateSpread?: number; // Chronicle deviation threshold percentage
  feedType?: OracleFeedType; // Scanner feed category: "market", "fundamental", "dex", "nav", or future categories
  constantValue?: string;
  links?: Array<{ label: string; url: string }>;
  sourceUrls?: string[];
  baseDiscountPerYear?: string; // Pendle base discount per year (raw 18-decimal value)
  discountPercentageBps?: number; // Fixed discount applied to an underlying feed, in basis points
  feedSubtype?: string;
  innerOracle?: string; // Pendle inner oracle address
  underlyingFeed?: string;
  pt?: string; // Pendle PT token address
  ptSymbol?: string; // Pendle PT token symbol
  pendleFeedKind?: string; // Pendle feed kind (e.g. "PendleChainlinkOracle", "LinearDiscount")
  pendleFeedSubtype?: string; // Pendle subtype (e.g. "SparkLinearDiscountOracle")
  pendleOracleType?: string; // Pendle pricing path (e.g. "PT_TO_ASSET")
  twapDuration?: number; // Time-weighted average window in seconds
  oracleType?: string;
};

export type EnrichedVault = {
  address: string;
  description?: string;
  provider?: OracleFeedProvider;
  vendor?: string;
  feedType?: OracleFeedType;
  symbol: string;
  asset: string;
  assetSymbol: string;
  pair: [string, string];
  conversionSample: string;
};

export type OracleOutputData = {
  baseFeedOne: EnrichedFeed | null;
  baseFeedTwo: EnrichedFeed | null;
  quoteFeedOne: EnrichedFeed | null;
  quoteFeedTwo: EnrichedFeed | null;
  baseVault: EnrichedVault | null;
  quoteVault: EnrichedVault | null;
};

export type MetaOracleOutputData = {
  primaryOracle: string;
  backupOracle: string;
  currentOracle: string;
  deviationThreshold: string;
  challengeTimelockDuration: number;
  healingTimelockDuration: number;
  oracleSources: {
    primary: OracleOutputData | null;
    backup: OracleOutputData | null;
  };
};

export type CustomOracleOutputData = {
  adapterId: string;
  adapterName: string;
  feeds?: Partial<OracleOutputData>;
  metadata?: {
    tier?: string;
    vendor?: string;
    description?: string;
    underlyingOracle?: string;
    priceDivisor?: string;
  };
};

type OracleOutputBase = {
  address: string;
  chainId: number;
  verifiedByFactory: boolean;
  isUpgradable: boolean;
  lastUpdated: string;
  lastScannedAt: string;
  proxy: {
    isProxy: boolean;
    proxyType?: string;
    implementation?: string;
  };
};

export type StandardOracleOutput = OracleOutputBase & {
  type: 'standard';
  data: OracleOutputData;
};

export type MetaOracleOutput = OracleOutputBase & {
  type: 'meta';
  data: MetaOracleOutputData;
};

export type NonStandardOracleOutput = OracleOutputBase &
  ({ type: 'custom'; data: CustomOracleOutputData } | { type: 'unknown'; data: { reason: string } });

export type OracleOutput = StandardOracleOutput | MetaOracleOutput | NonStandardOracleOutput;

export type OracleMetadataFile = {
  version: string;
  generatedAt: string;
  chainId: number;
  oracles: OracleOutput[];
};

// Store as Record for serializability
export type OracleMetadataRecord = Record<string, OracleOutput>;
// Keep Map type for backward compatibility in function signatures
export type OracleMetadataMap = Map<string, OracleOutput>;

const ORACLE_GIST_BASE_URL = process.env.NEXT_PUBLIC_ORACLE_GIST_BASE_URL?.replace(/\/+$/, '');
const oracleReads = createReadQueue(3, 125);
const fetchOracle = createMonarchFetch('monarch_oracle_metadata_retry_at');
const STEAKHOUSE_DUMMY_FEED_ADDRESS = '0xc3866d726c204c0836e0677a31973c649888973d';

// Existing cached scanner payloads classify this live contract as unknown. Normalize it at
// metadata ingestion so every market and detail view receives the same feed semantics.
const STEAKHOUSE_DUMMY_FEED_METADATA: Partial<EnrichedFeed> = {
  description: 'Scalar adapter for Morpho oracle decimals',
  pair: [],
  provider: 'Steakhouse',
  vendor: 'Steakhouse Financial',
  builtBy: 'Steakhouse Financial',
  noAdmin: true,
  decimals: 12,
  feedType: 'constant',
  constantValue: '1',
  feedSubtype: 'morpho_scale_adapter',
  oracleType: 'morpho_scale_adapter',
  sourceUrls: [
    'https://github.com/Steakhouse-Financial/steakhouse-oracles/blob/main/src/DummyFeed.sol',
    'https://etherscan.io/address/0xc3866d726c204c0836e0677a31973c649888973d#code',
  ],
};

export function getOracleMetadataKey(chainId: number, oracleAddress: string): string {
  return `${chainId}-${oracleAddress.toLowerCase()}`;
}

const getOracleMetadataCacheKey = (chainId: number): string =>
  // Oracle metadata exceeds Safari's localStorage quota when chains are combined,
  // so each chain uses the shared IndexedDB-backed API response cache.
  createPersistedApiResponseKey('oracle-metadata:v1', [ORACLE_GIST_BASE_URL ?? 'unset', chainId]);

/**
 * Fetch oracle metadata directly from the centralized Gist.
 */
async function fetchOracleMetadata(chainId: number): Promise<OracleMetadataFile> {
  if (!ORACLE_GIST_BASE_URL) {
    throw new Error('Oracle metadata source is not configured.');
  }

  // Bound the whole wait, including queued chains during a scanner outage.
  const signal = AbortSignal.timeout(15_000);
  return oracleReads(async () => {
    const response = await fetchOracle(`${ORACLE_GIST_BASE_URL}/oracles.${chainId}.json`, { cache: 'no-store', signal });
    if (!response.ok) throw new Error(`Failed to fetch oracle metadata for chain ${chainId}: ${response.status}`);
    const data: OracleMetadataFile = await response.json();
    if (!Array.isArray(data?.oracles) || (data.chainId !== undefined && data.chainId !== chainId)) {
      throw new Error(`Invalid oracle metadata for chain ${chainId}`);
    }
    const oracles = data.oracles.filter((row) => typeof row?.address === 'string' && row.address && row.chainId === chainId);
    if (data.oracles.length && !oracles.length) throw new Error(`No valid oracle records for chain ${chainId}`);
    return { ...data, oracles };
  }, signal);
}

/**
 * Transform raw oracle file to address-keyed record
 */
function transformToRecord(data: OracleMetadataFile | null | undefined): OracleMetadataRecord {
  if (!data?.oracles) return {};

  const record: OracleMetadataRecord = {};
  for (const oracle of data.oracles) {
    if (oracle?.address) {
      record[oracle.address.toLowerCase()] = applyKnownFeedMetadata(oracle);
    }
  }
  return record;
}

function applyKnownFeedMetadata(oracle: OracleOutput): OracleOutput {
  if (oracle.chainId !== 1) return oracle;

  const applyToFeed = (feed: EnrichedFeed | null): EnrichedFeed | null => {
    if (feed?.address.toLowerCase() !== STEAKHOUSE_DUMMY_FEED_ADDRESS) return feed;
    return { ...feed, ...STEAKHOUSE_DUMMY_FEED_METADATA };
  };
  const applyToData = (oracleData: OracleOutputData | null): OracleOutputData | null => {
    if (!oracleData) return null;
    return {
      ...oracleData,
      baseFeedOne: applyToFeed(oracleData.baseFeedOne),
      baseFeedTwo: applyToFeed(oracleData.baseFeedTwo),
      quoteFeedOne: applyToFeed(oracleData.quoteFeedOne),
      quoteFeedTwo: applyToFeed(oracleData.quoteFeedTwo),
    };
  };

  if (oracle.type === 'standard') {
    return { ...oracle, data: applyToData(oracle.data) as OracleOutputData };
  }
  if (oracle.type === 'meta') {
    return {
      ...oracle,
      data: {
        ...oracle.data,
        oracleSources: {
          primary: applyToData(oracle.data.oracleSources.primary),
          backup: applyToData(oracle.data.oracleSources.backup),
        },
      },
    };
  }
  return oracle;
}

/**
 * Hook to fetch oracle metadata from the centralized Gist
 * Returns scanner metadata transformed to an address-keyed record.
 */
type OracleMetadataQueryOptions = {
  enabled?: boolean;
  defer?: boolean;
};

export function useOracleMetadata(chainId: SupportedNetworks | number | undefined, options?: OracleMetadataQueryOptions) {
  const requestedEnabled = Boolean(chainId) && (options?.enabled ?? true);
  const enabled = useDeferredQueryEnable(requestedEnabled, options?.defer ?? false, 2500);
  const cacheKey = getOracleMetadataCacheKey(chainId ?? 0);
  const {
    entry: cachedMetadata,
    isReady: isPersistedCacheReady,
    write: writeCachedMetadata,
  } = usePersistedApiResponse<OracleMetadataFile>(cacheKey);

  const query = useQuery({
    queryKey: isPersistedCacheReady
      ? ['oracle-metadata', ORACLE_GIST_BASE_URL ?? 'unset', chainId]
      : ['oracle-metadata', 'persisted-cache-loading', cacheKey],
    queryFn: () => (chainId ? fetchOracleMetadata(chainId) : Promise.resolve(null)),
    // Rendering rows after a failed check mounts more observers for these
    // same chains. Do not restart the guard on every deferred observer.
    ...paginatedQueryOptions,
    enabled: enabled && isPersistedCacheReady && canRefreshPages,
    initialData: requestedEnabled && isPersistedCacheReady ? cachedMetadata?.data : undefined,
    initialDataUpdatedAt: requestedEnabled && isPersistedCacheReady ? cachedMetadata?.updatedAt : undefined,
    staleTime: 1000 * 60 * 30, // 30 minutes
    gcTime: 1000 * 60 * 60, // 1 hour
  });

  useEffect(() => {
    if (!query.data?.oracles?.length || !query.isSuccess || !query.isFetchedAfterMount) {
      return;
    }

    if (query.dataUpdatedAt <= (cachedMetadata?.updatedAt ?? 0)) {
      return;
    }

    writeCachedMetadata({ data: query.data, updatedAt: query.dataUpdatedAt });
  }, [cachedMetadata?.updatedAt, query.data, query.dataUpdatedAt, query.isFetchedAfterMount, query.isSuccess, writeCachedMetadata]);

  const data = useMemo(() => transformToRecord(query.data), [query.data]);

  return {
    ...query,
    data,
    isLoading: requestedEnabled && !cachedMetadata && (!isPersistedCacheReady || !enabled || query.isLoading),
  };
}

/**
 * Get oracle output by address from the metadata record
 */
export function getOracleFromMetadata(
  metadataRecord: OracleMetadataRecord | OracleMetadataMap | undefined,
  oracleAddress: string | undefined,
  chainId?: number,
): OracleOutput | undefined {
  if (!metadataRecord || !oracleAddress) return undefined;

  const key = oracleAddress.toLowerCase();
  const scopedKey = chainId == null ? null : getOracleMetadataKey(chainId, oracleAddress);

  // Handle both Map and Record
  if (metadataRecord instanceof Map) {
    if (scopedKey) {
      const scopedOracle = metadataRecord.get(scopedKey);
      if (scopedOracle) return scopedOracle;
    }
    return metadataRecord.get(key);
  }

  if (scopedKey && metadataRecord[scopedKey]) {
    return metadataRecord[scopedKey];
  }

  return metadataRecord[key];
}

export function getStandardOracleDataFromMetadata(
  metadataRecord: OracleMetadataRecord | OracleMetadataMap | undefined,
  oracleAddress: string | undefined,
  chainId?: number,
): OracleOutputData | undefined {
  const oracle = getOracleFromMetadata(metadataRecord, oracleAddress, chainId);

  if (!oracle || oracle.type !== 'standard') {
    return undefined;
  }

  return oracle.data;
}

// For custom oracles these are input dependencies, not a decoded final price formula.
export function getOracleFeedData(oracle: OracleOutput | undefined): Partial<OracleOutputData> | undefined {
  if (oracle?.type === 'standard') return oracle.data;
  if (oracle?.type === 'custom') return oracle.data.feeds;
  return undefined;
}

export function getMetaOracleDataFromMetadata(
  metadataRecord: OracleMetadataRecord | OracleMetadataMap | undefined,
  oracleAddress: string | undefined,
  chainId?: number,
): MetaOracleOutputData | undefined {
  const oracle = getOracleFromMetadata(metadataRecord, oracleAddress, chainId);

  if (!oracle || oracle.type !== 'meta') {
    return undefined;
  }

  return oracle.data;
}

/**
 * Hook to fetch oracle metadata for ALL supported networks
 * Returns a merged record with all oracles from all chains
 */
export function useAllOracleMetadata(options?: OracleMetadataQueryOptions) {
  const requestedEnabled = options?.enabled ?? true;
  const mainnetQuery = useOracleMetadata(SupportedNetworks.Mainnet, options);
  const optimismQuery = useOracleMetadata(SupportedNetworks.Optimism, options);
  const baseQuery = useOracleMetadata(SupportedNetworks.Base, options);
  const polygonQuery = useOracleMetadata(SupportedNetworks.Polygon, options);
  const unichainQuery = useOracleMetadata(SupportedNetworks.Unichain, options);
  const arbitrumQuery = useOracleMetadata(SupportedNetworks.Arbitrum, options);
  const etherlinkQuery = useOracleMetadata(SupportedNetworks.Etherlink, options);
  const hyperEvmQuery = useOracleMetadata(SupportedNetworks.HyperEVM, options);
  const monadQuery = useOracleMetadata(SupportedNetworks.Monad, options);
  const robinhoodQuery = useOracleMetadata(SupportedNetworks.Robinhood, options);
  const katanaQuery = useOracleMetadata(SupportedNetworks.Katana, options);
  const queries = [
    mainnetQuery,
    optimismQuery,
    baseQuery,
    polygonQuery,
    unichainQuery,
    arbitrumQuery,
    etherlinkQuery,
    hyperEvmQuery,
    monadQuery,
    robinhoodQuery,
    katanaQuery,
  ];
  const isLoading = requestedEnabled && queries.some((query) => query.isLoading);
  const isError = queries.some((q) => q.isError || q.isRefetchError || q.failureCount > 0);

  // Create stable dependency based on data update timestamps
  // This prevents unnecessary recalculations when queries array reference changes
  const dataUpdateKey = queries.map((q) => q.dataUpdatedAt).join(',');

  // Merge all results into a single record
  const mergedRecord = useMemo(() => {
    const record: OracleMetadataRecord = {};
    for (const query of queries) {
      for (const oracle of Object.values(query.data)) {
        if (oracle?.address && oracle.chainId != null) {
          record[getOracleMetadataKey(oracle.chainId, oracle.address)] = oracle;
        }
      }
    }
    return record;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUpdateKey]);

  return {
    data: mergedRecord,
    isLoading,
    isError,
    retryFailed:
      requestedEnabled && queries.some((query) => query.isError)
        ? () => Promise.all(queries.filter((query) => query.isError).map((query) => query.refetch({ cancelRefetch: false })))
        : undefined,
  };
}

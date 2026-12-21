import { Market as BlueMarket, MarketParams as BlueMarketParams } from '@morpho-org/blue-sdk';
import { formatUnits, type Address, zeroAddress } from 'viem';
import { buildEnvioMarketsPageQuery, envioMarketByIdQuery, envioMarketsByIdsQuery } from '@/graphql/envio-queries';
import type { CustomRpcUrls } from '@/stores/useCustomRpc';
import { getMarketIdentityKey } from '@/utils/market-identity';
import { isMarketRegistryEntryAllowed, normalizeMarketUniqueKey } from '@/utils/markets';
import { getMorphoAddress } from '@/utils/morpho';
import { isSupportedChain, SupportedNetworks } from '@/utils/networks';
import { infoToKey } from '@/utils/tokens';
import type { ERC20Token } from '@/utils/tokens';
import {
  resolveTokenInfos,
  resolveUnknownTokenInfosOnchain,
  toRecognizedTokenInfo,
  TokenMetadataUnavailableError,
  type ResolvedTokenInfo,
  type TokenAddressInput,
  type TokenMetadataResolution,
} from '@/utils/tokenMetadata';
import type { Market, MarketWarning, TokenInfo } from '@/utils/types';
import { UNRECOGNIZED_COLLATERAL, UNRECOGNIZED_LOAN } from '@/utils/warnings';
import { checkMarketPage, monarchGraphqlFetcher } from './fetchers';

export type MonarchMarketRow = {
  chainId: number;
  marketId: string;
  loanToken: string;
  collateralToken: string;
  oracle: string;
  irm: string;
  lltv: string;
  totalSupplyAssets: string;
  totalBorrowAssets: string;
  totalSupplyShares: string;
  totalBorrowShares: string;
  collateralAssets?: string;
  accruedBadDebtAssets?: string;
  lastUpdate: string;
  fee: string;
  rateAtTarget: string;
};

type MonarchMarketsPageResponse = {
  data?: {
    Market?: MonarchMarketRow[];
  };
};

type MapMonarchMarketRowsOptions = {
  signal?: AbortSignal;
  resolveUnknownTokens?: boolean;
  recoverMissingTokens?: boolean;
  trustedTokens?: ERC20Token[];
  previousMarkets?: readonly Market[];
  deferUnknownTokens?: boolean;
  fallbackTokens?: () => Promise<TokenInfo[]>;
};

type MonarchMarketsResult = {
  markets: Market[];
  deferredRows?: MonarchMarketRow[];
  tokenMetadataUnavailable: boolean;
};

const MONARCH_MARKETS_PAGE_SIZE = 1_000;
const MONARCH_MARKETS_TIMEOUT_MS = 15_000;
const MONARCH_MARKETS_ZERO_ADDRESS = zeroAddress.toLowerCase();

const normalizeAddress = (value: string): string => value.toLowerCase();

const toMarketWarnings = (loanAssetRecognized: boolean, collateralAssetRecognized: boolean): MarketWarning[] => {
  const warnings: MarketWarning[] = [];

  if (!loanAssetRecognized) {
    warnings.push(UNRECOGNIZED_LOAN);
  }

  if (!collateralAssetRecognized) {
    warnings.push(UNRECOGNIZED_COLLATERAL);
  }

  return warnings;
};

const toMarketState = (market: MonarchMarketRow) => {
  const params = new BlueMarketParams({
    loanToken: normalizeAddress(market.loanToken) as Address,
    collateralToken: normalizeAddress(market.collateralToken) as Address,
    oracle: normalizeAddress(market.oracle) as Address,
    irm: normalizeAddress(market.irm) as Address,
    lltv: BigInt(market.lltv),
  });
  const fee = BigInt(market.fee);
  const blueMarket = new BlueMarket({
    params,
    totalSupplyAssets: BigInt(market.totalSupplyAssets),
    totalBorrowAssets: BigInt(market.totalBorrowAssets),
    totalSupplyShares: BigInt(market.totalSupplyShares),
    totalBorrowShares: BigInt(market.totalBorrowShares),
    lastUpdate: BigInt(market.lastUpdate),
    fee,
    rateAtTarget: BigInt(market.rateAtTarget),
  });
  const effectiveTimestamp = BigInt(Math.max(Number(market.lastUpdate), Math.floor(Date.now() / 1000)));

  // Interest accrues to both sides. The instantaneous rate uses the resulting
  // utilization, even when no transaction has updated the stored balances.
  const accrued = blueMarket.accrueInterest(effectiveTimestamp);

  return {
    borrowAssets: market.totalBorrowAssets,
    supplyAssets: market.totalSupplyAssets,
    borrowAssetsUsd: 0,
    supplyAssetsUsd: 0,
    borrowShares: market.totalBorrowShares,
    supplyShares: market.totalSupplyShares,
    liquidityAssets: blueMarket.liquidity.toString(),
    liquidityAssetsUsd: 0,
    collateralAssets: market.collateralAssets,
    collateralAssetsUsd: null,
    utilization: Number(formatUnits(accrued.utilization, 18)),
    supplyApy: accrued.getSupplyApy(effectiveTimestamp),
    borrowApy: accrued.getBorrowApy(effectiveTimestamp),
    fee: Number(formatUnits(fee, 18)),
    timestamp: Number(market.lastUpdate),
    apyAtTarget: accrued.apyAtTarget ?? 0,
    ratesAsOf: Number(effectiveTimestamp),
    projectedRateAtTarget: accrued.rateAtTarget?.toString(),
    rateAtTarget: market.rateAtTarget,
    dailySupplyApy: null,
    dailyBorrowApy: null,
    weeklySupplyApy: null,
    weeklyBorrowApy: null,
    monthlySupplyApy: null,
    monthlyBorrowApy: null,
  };
};

export const getMarketTokenInputs = (markets: MonarchMarketRow[]): TokenAddressInput[] => {
  const tokens: TokenAddressInput[] = [];

  for (const market of markets) {
    if (
      !isSupportedChain(market.chainId) ||
      !isMarketRegistryEntryAllowed({
        loanAssetAddress: market.loanToken,
        collateralAssetAddress: market.collateralToken,
        irmAddress: market.irm,
      })
    )
      continue;

    const chainId = market.chainId as SupportedNetworks;
    tokens.push(
      {
        address: normalizeAddress(market.loanToken),
        chainId,
      },
      {
        address: normalizeAddress(market.collateralToken),
        chainId,
      },
    );
  }

  return tokens;
};

const mapMonarchMarketToMarket = (
  market: MonarchMarketRow,
  { tokenInfos, unavailableTokenKeys }: TokenMetadataResolution,
  previousMarketsByKey: Map<string, Market>,
  deferredRows?: MonarchMarketRow[],
): Market | null => {
  if (!isSupportedChain(market.chainId)) {
    return null;
  }

  const chainId = market.chainId as SupportedNetworks;
  const loanAssetAddress = normalizeAddress(market.loanToken);
  const collateralAssetAddress = normalizeAddress(market.collateralToken);

  if (
    !isMarketRegistryEntryAllowed({
      loanAssetAddress,
      collateralAssetAddress,
      irmAddress: market.irm,
    })
  ) {
    return null;
  }

  const marketId = normalizeMarketUniqueKey(market.marketId);
  if (!marketId) {
    return null;
  }

  const loanKey = infoToKey(loanAssetAddress, chainId);
  const collateralKey = infoToKey(collateralAssetAddress, chainId);
  const loanAsset = tokenInfos.get(loanKey);
  const collateralAsset = tokenInfos.get(collateralKey);
  if (!loanAsset || !collateralAsset) {
    deferredRows?.push(market);
    if ((!loanAsset && !unavailableTokenKeys.has(loanKey)) || (!collateralAsset && !unavailableTokenKeys.has(collateralKey))) return null;
    return previousMarketsByKey.get(getMarketIdentityKey(chainId, marketId)) ?? null;
  }

  return {
    id: marketId,
    uniqueKey: marketId,
    lltv: market.lltv,
    irmAddress: normalizeAddress(market.irm),
    oracleAddress: normalizeAddress(market.oracle) as Address,
    whitelisted: true,
    morphoBlue: {
      address: getMorphoAddress(chainId),
      chain: {
        id: chainId,
      },
    },
    loanAsset: loanAsset.token,
    collateralAsset: collateralAsset.token,
    state: toMarketState(market),
    accruedBadDebtAssets:
      market.accruedBadDebtAssets === undefined
        ? undefined
        : typeof market.accruedBadDebtAssets === 'string' && /^\d+$/.test(market.accruedBadDebtAssets)
          ? market.accruedBadDebtAssets
          : null,
    supplyingVaults: [],
    hasUSDPrice: false,
    warnings: toMarketWarnings(loanAsset.isRecognized, collateralAsset.isRecognized),
  };
};

const fetchMonarchMarketsPage = async (
  query: string,
  variables: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<MonarchMarketRow[]> => {
  const response = await monarchGraphqlFetcher<MonarchMarketsPageResponse>(query, variables, {
    timeoutMs: MONARCH_MARKETS_TIMEOUT_MS,
    signal,
  });

  const rows = response.data?.Market;
  if (!Array.isArray(rows)) throw new Error('Monarch market data unavailable');
  return rows;
};

const mapMonarchMarketRows = async (
  rows: MonarchMarketRow[],
  customRpcUrls: CustomRpcUrls = {},
  options: MapMonarchMarketRowsOptions = {},
): Promise<MonarchMarketsResult> => {
  if (rows.length === 0) {
    return { markets: [], tokenMetadataUnavailable: false };
  }

  const tokens = getMarketTokenInputs(rows);
  const resolution = await resolveTokenInfos(tokens, customRpcUrls, {
    resolveUnknownTokens: options.deferUnknownTokens ? false : options.resolveUnknownTokens,
    trustedTokens: options.trustedTokens,
    signal: options.signal,
  });
  // Only consult the page's metadata if Monarch could not identify a token.
  if (
    rows.length === 1 &&
    options.fallbackTokens &&
    tokens.some(({ address, chainId }) => !resolution.tokenInfos.has(infoToKey(address, chainId)))
  ) {
    for (const token of await options.fallbackTokens()) {
      const key = infoToKey(token.address, rows[0].chainId);
      if (!resolution.tokenInfos.has(key)) resolution.tokenInfos.set(key, { token, isRecognized: false });
      resolution.unavailableTokenKeys.delete(key);
    }
  }
  // Only recover metadata for requested holdings/caps. Doing this for a whole
  // market directory would schedule reads for thousands of unknown assets.
  if (options.recoverMissingTokens) {
    const missing = tokens.filter(({ address, chainId }) => !resolution.tokenInfos.has(infoToKey(address, chainId)));
    if (missing.length) {
      try {
        const recovered = await resolveUnknownTokenInfosOnchain(missing, customRpcUrls, options.signal);
        for (const [key, info] of recovered) {
          resolution.tokenInfos.set(key, info);
          resolution.unavailableTokenKeys.delete(key);
        }
      } catch (error) {
        options.signal?.throwIfAborted();
        console.warn('Could not recover missing token metadata', error);
      }
    }
  }
  const tokenMetadataUnavailable = resolution.unavailableTokenKeys.size > 0;
  const previousMarkets = tokenMetadataUnavailable ? options.previousMarkets : undefined;
  const previousMarketsByKey = new Map(
    previousMarkets?.map((market) => [getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey), market]),
  );
  const markets: Market[] = [];
  const deferredRows: MonarchMarketRow[] | undefined = options.deferUnknownTokens ? [] : undefined;
  for (const row of rows) {
    const market = mapMonarchMarketToMarket(row, resolution, previousMarketsByKey, deferredRows);
    if (market) markets.push(market);
  }
  if (deferredRows?.length) return { markets, deferredRows, tokenMetadataUnavailable };

  if (tokenMetadataUnavailable && markets.length === 0) throw new TokenMetadataUnavailableError();
  return { markets, tokenMetadataUnavailable };
};

// Reuse only the token descriptors of an exact saved pair. Balances, rates,
// risk data and timestamps always come from the newly indexed row.
export function mapDeferredMarkets(
  rows: MonarchMarketRow[],
  previousMarkets: readonly Market[] | undefined,
  resolution?: TokenMetadataResolution,
): Market[] {
  const previous = new Map(previousMarkets?.map((m) => [getMarketIdentityKey(m.morphoBlue.chain.id, m.uniqueKey), m]));
  const tokenInfos = new Map(resolution?.tokenInfos);
  const resolved = { tokenInfos, unavailableTokenKeys: new Set<string>() };
  const markets: Market[] = [];
  const empty = new Map<string, Market>();
  for (const row of rows) {
    const saved = previous.get(getMarketIdentityKey(row.chainId, row.marketId));
    if (
      saved &&
      saved.loanAsset.address.toLowerCase() === row.loanToken.toLowerCase() &&
      saved.collateralAsset.address.toLowerCase() === row.collateralToken.toLowerCase()
    ) {
      for (const token of [saved.loanAsset, saved.collateralAsset]) {
        const key = infoToKey(token.address, row.chainId);
        if (!tokenInfos.has(key) && (!resolution || resolution.unavailableTokenKeys.has(key))) {
          tokenInfos.set(key, { token, isRecognized: false });
        }
      }
    }
    const market = mapMonarchMarketToMarket(row, resolved, empty);
    if (market) markets.push(market);
  }
  return markets;
}

const applyRecognizedTokens = (market: Market, tokenInfos: ReadonlyMap<string, ResolvedTokenInfo>): Market => {
  const chainId = market.morphoBlue.chain.id;
  const loanAsset = market.warnings.some(({ type }) => type === UNRECOGNIZED_LOAN.type)
    ? tokenInfos.get(infoToKey(market.loanAsset.address, chainId))?.token
    : undefined;
  const collateralAsset = market.warnings.some(({ type }) => type === UNRECOGNIZED_COLLATERAL.type)
    ? tokenInfos.get(infoToKey(market.collateralAsset.address, chainId))?.token
    : undefined;
  if (!loanAsset && !collateralAsset) return market;

  return {
    ...market,
    loanAsset: loanAsset ?? market.loanAsset,
    collateralAsset: collateralAsset ?? market.collateralAsset,
    warnings: market.warnings.filter(
      ({ type }) => !(loanAsset && type === UNRECOGNIZED_LOAN.type) && !(collateralAsset && type === UNRECOGNIZED_COLLATERAL.type),
    ),
  };
};

// Apply the optional catalog to the already-fetched registry rows.
export const mapNewlyRecognizedMarkets = (
  rows: MonarchMarketRow[],
  markets: Market[],
  findToken: (address: string, chainId: number) => ERC20Token | undefined,
): Market[] => {
  const tokenInfos = new Map<string, ResolvedTokenInfo>();
  for (const { address, chainId } of getMarketTokenInputs(rows)) {
    const key = infoToKey(address, chainId);
    if (tokenInfos.has(key)) continue;
    const token = findToken(address, chainId);
    if (token) tokenInfos.set(key, toRecognizedTokenInfo(address, token));
  }

  const resolution = { tokenInfos, unavailableTokenKeys: new Set<string>() };
  const marketsByKey = new Map(markets.map((market) => [getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey), market]));
  let changed = false;
  for (const row of rows) {
    const marketId = normalizeMarketUniqueKey(row.marketId);
    if (!marketId) continue;
    const key = getMarketIdentityKey(row.chainId, marketId);
    const existing = marketsByKey.get(key);
    const market = existing ? applyRecognizedTokens(existing, tokenInfos) : mapMonarchMarketToMarket(row, resolution, marketsByKey);
    if (market && market !== existing) {
      marketsByKey.set(key, market);
      changed = true;
    }
  }
  return changed ? [...marketsByKey.values()] : markets;
};

// If `network` is omitted, this fetches the merged multi-chain market registry in one query path.
export const fetchMonarchMarkets = async (
  network?: SupportedNetworks,
  customRpcUrls: CustomRpcUrls = {},
  options: MapMonarchMarketRowsOptions = {},
): Promise<MonarchMarketsResult & { robinhoodRows: MonarchMarketRow[] }> => {
  const query = buildEnvioMarketsPageQuery({
    useChainIdFilter: network !== undefined,
  });
  const allRows: MonarchMarketRow[] = [];
  const seen = new Set<string>();
  let offset = 0;

  while (true) {
    const variables: Record<string, unknown> = {
      limit: MONARCH_MARKETS_PAGE_SIZE,
      offset,
      zeroAddress: MONARCH_MARKETS_ZERO_ADDRESS,
    };

    if (network !== undefined) {
      variables.chainId = network;
    }

    const rows = await fetchMonarchMarketsPage(query, variables, options.signal);
    options.signal?.throwIfAborted();
    allRows.push(...rows);

    if (rows.length < MONARCH_MARKETS_PAGE_SIZE) {
      break;
    }

    checkMarketPage(seen, rows[0]);
    offset += rows.length;
  }

  const result = await mapMonarchMarketRows(allRows, customRpcUrls, options);
  return { ...result, robinhoodRows: allRows.filter(({ chainId }) => chainId === SupportedNetworks.Robinhood) };
};

export const fetchMonarchMarketRow = async (
  uniqueKey: string,
  network: SupportedNetworks,
  signal?: AbortSignal,
): Promise<MonarchMarketRow | null> => {
  const rows = await fetchMonarchMarketsPage(
    envioMarketByIdQuery,
    {
      chainId: network,
      marketId: normalizeAddress(uniqueKey),
      zeroAddress: MONARCH_MARKETS_ZERO_ADDRESS,
    },
    signal,
  );

  if (!rows.length) return null;
  const [row] = rows;
  if (rows.length !== 1 || row.chainId !== network || normalizeAddress(row.marketId) !== normalizeAddress(uniqueKey)) {
    throw new Error('Unexpected Monarch market identity');
  }
  return row;
};

export const resolveMarketRow = async (
  row: MonarchMarketRow,
  customRpcUrls: CustomRpcUrls = {},
  options: Pick<MapMonarchMarketRowsOptions, 'signal' | 'fallbackTokens'> = {},
): Promise<Market | null> => {
  const { markets } = await mapMonarchMarketRows([row], customRpcUrls, options);
  return markets[0] ?? null;
};

/** Target only discovered position markets, sharing token metadata across the batch. */
export const fetchMonarchMarketsByIds = async (
  markets: { chainId: number; marketUniqueKey: string }[],
  customRpcUrls: CustomRpcUrls = {},
  signal?: AbortSignal,
): Promise<Market[]> => {
  const ids = [...new Set(markets.map(({ chainId, marketUniqueKey }) => `${chainId}_${marketUniqueKey.toLowerCase()}`))];
  const rows: MonarchMarketRow[] = [];
  for (let offset = 0; offset < ids.length; offset += MONARCH_MARKETS_PAGE_SIZE) {
    rows.push(
      ...(await fetchMonarchMarketsPage(
        envioMarketsByIdsQuery,
        {
          ids: ids.slice(offset, offset + MONARCH_MARKETS_PAGE_SIZE),
          limit: MONARCH_MARKETS_PAGE_SIZE,
          zeroAddress: MONARCH_MARKETS_ZERO_ADDRESS,
        },
        signal,
      )),
    );
  }
  signal?.throwIfAborted();
  return (await mapMonarchMarketRows(rows, customRpcUrls, { resolveUnknownTokens: true, recoverMissingTokens: true, signal })).markets;
};

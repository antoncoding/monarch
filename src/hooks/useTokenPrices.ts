import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchPriceCatalog, fetchMissingPrices, getTokenPriceKey, type TokenPriceInput } from '@/data-sources/morpho-api/prices';
import { supportsMorphoApiChainId } from '@/config/dataSources';
import { fetchMajorPrices, type MajorPrices } from '@/utils/majorPrices';
import { findToken, supportedTokens, TokenPeg } from '@/utils/tokens';

const TOKEN_PRICE_STALE_TIME = 5 * 60 * 1000;
const TOKEN_PRICE_GC_TIME = 10 * 60 * 1000;

type TokenPriceCacheEntry = {
  price: number | null;
  direct: boolean;
};

// All consumers share one catalog. Only missing prices depend on the requested set.
export const tokenPriceKeys = {
  all: ['tokenPrices'] as const,
  catalog: ['tokenPrices', 'catalog'] as const,
  batch: (tokens: TokenPriceInput[]) => {
    const sortedTokens = tokens.map((token) => getTokenPriceKey(token.address, token.chainId)).sort();
    return [...tokenPriceKeys.all, 'batch', sortedTokens] as const;
  },
};

type UseTokenPricesReturn = {
  prices: Map<string, number>;
  directPriceKeys: Set<string>;
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<boolean>;
};

type UseTokenPricesOptions = {
  refetchOnWindowFocus?: boolean;
  refetchOnReconnect?: boolean;
};

const getPegCacheKey = (peg: TokenPeg, chainId: number) => `${peg}-${chainId}`;

const isFinitePositive = (value: number | null | undefined): value is number => {
  return value !== null && value !== undefined && Number.isFinite(value) && value > 0;
};

const toCacheEntry = (price: number | undefined): TokenPriceCacheEntry => {
  return isFinitePositive(price) ? { price, direct: true } : { price: null, direct: false };
};

const normalizeTokens = (tokens: TokenPriceInput[]): TokenPriceInput[] => {
  const uniqueTokens = new Map<string, TokenPriceInput>();

  tokens.forEach((token) => {
    const normalizedToken = {
      address: token.address.toLowerCase(),
      chainId: token.chainId,
    };
    const key = getTokenPriceKey(normalizedToken.address, normalizedToken.chainId);

    if (!uniqueTokens.has(key)) {
      uniqueTokens.set(key, normalizedToken);
    }
  });

  return Array.from(uniqueTokens.values());
};

export const usePriceCatalog = (enabled: boolean, options?: UseTokenPricesOptions) =>
  useQuery({
    queryKey: tokenPriceKeys.catalog,
    queryFn: fetchPriceCatalog,
    enabled,
    staleTime: TOKEN_PRICE_STALE_TIME,
    gcTime: TOKEN_PRICE_GC_TIME,
    retry: false,
    ...options,
  });

/**
 * Hook to fetch and cache token prices from Morpho API.
 *
 * Use the bulk REST catalog first, then backfill only missing chain/address pairs.
 */
export const useTokenPrices = (tokens: TokenPriceInput[], options?: UseTokenPricesOptions): UseTokenPricesReturn => {
  const stableTokens = useMemo(() => normalizeTokens(tokens), [tokens]);

  // If we need ETH/BTC peg fallbacks, add reference tokens for those pegs on the same chains.
  const tokensWithPegRefs = useMemo(() => {
    if (stableTokens.length === 0) return stableTokens;

    const neededPegs = new Set<TokenPeg>();
    const chainIds = new Set<number>();

    stableTokens.forEach((token) => {
      chainIds.add(token.chainId);
      const meta = findToken(token.address, token.chainId);
      if (meta?.peg === TokenPeg.ETH || meta?.peg === TokenPeg.BTC) {
        neededPegs.add(meta.peg);
      }
    });

    if (neededPegs.size === 0) return stableTokens;

    const uniqueTokens = new Map<string, TokenPriceInput>();
    stableTokens.forEach((token) => {
      uniqueTokens.set(getTokenPriceKey(token.address, token.chainId), token);
    });

    chainIds.forEach((chainId) => {
      neededPegs.forEach((peg) => {
        const referenceToken = supportedTokens.find((token) => {
          return token.peg === peg && token.networks.some((_network) => _network.chain.id === chainId);
        });
        if (!referenceToken) return;
        const network = referenceToken.networks.find((tokenNetwork) => tokenNetwork.chain.id === chainId);
        if (!network) return;

        const key = getTokenPriceKey(network.address, chainId);
        if (!uniqueTokens.has(key)) {
          uniqueTokens.set(key, { address: network.address.toLowerCase(), chainId });
        }
      });
    });

    return Array.from(uniqueTokens.values());
  }, [stableTokens]);

  const catalogEnabled = tokensWithPegRefs.some(({ chainId }) => supportsMorphoApiChainId(chainId));
  const catalog = usePriceCatalog(catalogEnabled, options);
  const missing = useMemo(() => {
    if (catalog.isPending) return [];
    return tokensWithPegRefs.filter(
      ({ address, chainId }) => supportsMorphoApiChainId(chainId) && !catalog.data?.has(getTokenPriceKey(address, chainId)),
    );
  }, [catalog.isPending, catalog.data, tokensWithPegRefs]);

  const client = useQueryClient();
  const fallback = useQuery({
    queryKey: tokenPriceKeys.batch(missing),
    queryFn: () => fetchMissingPrices(missing),
    // When the catalog gains a token, the backfill key changes. Seed only
    // overlapping chain/address quotes, and still refresh the new batch.
    initialData: () => {
      if (!missing.length) return undefined;
      const prior = client
        .getQueryCache()
        .findAll({ queryKey: [...tokenPriceKeys.all, 'batch'] })
        .filter((q) => q.state.dataUpdatedAt > Date.now() - TOKEN_PRICE_GC_TIME)
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
      const quotes = new Map<string, number>();
      const pending = new Set(missing.map(({ address, chainId }) => getTokenPriceKey(address, chainId)));
      for (const q of prior) {
        const scope = q.queryKey[2];
        if (!pending.size) break;
        if (!Array.isArray(scope)) continue;
        const batch = client.getQueryData<Map<string, number>>(q.queryKey);
        for (const key of scope) {
          // A newer confirmed absence supersedes older quotes for this pair.
          if (!pending.delete(key)) continue;
          const price = batch?.get(key);
          if (isFinitePositive(price)) quotes.set(key, price);
        }
      }
      return quotes.size ? quotes : undefined;
    },
    initialDataUpdatedAt: 0,
    enabled: missing.length > 0,
    staleTime: TOKEN_PRICE_STALE_TIME,
    gcTime: TOKEN_PRICE_GC_TIME,
    retry: false,
    ...options,
  });
  const priceEntries = useMemo(() => {
    const entries = new Map<string, TokenPriceCacheEntry>();
    for (const token of tokensWithPegRefs) {
      const key = getTokenPriceKey(token.address, token.chainId);
      entries.set(key, toCacheEntry(catalog.data?.get(key) ?? fallback.data?.get(key)));
    }
    return entries;
  }, [catalog.data, fallback.data, tokensWithPegRefs]);

  const needsMajorPrices = useMemo(() => {
    return stableTokens.some((token) => {
      const meta = findToken(token.address, token.chainId);
      return meta?.peg === TokenPeg.ETH || meta?.peg === TokenPeg.BTC;
    });
  }, [stableTokens]);

  const { data: majorPrices } = useQuery<MajorPrices, Error>({
    queryKey: ['majorPrices'],
    queryFn: fetchMajorPrices,
    enabled: visible && needsMajorPrices,
    staleTime: 60_000,
    gcTime: 5 * 60 * 1000,
    ...(options?.refetchOnWindowFocus === undefined ? {} : { refetchOnWindowFocus: options.refetchOnWindowFocus }),
    ...(options?.refetchOnReconnect === undefined ? {} : { refetchOnReconnect: options.refetchOnReconnect }),
  });

  const basePrices = useMemo(() => {
    const prices = new Map<string, number>();

    priceEntries.forEach((entry, key) => {
      if (isFinitePositive(entry.price)) {
        prices.set(key, entry.price);
      }
    });

    return prices;
  }, [priceEntries]);

  const pricesWithFallback = useMemo(() => {
    const resolvedPrices = new Map(basePrices);

    // Cache peg reference prices by chain
    const pegPricesByChain = new Map<string, number>();
    let globalEthPrice: number | undefined = majorPrices?.[TokenPeg.ETH];
    let globalBtcPrice: number | undefined = majorPrices?.[TokenPeg.BTC];

    tokensWithPegRefs.forEach((token) => {
      const meta = findToken(token.address, token.chainId);
      if (!meta?.peg || meta.peg === TokenPeg.USD) return;
      const key = getTokenPriceKey(token.address, token.chainId);
      const price = basePrices.get(key);
      if (!isFinitePositive(price)) return;

      const pegKey = getPegCacheKey(meta.peg, token.chainId);
      if (!pegPricesByChain.has(pegKey)) {
        pegPricesByChain.set(pegKey, price);
      }

      if (meta.peg === TokenPeg.ETH && !globalEthPrice) globalEthPrice = price;
      if (meta.peg === TokenPeg.BTC && !globalBtcPrice) globalBtcPrice = price;
    });

    const resolvePegPrice = (peg: TokenPeg, chainId: number): number | undefined => {
      if (peg === TokenPeg.USD) return 1;
      const chainKey = getPegCacheKey(peg, chainId);
      const chainPrice = pegPricesByChain.get(chainKey);
      if (isFinitePositive(chainPrice)) return chainPrice;
      if (peg === TokenPeg.ETH) return globalEthPrice;
      if (peg === TokenPeg.BTC) return globalBtcPrice;
      return undefined;
    };

    stableTokens.forEach((token) => {
      const key = getTokenPriceKey(token.address, token.chainId);
      if (resolvedPrices.has(key)) return;

      const meta = findToken(token.address, token.chainId);
      if (!meta?.peg) return;

      const fallbackPrice = resolvePegPrice(meta.peg, token.chainId);
      if (isFinitePositive(fallbackPrice)) {
        resolvedPrices.set(key, fallbackPrice);
      }
    });

    return resolvedPrices;
  }, [basePrices, stableTokens, tokensWithPegRefs, majorPrices]);

  const directPriceKeys = useMemo(() => {
    const keys = new Set<string>();

    priceEntries.forEach((entry, key) => {
      if (entry.direct && isFinitePositive(entry.price)) {
        keys.add(key);
      }
    });

    return keys;
  }, [priceEntries]);

  const unresolved = fallback.isSuccess && missing.some(({ address, chainId }) => !directPriceKeys.has(getTokenPriceKey(address, chainId)));
  return {
    prices: pricesWithFallback,
    directPriceKeys,
    isLoading: catalog.isLoading || fallback.isLoading,
    error: fallback.error ?? (catalogEnabled && (catalog.isRefetchError || unresolved) ? catalog.error : null),
  };
};

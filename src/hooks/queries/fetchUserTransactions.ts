import { supportsMorphoApiChainId } from '@/config/dataSources';
import { fetchMonarchAdaptersByAddress, isRecognizedMorphoMarketAdapterType } from '@/data-sources/monarch-api/vaults';
import { fetchMonarchUserTransactions } from '@/data-sources/monarch-api/user-transactions';
import { fetchMorphoTransactions } from '@/data-sources/morpho-api/transactions';
import { isSupportedChain, type SupportedNetworks } from '@/utils/networks';
import type { UserTransaction } from '@/utils/types';
import {
  compareUserTransactions,
  emptyTransactionResponse,
  type TransactionFilters,
  type TransactionResponse,
} from '@/utils/user-transactions';

const MAX_FALLBACK_PAGES = 50;
const MAX_MORPHO_MARKET_FILTER = 100;

const canUseMonarchTransactions = (filters: TransactionFilters): boolean => !filters.assetIds?.length;

const shouldFallbackOnEmptyMonarchHistory = async (filters: TransactionFilters): Promise<boolean> => {
  if (!isSupportedChain(filters.chainId) || filters.userAddress.length === 0) {
    return false;
  }

  const normalizedAddresses = Array.from(new Set(filters.userAddress.map((address) => address.toLowerCase()).filter(Boolean)));
  if (normalizedAddresses.length === 0) {
    return false;
  }

  try {
    const adapterDetails = await fetchMonarchAdaptersByAddress(normalizedAddresses, filters.chainId as SupportedNetworks);
    if (adapterDetails.length === 0) {
      return false;
    }

    return normalizedAddresses.every((address) =>
      adapterDetails.some(
        (adapterDetail) => adapterDetail.address === address && isRecognizedMorphoMarketAdapterType(adapterDetail.adapterType),
      ),
    );
  } catch (adapterLookupError) {
    console.warn(`Failed to resolve adapter metadata for chain ${filters.chainId}:`, adapterLookupError);
    return false;
  }
};

const fetchMorphoFallbackTransactions = async (filters: TransactionFilters, signal?: AbortSignal): Promise<TransactionResponse> => {
  const { chainId } = filters;

  if (!supportsMorphoApiChainId(chainId)) {
    return emptyTransactionResponse(`Morpho API does not support chain ${chainId}`);
  }

  try {
    return await fetchMorphoTransactions(filters, signal);
  } catch (morphoError) {
    signal?.throwIfAborted();
    const errorMsg = `Failed to fetch transactions from Morpho API: ${(morphoError as Error)?.message ?? 'Unknown error'}`;
    console.warn(`Morpho API failed for chain ${chainId}:`, morphoError);
    return emptyTransactionResponse(errorMsg);
  }
};

/**
 * Fetches user transactions for a single chain from Monarch or Morpho API.
 * For multi-chain queries, use useUserTransactionsQuery with paginate: true.
 *
 * @param filters - Transaction filters (chainId is required)
 * @returns Promise resolving to transaction response
 */
export async function fetchUserTransactions(filters: TransactionFilters, signal?: AbortSignal): Promise<TransactionResponse> {
  const { chainId } = filters;

  if (filters.userAddress.length === 0) {
    return emptyTransactionResponse();
  }

  if (!isSupportedChain(chainId)) {
    console.warn(`Unsupported chain: ${chainId}`);
    return emptyTransactionResponse(`Unsupported chain: ${chainId}`);
  }

  if (canUseMonarchTransactions(filters)) {
    try {
      const response = await fetchMonarchUserTransactions(filters, signal);
      signal?.throwIfAborted();
      const shouldFallbackOnEmpty = !response.error && response.items.length === 0 && (await shouldFallbackOnEmptyMonarchHistory(filters));
      if (!response.error && !shouldFallbackOnEmpty) {
        return response;
      }
    } catch (monarchError) {
      signal?.throwIfAborted();
      console.warn(`Monarch API failed for chain ${chainId}, falling back to Morpho API:`, monarchError);
    }
  }

  return fetchMorphoHistory(filters, signal);
}

export async function fetchAllUserTransactions(
  filters: TransactionFilters,
  pageSize = 1000,
  signal?: AbortSignal,
): Promise<TransactionResponse> {
  const frozenFilters: TransactionFilters = {
    ...filters,
    timestampLte: filters.timestampLte ?? Math.floor(Date.now() / 1000),
  };
  const { chainId } = filters;

  if (frozenFilters.userAddress.length === 0) {
    return emptyTransactionResponse();
  }

  if (!isSupportedChain(chainId)) {
    console.warn(`Unsupported chain: ${chainId}`);
    return emptyTransactionResponse(`Unsupported chain: ${chainId}`);
  }

  if (canUseMonarchTransactions(frozenFilters)) {
    try {
      const response = await fetchMonarchUserTransactions(
        {
          ...frozenFilters,
          first: undefined,
          skip: 0,
        },
        signal,
      );
      signal?.throwIfAborted();
      const shouldFallbackOnEmpty =
        !response.error && response.items.length === 0 && (await shouldFallbackOnEmptyMonarchHistory(frozenFilters));
      if (!response.error && !shouldFallbackOnEmpty) {
        return response;
      }
    } catch (monarchError) {
      signal?.throwIfAborted();
      console.warn(`Monarch API failed for chain ${chainId}, falling back to Morpho API:`, monarchError);
    }
  }

  return fetchMorphoHistory({ ...frozenFilters, first: undefined, skip: 0 }, signal, pageSize);
}

async function fetchMorphoHistory(
  filters: TransactionFilters,
  signal?: AbortSignal,
  paginationSize?: number,
): Promise<TransactionResponse> {
  // Morpho rejects more than 100 market IDs. In that case page the same
  // account, chain and time range once and apply the market scope before slicing.
  const keys = filters.marketUniqueKeys;
  const allowed = keys && keys.length > MAX_MORPHO_MARKET_FILTER ? new Set(keys.map((key) => key.toLowerCase())) : null;
  if (!allowed && paginationSize === undefined) return fetchMorphoFallbackTransactions(filters, signal);

  const pageSize = paginationSize ?? 1000;
  const allItems: UserTransaction[] = [];
  const query: TransactionFilters = {
    ...filters,
    timestampLte: filters.timestampLte ?? Math.floor(Date.now() / 1000),
    marketUniqueKeys: allowed ? undefined : keys,
    first: pageSize,
  };
  const skip = filters.skip ?? 0;
  const end = filters.first === undefined ? undefined : skip + filters.first;
  let totalPages = 1;
  for (let page = 0; page < totalPages; page++) {
    const response = await fetchMorphoFallbackTransactions({ ...query, skip: page * pageSize }, signal);
    if (response.error) return emptyTransactionResponse(response.error);
    if (!Number.isInteger(response.pageInfo?.countTotal) || (!response.items.length && page * pageSize < response.pageInfo.countTotal)) {
      return emptyTransactionResponse('Incomplete Morpho transaction history page');
    }
    if (page === 0) {
      totalPages = Math.ceil(response.pageInfo.countTotal / pageSize);
      if (totalPages > MAX_FALLBACK_PAGES) {
        return emptyTransactionResponse(`Fallback transaction history exceeded the safe pagination limit (${totalPages} pages)`);
      }
    }
    for (const tx of response.items) {
      if (!allowed || allowed.has(tx.data.market?.uniqueKey?.toLowerCase())) allItems.push(tx);
    }
  }

  allItems.sort(compareUserTransactions);
  const items = allItems.slice(skip, end);
  return { items, pageInfo: { count: items.length, countTotal: allItems.length }, error: null };
}

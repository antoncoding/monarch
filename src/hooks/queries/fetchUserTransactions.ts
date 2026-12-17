import { supportsMorphoApiChainId } from '@/config/dataSources';
import { fetchMonarchAdaptersByAddress, isRecognizedMorphoMarketAdapterType } from '@/data-sources/monarch-api/vaults';
import { fetchMonarchUserTransactions } from '@/data-sources/monarch-api/user-transactions';
import { fetchMorphoTransactions } from '@/data-sources/morpho-api/transactions';
import { isSupportedChain } from '@/utils/networks';
import type { UserTransaction } from '@/utils/types';
import {
  compareUserTransactions,
  emptyTransactionResponse,
  type TransactionFilters,
  type TransactionResponse,
} from '@/utils/user-transactions';

const MAX_FALLBACK_PAGES = 50;
const MAX_MORPHO_MARKET_FILTER = 100;

// Resolve empty adapter histories in one lookup, without querying every empty chain.
async function getAdapterChains(users: string[], chains: number[], signal?: AbortSignal): Promise<number[] | null> {
  const addresses = [...new Set(users.map((address) => address.toLowerCase()).filter(Boolean))];
  if (!addresses.length || !chains.length) return [];
  try {
    const adapters = await fetchMonarchAdaptersByAddress(addresses, chains, signal);
    return chains.filter((chainId) =>
      addresses.every((address) =>
        adapters.some(
          (adapter) =>
            adapter.chainId === chainId && adapter.address === address && isRecognizedMorphoMarketAdapterType(adapter.adapterType),
        ),
      ),
    );
  } catch (error) {
    signal?.throwIfAborted();
    console.warn('Adapter metadata unavailable', error);
    return null;
  }
}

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

  try {
    const response = await fetchMonarchUserTransactions(filters, [chainId], signal);
    signal?.throwIfAborted();
    if (!response.error) {
      if (response.items.length) return response;
      const adapters = await getAdapterChains(filters.userAddress, [chainId], signal);
      if (!adapters) return emptyTransactionResponse('Adapter metadata unavailable');
      if (!adapters.length) return response;
    }
  } catch (monarchError) {
    signal?.throwIfAborted();
    console.warn(`Monarch API failed for chain ${chainId}, falling back to Morpho API:`, monarchError);
  }

  return fetchMorphoHistory(filters, signal);
}

export async function fetchAllUserTransactions(
  filters: Omit<TransactionFilters, 'chainId'>,
  chainIds: number[],
  pageSize = 1000,
  signal?: AbortSignal,
  supplyOnly = false,
): Promise<TransactionResponse> {
  const networks = [...new Set(chainIds)];
  if (!networks.length || !filters.userAddress.length) return emptyTransactionResponse();
  if (!networks.every(isSupportedChain)) throw new Error('Unsupported transaction chain');
  const frozen = { ...filters, first: undefined, skip: 0, timestampLte: filters.timestampLte ?? Math.floor(Date.now() / 1000) };
  let indexed: TransactionResponse | undefined;
  let canIsolate = false;
  try {
    indexed = await fetchMonarchUserTransactions(frozen, networks, signal, supplyOnly);
    canIsolate = !!indexed.error;
  } catch (error) {
    signal?.throwIfAborted();
    canIsolate = error instanceof Error && (error.name === 'TimeoutError' || error.message.startsWith('Monarch API request failed: 504'));
    console.warn('Monarch user activity unavailable, checking fallback', error);
  }
  // Account activity is paged once across chains. Preserve the adapter fallback
  // only where that chain has no matching events.
  const items = indexed?.error ? [] : (indexed?.items ?? []);
  let error: string | null = null;
  const failedChainIds: number[] = [];
  let fallbackChains = networks;
  if (indexed && !indexed.error) {
    const populated = new Set(items.map((item) => item.chainId));
    const empty = networks.filter((id) => !populated.has(id));
    const adapters = await getAdapterChains(filters.userAddress, empty, signal);
    if (!adapters) {
      failedChainIds.push(...empty);
      error = 'Adapter metadata unavailable';
    }
    fallbackChains = adapters ?? [];
  }
  for (const chainId of fallbackChains) {
    signal?.throwIfAborted();
    // Etherlink has no Morpho fallback. Allow one page after a batch
    // timeout or page limit. A full page is incomplete, never a partial success.
    const fallback =
      canIsolate && networks.length > 1 && !supportsMorphoApiChainId(chainId)
        ? await fetchMonarchUserTransactions(frozen, [chainId], signal, supplyOnly, 1).catch(() => {
            signal?.throwIfAborted();
            return emptyTransactionResponse('Monarch transaction history unavailable');
          })
        : await fetchMorphoHistory({ ...frozen, chainId }, signal, pageSize);
    if (fallback.error) {
      failedChainIds.push(chainId);
      error ??= fallback.error;
    } else {
      items.push(...fallback.items);
    }
  }
  items.sort(compareUserTransactions);
  return { items, pageInfo: { count: items.length, countTotal: items.length }, error, failedChainIds };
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

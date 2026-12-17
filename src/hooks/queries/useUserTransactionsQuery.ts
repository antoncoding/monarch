import { FAILURE_COOLDOWN_MS, paginatedQueryOptions } from '@/utils/paginatedQueryOptions';
import { useQuery } from '@tanstack/react-query';
import { fetchAllUserTransactions, fetchUserTransactions } from './fetchUserTransactions';
import { ALL_SUPPORTED_NETWORKS } from '@/utils/networks';
import { type TransactionFilters, type TransactionResponse } from '@/utils/user-transactions';

/**
 * Filter options for the hook.
 * - For non-paginated queries: `chainId` is required (single chain)
 * - For paginated queries: `chainIds` can be used for multi-chain, or `chainId` for single chain
 */
type HookTransactionFilters = Omit<TransactionFilters, 'chainId'> & {
  chainId?: number;
  chainIds?: number[];
};

type UseUserTransactionsQueryOptions = {
  filters: HookTransactionFilters;
  enabled?: boolean;
  /**
   * When true, automatically paginates to fetch ALL transactions.
   * Required when using chainIds with multiple values.
   * For multi-chain queries, pages all chains together.
   */
  paginate?: boolean;
  /** Page size for pagination (default 1000) */
  pageSize?: number;
  supplyOnly?: boolean;
};

/**
 * Fetches user transactions from Monarch or Morpho API using React Query.
 *
 * Data fetching strategy:
 * - For non-paginated queries: requires single chainId, fetches with skip/first
 * - For paginated queries: can use multiple chainIds, pages all selected chains together
 * - Tries Monarch first when the requested filters are supported by Envio
 * - Falls back to Morpho API when Monarch is empty, unsupported, or fails
 */
export const useUserTransactionsQuery = (options: UseUserTransactionsQueryOptions) => {
  const { filters, enabled = true, paginate = false, pageSize = 1000 } = options;

  return useQuery<TransactionResponse, Error>({
    queryKey: [
      'user-transactions',
      filters.userAddress,
      filters.marketUniqueKeys,
      filters.chainId,
      filters.chainIds,
      filters.timestampGte,
      filters.timestampLte,
      filters.skip,
      filters.first,
      filters.hash,
      paginate,
      pageSize,
      ...(options.supplyOnly ? ['supply-only'] : []),
    ],
    queryFn: async ({ client, queryKey, signal }) => {
      if (paginate) {
        const chainIds = filters.chainIds ?? (filters.chainId ? [filters.chainId] : ALL_SUPPORTED_NETWORKS);
        const result = await fetchAllUserTransactions(filters, chainIds, pageSize, signal, options.supplyOnly);
        // Keep the previous complete page on a failed refresh. On first load
        // still let healthy chains calculate earnings independently.
        const previous = client.getQueryData<TransactionResponse>(queryKey);
        if (result.error && ((previous && !previous.error) || result.failedChainIds?.length === chainIds.length)) {
          throw new Error(result.error);
        }
        return result;
      }

      // Non-paginate mode: requires single chainId
      if (!filters.chainId) {
        throw new Error('chainId is required for non-paginated queries. Use paginate: true for multi-chain queries.');
      }

      // Simple case: fetch once with limit
      const result = await fetchUserTransactions(
        {
          ...filters,
          chainId: filters.chainId,
          first: filters.first ?? pageSize,
        },
        signal,
      );
      if (result.error) throw new Error(result.error);
      return result;
    },
    ...paginatedQueryOptions,
    enabled: enabled && filters.userAddress.length > 0,
    // A partial multi-chain response succeeds, but keep failed chains off the immediate reconnect path.
    staleTime: ({ state }) => (state.data?.error ? FAILURE_COOLDOWN_MS : 60_000),
    refetchOnWindowFocus: false,
  });
};

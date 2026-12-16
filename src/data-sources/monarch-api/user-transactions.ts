import { getAddress, isAddress } from 'viem';
import { buildEnvioUserTransactionsPageQuery } from '@/graphql/envio-queries';
import { type UserTransaction, UserTxTypes } from '@/utils/types';
import { emptyTransactionResponse, type TransactionFilters, type TransactionResponse } from '@/utils/user-transactions';
import { dedupeUserTransactions, sortUserTransactions } from '@/utils/user-transactions';
import { monarchGraphqlFetcher } from './fetchers';

const MAX_PAGES = 50;
const MONARCH_USER_TRANSACTIONS_BATCH_SIZE = 1_000;
const MONARCH_USER_TRANSACTIONS_TIMEOUT_MS = 15_000;

type MonarchUserActivityRow = {
  id: string;
  chainId: number;
  txHash: string;
  timestamp: string | number;
  market_id: string;
  assets: string;
  shares?: string;
};

type MonarchUserLiquidationRow = {
  id: string;
  chainId: number;
  txHash: string;
  timestamp: string | number;
  market_id: string;
  repaidAssets: string;
};

type MonarchUserTransactionsPageResponse = {
  data?: {
    supplies?: MonarchUserActivityRow[];
    withdraws?: MonarchUserActivityRow[];
    borrows?: MonarchUserActivityRow[];
    repays?: MonarchUserActivityRow[];
    supplyCollateral?: MonarchUserActivityRow[];
    withdrawCollateral?: MonarchUserActivityRow[];
    liquidations?: MonarchUserLiquidationRow[];
  };
};

const toTimestamp = (value: string | number): number => {
  return typeof value === 'number' ? value : Number(value);
};

const getEventCursor = (id: string, expectedChainId: number): Pick<UserTransaction, 'blockNumber' | 'logIndex'> => {
  const [chainId, blockNumber, logIndex, ...rest] = id.split('_');
  if (rest.length > 0 || Number(chainId) !== expectedChainId || !blockNumber || !logIndex) {
    return {};
  }

  const parsedBlockNumber = Number(blockNumber);
  const parsedLogIndex = Number(logIndex);
  if (!Number.isSafeInteger(parsedBlockNumber) || !Number.isSafeInteger(parsedLogIndex)) {
    return {};
  }

  return { blockNumber: parsedBlockNumber, logIndex: parsedLogIndex };
};

const mapActivityRows = (rows: MonarchUserActivityRow[] | undefined, type: UserTxTypes): UserTransaction[] => {
  return (rows ?? []).map((row) => ({
    id: row.id,
    chainId: row.chainId,
    ...getEventCursor(row.id, row.chainId),
    hash: row.txHash,
    timestamp: toTimestamp(row.timestamp),
    type,
    data: {
      __typename: type,
      shares: row.shares ?? '0',
      assets: row.assets,
      market: {
        uniqueKey: row.market_id,
      },
    },
  }));
};

const mapLiquidationRows = (rows: MonarchUserLiquidationRow[] | undefined): UserTransaction[] => {
  return (rows ?? []).map((row) => ({
    id: row.id,
    chainId: row.chainId,
    ...getEventCursor(row.id, row.chainId),
    hash: row.txHash,
    timestamp: toTimestamp(row.timestamp),
    type: UserTxTypes.MarketLiquidation,
    data: {
      __typename: UserTxTypes.MarketLiquidation,
      shares: '0',
      assets: row.repaidAssets,
      market: {
        uniqueKey: row.market_id,
      },
    },
  }));
};

const shouldContinuePaging = (response: MonarchUserTransactionsPageResponse, limit: number): boolean => {
  const data = response.data;
  if (!data) {
    return false;
  }

  return [data.supplies, data.withdraws, data.borrows, data.repays, data.supplyCollateral, data.withdrawCollateral, data.liquidations].some(
    (rows) => (rows?.length ?? 0) >= limit,
  );
};

const fetchMonarchUserTransactionsPage = async (
  query: string,
  variables: Record<string, unknown>,
): Promise<MonarchUserTransactionsPageResponse> => {
  return await monarchGraphqlFetcher<MonarchUserTransactionsPageResponse>(query, variables, {
    timeoutMs: MONARCH_USER_TRANSACTIONS_TIMEOUT_MS,
  });
};

const getUserAddressVariants = (userAddresses: string[]): string[] => {
  const variants = new Set<string>();

  for (const address of userAddresses) {
    if (!address) {
      continue;
    }

    variants.add(address);
    variants.add(address.toLowerCase());

    if (isAddress(address)) {
      variants.add(getAddress(address));
    }
  }

  return Array.from(variants);
};

export const fetchMonarchUserTransactions = async (
  filters: Omit<TransactionFilters, 'chainId'>,
  chainIds: number[],
): Promise<TransactionResponse> => {
  if (!chainIds.length || !filters.userAddress.length) return emptyTransactionResponse();
  const effectiveTimestampLte = filters.timestampLte ?? Math.floor(Date.now() / 1000);
  const requestedSkip = filters.skip ?? 0;
  const requestedFirst = filters.first;
  const boundedResultSize = requestedFirst === undefined ? undefined : requestedSkip + requestedFirst;
  if (boundedResultSize === 0) {
    return emptyTransactionResponse();
  }

  const query = buildEnvioUserTransactionsPageQuery({
    useHashFilter: Boolean(filters.hash),
    useMarketFilter: Boolean(filters.marketUniqueKeys?.length),
    useTimestampGte: filters.timestampGte !== undefined && filters.timestampGte !== null,
    useTimestampLte: true,
  });
  const variables: Record<string, unknown> = {
    chainIds,
    userAddresses: getUserAddressVariants(filters.userAddress),
    limit: boundedResultSize ?? MONARCH_USER_TRANSACTIONS_BATCH_SIZE,
    offset: 0,
    timestampLte: effectiveTimestampLte,
  };

  if (filters.marketUniqueKeys?.length) {
    variables.marketIds = filters.marketUniqueKeys;
  }

  if (filters.timestampGte !== undefined && filters.timestampGte !== null) {
    variables.timestampGte = filters.timestampGte;
  }

  if (filters.hash) {
    variables.hash = filters.hash;
  }

  const allTransactions: UserTransaction[] = [];

  // Each chain used to have its own history budget. Keep that allowance
  // without querying networks in parallel or replaying earlier pages.
  let pageCount = boundedResultSize === undefined ? MAX_PAGES : 1;
  for (let page = 0; page < pageCount; page++) {
    variables.offset = page * MONARCH_USER_TRANSACTIONS_BATCH_SIZE;

    const response = await monarchGraphqlFetcher<MonarchUserTransactionsPageResponse>(query, variables, {
      signal,
      timeoutMs: MONARCH_USER_TRANSACTIONS_TIMEOUT_MS,
    });
    const data = response.data;
    if (
      !data ||
      ![data.supplies, data.withdraws, data.borrows, data.repays, data.supplyCollateral, data.withdrawCollateral, data.liquidations].every(
        Array.isArray,
      )
    ) {
      throw new Error('Monarch user activity unavailable');
    }

    allTransactions.push(
      ...mapActivityRows(data?.supplies, UserTxTypes.MarketSupply),
      ...mapActivityRows(data?.withdraws, UserTxTypes.MarketWithdraw),
      ...mapActivityRows(data?.borrows, UserTxTypes.MarketBorrow),
      ...mapActivityRows(data?.repays, UserTxTypes.MarketRepay),
      ...mapActivityRows(data?.supplyCollateral, UserTxTypes.MarketSupplyCollateral),
      ...mapActivityRows(data?.withdrawCollateral, UserTxTypes.MarketWithdrawCollateral),
      ...mapLiquidationRows(data?.liquidations),
    );

    if (boundedResultSize !== undefined) {
      break;
    }

    const hasNextPage = shouldContinuePaging(response, MONARCH_USER_TRANSACTIONS_BATCH_SIZE);
    if (!hasNextPage) {
      break;
    }

    if (page === pageCount - 1) {
      // Only networks that actually contributed activity earn extra pages.
      const activeChains = new Set(allTransactions.map((tx) => tx.chainId));
      pageCount = MAX_PAGES * Math.min(activeChains.size, chainIds.length);
      if (page + 1 >= pageCount) return emptyTransactionResponse('Monarch user transaction history exceeded the safe pagination limit');
    }
  }

  const dedupedTransactions = sortUserTransactions(dedupeUserTransactions(allTransactions));

  const skip = requestedSkip;
  const first = filters.first ?? dedupedTransactions.length;
  const items = dedupedTransactions.slice(skip, skip + first);

  return {
    items,
    pageInfo: {
      count: items.length,
      countTotal: dedupedTransactions.length,
    },
    error: null,
  };
};

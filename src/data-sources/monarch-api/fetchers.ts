import { createReadQueue } from '@/utils/read-queue';
import { getMonarchApiAuthHeaders } from '@/utils/monarchApiAuth';

type GraphQLVariables = Record<string, unknown>;

type GraphQLError = {
  message?: string;
};

type MonarchGraphqlFetcherOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

const MONARCH_GRAPHQL_API_ENDPOINT = process.env.NEXT_PUBLIC_MONARCH_API_NEW;

// Polling guards only stop the next interval. Gate every page, including
// continuations of a request that started before the tab was hidden.
export const monarchRead = createReadQueue(4, 50);
const DEFAULT_READ_TIMEOUT_MS = 30_000;

// A stalled read must not hold one of the queue's slots indefinitely.
export function monarchReadSignal(signal?: AbortSignal, timeoutMs = DEFAULT_READ_TIMEOUT_MS) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// These scans are ordered by user (when present), chain and market. A
// repeated full page means the indexer ignored the offset. Stop before
// queuing more reads or treating a partial scan as a complete snapshot.
export function checkMarketPage(seen: Set<string>, first: { user?: string; chainId: number; marketId: string }) {
  const key = `${first.user ?? ''}:${first.chainId}:${first.marketId}`;
  if (seen.has(key)) throw new Error('Monarch market pagination did not advance');
  seen.add(key);
}

export const monarchGraphqlFetcher = async <T extends Record<string, unknown>>(
  query: string,
  variables: GraphQLVariables = {},
  options: MonarchGraphqlFetcherOptions = {},
): Promise<T> => {
  if (!MONARCH_GRAPHQL_API_ENDPOINT) {
    throw new Error('Monarch GraphQL client not configured');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...getMonarchApiAuthHeaders(),
  };

  return monarchRead(async () => {
    const response = await fetch(MONARCH_GRAPHQL_API_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query,
        variables,
      }),
      cache: 'no-store',
      signal: monarchReadSignal(options.signal, options.timeoutMs),
    });

    if (!response.ok) {
      throw new Error(`Monarch API request failed: ${response.status} ${response.statusText}`);
    }

    const result = (await response.json()) as T & { errors?: GraphQLError[] };

    if (result.errors && result.errors.length > 0) {
      const message =
        result.errors
          .map((error) => error.message)
          .filter(Boolean)
          .join('; ') || 'Unknown Monarch GraphQL error';
      throw new Error(message);
    }

    return result;
  }, options.signal);
};

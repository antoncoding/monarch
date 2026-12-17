import storage from 'local-storage-fallback';
import { DATA_API_BASE_URL } from '@/utils/urls';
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
const monarchRead = createReadQueue(4, 50);
const DEFAULT_READ_TIMEOUT_MS = 30_000;

// A stalled read must not hold one of the queue's slots indefinitely.
function monarchReadSignal(signal?: AbortSignal, timeoutMs = DEFAULT_READ_TIMEOUT_MS) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// The data API has a separate quota from the indexer. Stale queries can all
// resume together, so admit each page separately and check Retry-After on dispatch.
const dataRead = createReadQueue(2, 200);
const DATA_RETRY_KEY = 'monarch_data_api_retry_at';
const DATA_RETRY_MS = 60_000;
let retryAt = 0;

/** Return the JSON payload on success. Callers validate resource-specific
 * fields and distinguish empty lists from errors. HTTP and decode failures reject. */
export function fetchMonarchData<T = unknown>(
  path: `/v1/${string}`,
  { signal, timeoutMs, body }: { signal?: AbortSignal; timeoutMs?: number; body?: object } = {},
): Promise<T> {
  return dataRead(async () => {
    if (!DATA_API_BASE_URL) throw new Error('NEXT_PUBLIC_DATA_API_BASE_URL is required.');
    try {
      const stored = Number(storage.getItem(DATA_RETRY_KEY));
      if (Number.isFinite(stored)) retryAt = Math.max(retryAt, stored);
    } catch {
      // Use the in-memory deadline when storage is unavailable.
    }
    if (Date.now() < retryAt) throw new Error('Monarch data API rate limit cooldown (429)');
    const response = await fetch(`${DATA_API_BASE_URL}${path}`, {
      signal: monarchReadSignal(signal, timeoutMs),
      headers: { ...getMonarchApiAuthHeaders(), ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    if (response.status === 429) {
      const header = response.headers.get('Retry-After');
      const seconds = Number(header);
      const until = Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(header ?? '');
      retryAt = Math.max(retryAt, until > Date.now() ? until : Date.now() + DATA_RETRY_MS);
      try {
        storage.setItem(DATA_RETRY_KEY, String(retryAt));
      } catch {
        // The tab-local cooldown still applies.
      }
    }
    if (!response.ok) throw new Error(`Monarch data API request failed for ${path}: ${response.status}`);
    return response.json();
  }, signal);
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

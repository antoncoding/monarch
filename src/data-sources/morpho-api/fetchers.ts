import { createReadQueue } from '@/utils/read-queue';
import storage from 'local-storage-fallback';
import { z } from 'zod';

type MorphoGraphqlFetcherOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
};

type MorphoGraphqlError = {
  message?: string;
  path?: unknown[];
  status?: string;
};

type MorphoGraphqlResponse<T> = T & {
  errors?: MorphoGraphqlError[];
};

const MORPHO_BLUE_API_URL = 'https://blue-api.morpho.org/graphql';
const MORPHO_READ_API_URL = 'https://api.morpho.org';
const RATE_LIMIT_STORAGE_KEY = 'monarch_morpho_rate_limit_until';
const GRAPHQL_NETWORK_BACKOFF_KEY = 'monarch_morpho_graphql_network_backoff_until';
const NETWORK_BACKOFF_MS = 30_000;
let graphqlBackoffUntil = 0;
const DEFAULT_RETRY_AFTER_MS = 10 * 60 * 1000;
let rateLimitedUntil = 0;
// Admit requests before starting their timeouts and recheck the shared
// cooldown at dispatch so a 429 also stops pending reads.
const morphoRead = createReadQueue(2, 250);

// Morpho's public limit is per IP, including 834 requests in ten minutes.
// Leave room for an OPTIONS request per read and other clients on that IP.
const READ_WINDOW_KEY = 'monarch_morpho_starts_v1';
const MAX_READS = 350;
const WINDOW_MS = 10 * 60 * 1000;
let starts: number[] = [];

function reserveRead(): boolean {
  const now = Date.now();
  const recent = (t: number) => Number.isFinite(t) && t <= now && t > now - WINDOW_MS;
  starts = starts.filter(recent);
  try {
    const stored: unknown = JSON.parse(storage.getItem(READ_WINDOW_KEY) ?? 'null');
    if (Array.isArray(stored)) {
      const shared = stored.filter(recent);
      // A read-only or full store can lag behind this tab.
      if (shared.length >= starts.length) starts = shared;
    }
  } catch {
    // Keep the per-tab window when browser storage is unavailable.
  }
  if (starts.length >= MAX_READS) return false;
  starts.push(now);
  try {
    storage.setItem(READ_WINDOW_KEY, JSON.stringify(starts));
  } catch {
    // The in-memory limit still applies.
  }
  return true;
}

// A cooldown, cancellation or visibility change may arrive while waiting for
// another tab. Check them and start fetch synchronously on grant. Returning
// void from the lock callback releases the lock before the network settles.
async function queueMorphoRead<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const dispatch = async () => {
    signal?.throwIfAborted();
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    return { value: await read() };
  };
  const run = () => {
    if (typeof document === 'undefined' || typeof navigator === 'undefined' || !navigator.locks) return dispatch();
    return new Promise<{ value: T } | undefined>((resolve) => {
      const start = () => {
        resolve(dispatch());
      };
      void navigator.locks.request(READ_WINDOW_KEY, start).catch(start);
    });
  };
  // Return the slot to the queue if the tab hid during lock acquisition.
  for (;;) {
    const result = await morphoRead(run, signal);
    if (result) return result.value;
  }
}

// GraphQL and REST share an IP quota. Keep the server's cooldown across routes,
// tabs and reloads; storage is only a browser hint, never required for requests.
async function fetchMorphoApi(url: string, init?: RequestInit): Promise<Response> {
  try {
    const storedUntil = Number(storage.getItem(RATE_LIMIT_STORAGE_KEY));
    if (Number.isFinite(storedUntil)) rateLimitedUntil = Math.max(rateLimitedUntil, storedUntil);
  } catch {
    // The in-memory deadline still applies when browser storage is unavailable.
  }
  if (Date.now() < rateLimitedUntil) {
    throw new Error('Network response was not ok from Morpho API: 429 rate limit cooldown');
  }

  if (rateLimitedUntil > 0) {
    rateLimitedUntil = 0;
    try {
      storage.removeItem(RATE_LIMIT_STORAGE_KEY);
    } catch {
      // Expiry also works without storage.
    }
  }
  // A rejected preflight surfaces only as a fetch TypeError. Pause that
  // origin briefly across tabs, without declaring a 429 or disabling REST.
  const browserGraphql = typeof document !== 'undefined' && url === MORPHO_BLUE_API_URL;
  if (browserGraphql) {
    try {
      const stored = Number(storage.getItem(GRAPHQL_NETWORK_BACKOFF_KEY));
      if (Number.isFinite(stored)) graphqlBackoffUntil = Math.max(graphqlBackoffUntil, stored);
    } catch {
      // Use the in-memory deadline if storage is unavailable.
    }
    if (Date.now() < graphqlBackoffUntil) throw new TypeError('Morpho GraphQL temporarily unreachable');
  }

  if (typeof document !== 'undefined' && !reserveRead()) {
    throw new Error('Network response was not ok from Morpho API: browser request limit reached');
  }
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (browserGraphql && error instanceof TypeError && !init?.signal?.aborted) {
      graphqlBackoffUntil = Date.now() + NETWORK_BACKOFF_MS;
      try {
        storage.setItem(GRAPHQL_NETWORK_BACKOFF_KEY, String(graphqlBackoffUntil));
      } catch {
        // The in-memory deadline still applies.
      }
    }
    throw error;
  }
  if (response.status === 429) {
    const retryAfter = response.headers.get('Retry-After');
    const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
    const deadline = Number.isFinite(seconds) && seconds >= 0 ? Date.now() + seconds * 1000 : Date.parse(retryAfter ?? '');
    rateLimitedUntil = Math.max(rateLimitedUntil, deadline > Date.now() ? deadline : Date.now() + DEFAULT_RETRY_AFTER_MS);
    try {
      storage.setItem(RATE_LIMIT_STORAGE_KEY, String(rateLimitedUntil));
    } catch {
      // Requests remain paused in this tab if storage is blocked or full.
    }
  }
  if (!response.ok) {
    throw new Error(`Network response was not ok from Morpho API: ${response.status} ${response.statusText}`);
  }
  return response;
}

/** REST envelopes stay unknown until the resource caller validates its schema.
 * Empty lists are confirmed absence; HTTP, decoding and schema failures reject.
 */
export async function morphoReadApiFetcher(path: string, params = new URLSearchParams(), signal?: AbortSignal): Promise<unknown> {
  const query = params.toString();
  return queueMorphoRead(async () => {
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetchMorphoApi(`${MORPHO_READ_API_URL}${path}${query ? `?${query}` : ''}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return response.json();
  }, signal);
}

const pageSchema = z.object({ data: z.array(z.unknown()), cursor: z.string().min(1).nullable() });

/** A failed page cannot confirm absence. Only a terminal cursor completes a list. */
export async function fetchMorphoList(path: string, filters: Record<string, string>, signal?: AbortSignal): Promise<unknown[]> {
  const params = new URLSearchParams(filters);
  const cursors = new Set<string>();
  const rows: unknown[] = [];
  for (;;) {
    const page = pageSchema.safeParse(await morphoReadApiFetcher(path, params, signal));
    if (!page.success) throw new Error(`Morpho list unavailable for ${path}`);
    rows.push(...page.data.data);
    const { cursor } = page.data;
    if (cursor === null) return rows;
    if (cursors.has(cursor)) throw new Error('Morpho pagination did not advance');
    cursors.add(cursor);
    params.set('cursor', cursor);
  }
}

const formatGraphqlError = (error: MorphoGraphqlError): string => {
  const parts = [error.message ?? 'Unknown GraphQL error'];

  if (error.status) {
    parts.push(`status=${error.status}`);
  }

  if (Array.isArray(error.path) && error.path.length > 0) {
    parts.push(`path=${error.path.join('.')}`);
  }

  return parts.join(' ');
};

/**
 * Returns the GraphQL envelope, preserving partial data for NOT_FOUND-only errors.
 * Returns null only for confirmed NOT_FOUND without data. Transport, decoding,
 * malformed-envelope, and other GraphQL failures reject; null never means outage.
 * Callers distinguish explicit nullable entities from missing required fields.
 */
export const morphoGraphqlFetcher = <T extends Record<string, unknown>>(
  query: string,
  variables: Record<string, unknown>,
  options: MorphoGraphqlFetcherOptions = {},
): Promise<T | null> => queueMorphoRead(() => requestGraphql<T>(query, variables, options.timeoutMs, options.signal), options.signal);

async function requestGraphql<T extends Record<string, unknown>>(
  query: string,
  variables: Record<string, unknown>,
  timeoutMs = 15_000,
  signal?: AbortSignal,
): Promise<T | null> {
  const abortController = timeoutMs ? new AbortController() : undefined;
  const timeoutId = timeoutMs
    ? globalThis.setTimeout(() => {
        abortController?.abort();
      }, timeoutMs)
    : null;

  try {
    const response = await fetchMorphoApi(MORPHO_BLUE_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      cache: 'no-store', // Disable browser caching to ensure fresh data
      signal: abortController && signal ? AbortSignal.any([signal, abortController.signal]) : (signal ?? abortController?.signal),
    });

    const result = (await response.json()) as MorphoGraphqlResponse<T> | null;
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('Invalid GraphQL response from Morpho API');
    }

    if (Array.isArray(result.errors) && result.errors.length > 0) {
      // One missing entity must not mask a simultaneous service/auth/schema failure.
      const onlyNotFoundErrors = result.errors.every((error) => error.status?.includes('NOT_FOUND'));
      if (!onlyNotFoundErrors) {
        throw new Error(`GraphQL error from Morpho API: ${result.errors.map(formatGraphqlError).join('; ')}`);
      }
      if (result.data === null || result.data === undefined) {
        return null;
      }
    }

    if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
      throw new Error('Invalid GraphQL data from Morpho API');
    }

    return result;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === 'AbortError' && timeoutMs) {
      throw new Error(`Network response was not ok from Morpho API: timeout after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    if (timeoutId) {
      globalThis.clearTimeout(timeoutId);
    }
  }
}

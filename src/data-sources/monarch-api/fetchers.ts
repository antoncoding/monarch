import { createReadQueue } from '@/utils/read-queue';
import { getMonarchApiAuthHeaders } from '@/utils/monarchApiAuth';

type GraphQLVariables = Record<string, unknown>;

type GraphQLError = {
  message?: string;
};

type MonarchGraphqlFetcherOptions = {
  timeoutMs?: number;
};

const MONARCH_GRAPHQL_API_ENDPOINT = process.env.NEXT_PUBLIC_MONARCH_API_NEW;

const indexerRead = createReadQueue(4, 170);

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

  // The deadline covers the request and body, never another read's queue time.
  return indexerRead(async () => {
    const response = await fetch(MONARCH_GRAPHQL_API_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query,
        variables,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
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
  });
};

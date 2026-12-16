'use client';

import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type QueryProviderProps = {
  children: ReactNode;
};

// Create a single QueryClient with merged configuration from both previous clients
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // From ClientProviders - good for caching and UX
      staleTime: 30_000, // 30 seconds
      refetchOnWindowFocus: false,
      refetchIntervalInBackground: false,

      retry: (failureCount, error) => {
        // Don't retry on GraphQL errors, network errors, or client errors
        // A rate-limited CORS preflight surfaces as TypeError, without an HTTP status.
        if (error instanceof TypeError || error?.message?.includes('GraphQL') || error?.message?.includes('Network response was not ok')) {
          return false;
        }
        // Retry up to 2 times for other errors
        return failureCount < 2;
      },
      retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30_000),

      throwOnError: false,
    },
    mutations: {
      throwOnError: false,
    },
  },
});

export function QueryProvider({ children }: QueryProviderProps) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

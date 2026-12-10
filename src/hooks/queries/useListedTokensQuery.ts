import { useQuery } from '@tanstack/react-query';
import { fetchListedTokens, type ListedTokenCatalog } from '@/data-sources/monarch-api/listed-tokens';
import { usePersistedApiResponse } from '@/hooks/usePersistedApiResponse';
import { DATA_API_BASE_URL } from '@/utils/urls';

const cacheKey = `morpho-listed-tokens:v1:${DATA_API_BASE_URL}`;
const refreshInterval = 30 * 60 * 1000;

export function useListedTokensQuery(poll: boolean) {
  const { entry, isReady, write } = usePersistedApiResponse<ListedTokenCatalog>(cacheKey);
  return useQuery({
    queryKey: ['morpho-listed-tokens', isReady, DATA_API_BASE_URL],
    enabled: isReady,
    initialData: entry?.data,
    initialDataUpdatedAt: entry?.updatedAt,
    queryFn: async () => {
      const fetched = await fetchListedTokens();
      const data = entry && entry.data.updatedAt > fetched.updatedAt ? entry.data : fetched;
      write({ data, updatedAt: Date.now() });
      return data;
    },
    staleTime: refreshInterval,
    refetchInterval: poll ? refreshInterval : false,
    retry: false,
  });
}

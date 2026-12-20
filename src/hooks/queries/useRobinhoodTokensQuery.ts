import { useMarketPageRefresh } from './useMarketPageRefresh';
import { fetchMetadata } from '@/utils/read-queue';
import { useQuery } from '@tanstack/react-query';
import { robinhoodStockTokensSchema } from '@/data-sources/robinhood-api/assets';
import { robinhood } from '@/utils/networks';
import { findToken, type ERC20Token } from '@/utils/tokens';

const STALE_TIME_MS = 30 * 60 * 1_000;

export const useRobinhoodTokensQuery = (enabled = false) =>
  useQuery({
    queryKey: ['robinhood-stock-tokens'],
    queryFn: async ({ signal }): Promise<ERC20Token[]> => {
      const response = await fetchMetadata('/api/robinhood-tokens', { signal, priority: 'low' });
      if (!response.ok) throw new Error(`Robinhood Stock Token catalog request failed: ${response.status}.`);
      const tokens = robinhoodStockTokensSchema.parse(await response.json());

      return tokens.flatMap(({ address, symbol, decimals, logoUrl }) =>
        findToken(address, robinhood.id)
          ? []
          : [
              {
                symbol,
                decimals,
                img: logoUrl,
                networks: [{ chain: robinhood, address }],
                isFactoryToken: true,
                protocol: { name: 'Robinhood' },
                source: 'external',
              },
            ],
      );
    },
    enabled,
    staleTime: STALE_TIME_MS,
    refetchInterval: STALE_TIME_MS,
    ...useMarketPageRefresh(),
    retry: false,
  });

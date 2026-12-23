import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { clearPersistedApiResponses, type CachedApiResponse } from '@/utils/persistedApiResponseCache';
import { isNewerMarketState } from '@/utils/market-spot-rates';
import { getMarketDetailCacheKey } from '@/utils/marketDetailCacheKey';
import type { Market } from '@/utils/types';

type ApiResponseCacheState = {
  marketDetailsByKey: Record<string, CachedApiResponse<Market>>;
};

type ApiResponseCacheActions = {
  clearCache: () => void;
  removeMarketDetail: (key: string) => void;
  setMarketDetails: (markets: Market[]) => void;
};

type ApiResponseCacheStore = ApiResponseCacheState & ApiResponseCacheActions;

const MAX_MARKET_DETAILS_CACHE_ENTRIES = 100;

const DEFAULT_STATE: ApiResponseCacheState = {
  marketDetailsByKey: {},
};

const trimCacheEntries = <T>(entries: Record<string, CachedApiResponse<T>>, maxEntries: number): Record<string, CachedApiResponse<T>> => {
  const sortedEntries = Object.entries(entries).sort(([, left], [, right]) => right.updatedAt - left.updatedAt);

  return Object.fromEntries(sortedEntries.slice(0, maxEntries));
};

export const useApiResponseCache = create<ApiResponseCacheStore>()(
  persist(
    (set, get) => ({
      ...DEFAULT_STATE,

      clearCache: () => {
        set(DEFAULT_STATE);
        void clearPersistedApiResponses();
      },
      removeMarketDetail: (key) =>
        set((state) => {
          const marketDetailsByKey = { ...state.marketDetailsByKey };
          delete marketDetailsByKey[key];
          return { marketDetailsByKey };
        }),
      setMarketDetails: (markets) => {
        const entries = { ...get().marketDetailsByKey };
        const updatedAt = Date.now();
        let changed = false;
        // Don't keep reinserting rows that the same batch would immediately evict.
        for (const data of markets.slice(0, MAX_MARKET_DETAILS_CACHE_ENTRIES)) {
          const key = getMarketDetailCacheKey(data.morphoBlue.chain.id, data.uniqueKey);
          const previous = entries[key]?.data;
          if (previous && !isNewerMarketState(data.state, previous.state)) continue;
          changed = true;
          entries[key] = { data, updatedAt };
        }
        if (changed) set({ marketDetailsByKey: trimCacheEntries(entries, MAX_MARKET_DETAILS_CACHE_ENTRIES) });
      },
    }),
    {
      name: 'monarch_store_apiResponseCache',
      version: 5,
      partialize: (state) => ({
        marketDetailsByKey: state.marketDetailsByKey,
      }),
      migrate: (state) => {
        if (!state || typeof state !== 'object') {
          return DEFAULT_STATE;
        }

        const persistedState = state as Partial<ApiResponseCacheState>;

        return {
          marketDetailsByKey: persistedState.marketDetailsByKey ?? DEFAULT_STATE.marketDetailsByKey,
        };
      },
    },
  ),
);

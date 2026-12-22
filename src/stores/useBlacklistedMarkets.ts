import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { blacklistedMarkets as defaultBlacklistedMarkets } from '@/utils/markets';

export type BlacklistedMarket = {
  uniqueKey: string;
  chainId: number;
  reason?: string;
  addedAt: number;
};

export const getBlacklistedMarketKeys = (
  customBlacklistedMarkets: readonly Pick<BlacklistedMarket, 'uniqueKey'>[],
  includeDefaults = true,
): Set<string> => {
  return new Set(
    [...(includeDefaults ? defaultBlacklistedMarkets : []), ...customBlacklistedMarkets.map((market) => market.uniqueKey)].map((key) =>
      key.toLowerCase(),
    ),
  );
};

type BlacklistedMarketsState = {
  customBlacklistedMarkets: BlacklistedMarket[];
  showBlacklistedPositions: boolean;
};

type BlacklistedMarketsActions = {
  addBlacklistedMarket: (uniqueKey: string, chainId: number, reason?: string) => boolean;
  removeBlacklistedMarket: (uniqueKey: string) => void;
  setShowBlacklistedPositions: (show: boolean) => void;
  isCustomBlacklisted: (uniqueKey: string) => boolean;
  isDefaultBlacklisted: (uniqueKey: string) => boolean;
};

type BlacklistedMarketsStore = BlacklistedMarketsState & BlacklistedMarketsActions;

/**
 * Zustand store for blacklisted markets.
 * Automatically persisted to localStorage.
 */
export const useBlacklistedMarkets = create<BlacklistedMarketsStore>()(
  persist(
    (set, get) => ({
      customBlacklistedMarkets: [],
      showBlacklistedPositions: false,

      addBlacklistedMarket: (uniqueKey, chainId, reason) => {
        if (get().isCustomBlacklisted(uniqueKey)) {
          return false;
        }

        const newMarket: BlacklistedMarket = {
          uniqueKey,
          chainId,
          reason,
          addedAt: Date.now(),
        };

        set((prevState) => ({
          customBlacklistedMarkets: [...prevState.customBlacklistedMarkets, newMarket],
        }));

        return true;
      },

      removeBlacklistedMarket: (uniqueKey) => {
        const key = uniqueKey.toLowerCase();
        set((state) => ({
          customBlacklistedMarkets: state.customBlacklistedMarkets.filter((market) => market.uniqueKey.toLowerCase() !== key),
        }));
      },

      setShowBlacklistedPositions: (show) => set({ showBlacklistedPositions: show }),

      isCustomBlacklisted: (uniqueKey) => {
        const key = uniqueKey.toLowerCase();
        return get().customBlacklistedMarkets.some((market) => market.uniqueKey.toLowerCase() === key);
      },

      isDefaultBlacklisted: (uniqueKey) => {
        return defaultBlacklistedMarkets.includes(uniqueKey.toLowerCase());
      },
    }),
    {
      name: 'monarch_store_blacklistedMarkets',
      partialize: (state) => ({
        // Only persist customBlacklistedMarkets, not the cache
        customBlacklistedMarkets: state.customBlacklistedMarkets,
        showBlacklistedPositions: state.showBlacklistedPositions,
      }),
    },
  ),
);

import { create } from 'zustand';
import { type MarketSelection, marketSelection } from '@/features/markets/market-filter-selection';
import type { PriceFeedVendors } from '@/utils/oracle';

/**
 * Session-only filter state for the markets page.
 *
 * Persisted market selections (network, loan asset, collateral, discovery)
 * live in useMarketFilterPreferences. This store holds transient filters that
 * should reset naturally between sessions or when the user clears the page.
 */
type MarketsFiltersState = {
  selectedOracles: MarketSelection<PriceFeedVendors>;
  searchQuery: string;
  trendingMode: boolean; // Official growing filter (legacy API key)
  customTagMode: boolean; // User's custom tag filter
  starredOnly: boolean; // Show only starred markets
};

type MarketsFiltersActions = {
  setSelectedOracles: (oracles: MarketSelection<PriceFeedVendors>) => void;
  setSearchQuery: (query: string) => void;
  toggleTrendingMode: () => void;
  toggleCustomTagMode: () => void;
  toggleStarredOnly: () => void;
  resetFilters: () => void;
};

type MarketsFiltersStore = MarketsFiltersState & MarketsFiltersActions;

const DEFAULT_STATE: MarketsFiltersState = {
  selectedOracles: marketSelection(),
  searchQuery: '',
  trendingMode: false,
  customTagMode: false,
  starredOnly: false,
};

/**
 * Zustand store for market filters (temporary, resets on refresh).
 *
 * @example
 * ```tsx
 * const { searchQuery, setSearchQuery, resetFilters } = useMarketsFilters();
 * ```
 */
export const useMarketsFilters = create<MarketsFiltersStore>()((set) => ({
  ...DEFAULT_STATE,

  setSelectedOracles: (oracles) => set({ selectedOracles: oracles }),
  setSearchQuery: (query) => set({ searchQuery: query }),
  toggleTrendingMode: () => set((state) => ({ trendingMode: !state.trendingMode })),
  toggleCustomTagMode: () => set((state) => ({ customTagMode: !state.customTagMode })),
  toggleStarredOnly: () => set((state) => ({ starredOnly: !state.starredOnly })),

  resetFilters: () => set(DEFAULT_STATE),
}));

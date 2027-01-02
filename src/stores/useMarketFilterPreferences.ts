import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { MARKET_DISCOVERY_CATEGORIES, type MarketDiscoveryCategory } from '@/features/markets/market-discovery';
import { type MarketSelection, marketSelection, migrateMarketAssetSelections } from '@/features/markets/market-filter-selection';
import { isSupportedNetwork, type SupportedNetworks } from '@/utils/supported-networks';

export type MarketFilterPreferencesState = {
  discoveryCategories: MarketDiscoveryCategory[];
  selectedCollaterals: MarketSelection<string>;
  selectedLoanAssets: MarketSelection<string>;
  selectedNetworks: MarketSelection<SupportedNetworks>;
};

type MarketFilterPreferencesActions = {
  clearDiscoveryCategories: () => void;
  invertDiscoveryCategories: () => void;
  reset: () => void;
  setSelectedCollaterals: (collaterals: MarketSelection<string>) => void;
  setSelectedLoanAssets: (assets: MarketSelection<string>) => void;
  setSelectedNetworks: (networks: MarketSelection<SupportedNetworks>) => void;
  toggleDiscoveryCategory: (category: MarketDiscoveryCategory) => void;
};

type MarketFilterPreferencesStore = MarketFilterPreferencesState & MarketFilterPreferencesActions;

const DEFAULT_STATE: MarketFilterPreferencesState = {
  discoveryCategories: [],
  selectedCollaterals: marketSelection(),
  selectedLoanAssets: marketSelection(),
  selectedNetworks: marketSelection(),
};

function migrateAssets(values: unknown, version: number) {
  const keys = Array.isArray(values)
    ? values.filter((value): value is string => typeof value === 'string')
    : typeof values === 'string'
      ? [values]
      : [];
  return marketSelection(version < 3 ? migrateMarketAssetSelections(keys) : keys);
}

export function migrateMarketFilterPreferences(state: unknown, version: number): MarketFilterPreferencesState {
  if (!state || typeof state !== 'object') return DEFAULT_STATE;
  const { selectedNetwork, selectedLoanAssets, selectedCollaterals, discoveryCategories } = state as Record<string, unknown>;
  return {
    discoveryCategories: MARKET_DISCOVERY_CATEGORIES.filter(
      (category) => Array.isArray(discoveryCategories) && discoveryCategories.includes(category),
    ),
    selectedCollaterals: migrateAssets(selectedCollaterals, version),
    selectedLoanAssets: migrateAssets(selectedLoanAssets, version),
    selectedNetworks: marketSelection(typeof selectedNetwork === 'number' && isSupportedNetwork(selectedNetwork) ? [selectedNetwork] : []),
  };
}

export const useMarketFilterPreferences = create<MarketFilterPreferencesStore>()(
  persist(
    (set) => ({
      ...DEFAULT_STATE,

      setSelectedCollaterals: (selectedCollaterals) => set({ selectedCollaterals }),
      setSelectedLoanAssets: (selectedLoanAssets) => set({ selectedLoanAssets }),
      setSelectedNetworks: (selectedNetworks) => set({ selectedNetworks }),
      toggleDiscoveryCategory: (category) =>
        set((state) => ({
          discoveryCategories: state.discoveryCategories.includes(category)
            ? state.discoveryCategories.filter((item) => item !== category)
            : [...state.discoveryCategories, category],
        })),
      invertDiscoveryCategories: () =>
        set(({ discoveryCategories }) => ({
          discoveryCategories: MARKET_DISCOVERY_CATEGORIES.filter((category) => !discoveryCategories.includes(category)),
        })),
      clearDiscoveryCategories: () => set({ discoveryCategories: [] }),
      reset: () => set(DEFAULT_STATE),
    }),
    {
      name: 'monarch_store_marketFilterPreferences',
      version: 4,
      migrate: migrateMarketFilterPreferences,
    },
  ),
);

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { SortColumn } from '@/features/markets/components/constants';
import { DEFAULT_MIN_SUPPLY_USD } from '@/constants/markets';
import { DEFAULT_COLUMN_VISIBILITY, type ColumnVisibility } from '@/features/markets/components/column-visibility';

// Custom Tags feature types
export type FlowTimeWindow = '1h' | '24h' | '7d';

export type CustomTagWindowConfig = {
  // Supply flow threshold (percentage, can be negative for outflows)
  supplyFlowPct: string; // e.g. "5" = +5% growth, "-3" = -3% outflow
  // Borrow flow threshold (percentage, can be negative)
  borrowFlowPct: string;
};

// Available icons for custom tags (react-icons identifiers)
export const CUSTOM_TAG_ICONS = ['trend-up', 'trend-down', 'rocket', 'gem', 'bolt', 'eye'] as const;
export type CustomTagIconId = (typeof CUSTOM_TAG_ICONS)[number];

export type CustomTagConfig = {
  enabled: boolean;
  icon: CustomTagIconId; // User-selected icon for their custom tag
  windows: Record<FlowTimeWindow, CustomTagWindowConfig>;
};

const DEFAULT_CUSTOM_TAG_CONFIG: CustomTagConfig = {
  enabled: false,
  icon: 'trend-up',
  windows: {
    '1h': { supplyFlowPct: '', borrowFlowPct: '' },
    '24h': { supplyFlowPct: '3', borrowFlowPct: '2' },
    '7d': { supplyFlowPct: '', borrowFlowPct: '' },
  },
};

// Legacy alias for backwards compatibility
export type TrendingWindowConfig = CustomTagWindowConfig;
export type TrendingConfig = CustomTagConfig;

type MarketPreferencesState = {
  // Sorting
  sortColumn: SortColumn;
  sortDirection: number;

  // Pagination
  entriesPerPage: number;
  autoPageSize: boolean;

  // Display Settings
  includeUnknownTokens: boolean;
  showUnknownOracle: boolean;
  showLockedMarkets: boolean;
  showKnownTroubledMarkets: boolean;
  columnVisibility: ColumnVisibility;
  tableViewMode: 'compact' | 'expanded';

  // Starred Markets
  starredMarkets: string[]; // Array of market uniqueKeys

  // USD Filters
  usdMinSupply: string;
  usdMinBorrow: string;
  usdMinLiquidity: string;

  // Filter Enabled States
  minSupplyEnabled: boolean;
  minBorrowEnabled: boolean;
  minLiquidityEnabled: boolean;

  // Official Growing (backend-computed, legacy API field name is isTrending)
  showOfficialTrending: boolean;

  // Custom Tags (user-defined)
  customTagConfig: CustomTagConfig;
};

type MarketPreferencesActions = {
  // Sorting
  setSortColumn: (column: SortColumn) => void;
  setSortDirection: (direction: number) => void;

  // Pagination
  setEntriesPerPage: (count: number) => void;
  setAutoPageSize: (enabled: boolean) => void;

  // Display Settings
  setIncludeUnknownTokens: (include: boolean) => void;
  setShowUnknownOracle: (show: boolean) => void;
  setShowLockedMarkets: (show: boolean) => void;
  setShowKnownTroubledMarkets: (show: boolean) => void;
  setColumnVisibility: (visibilityOrUpdater: ColumnVisibility | ((prev: ColumnVisibility) => ColumnVisibility)) => void;
  setTableViewMode: (mode: 'compact' | 'expanded') => void;

  // Starred Markets
  starMarket: (uniqueKey: string) => void;
  unstarMarket: (uniqueKey: string) => void;
  isMarketStarred: (uniqueKey: string) => boolean;

  // USD Filters
  setUsdMinSupply: (value: string) => void;
  setUsdMinBorrow: (value: string) => void;
  setUsdMinLiquidity: (value: string) => void;

  // Filter Enabled States
  setMinSupplyEnabled: (enabled: boolean) => void;
  setMinBorrowEnabled: (enabled: boolean) => void;
  setMinLiquidityEnabled: (enabled: boolean) => void;

  // Official Growing
  setShowOfficialTrending: (show: boolean) => void;

  // Custom Tags
  setCustomTagEnabled: (enabled: boolean) => void;
  setCustomTagIcon: (icon: CustomTagIconId) => void;
  setCustomTagWindowConfig: (window: FlowTimeWindow, config: Partial<CustomTagWindowConfig>) => void;

  // Legacy aliases
  setTrendingEnabled: (enabled: boolean) => void;
  setTrendingWindowConfig: (window: FlowTimeWindow, config: Partial<CustomTagWindowConfig>) => void;

  // Bulk update for migration
  setAll: (state: Partial<MarketPreferencesState>) => void;
};

type MarketPreferencesStore = MarketPreferencesState & MarketPreferencesActions;

/**
 * Zustand store for market table preferences (sorting, filtering, pagination, column visibility).
 * Automatically persisted to localStorage.
 *
 * @example
 * ```tsx
 * const { sortColumn, setSortColumn } = useMarketPreferences();
 * const { columnVisibility, setColumnVisibility } = useMarketPreferences();
 * ```
 */
export const useMarketPreferences = create<MarketPreferencesStore>()(
  persist(
    (set, get) => ({
      sortColumn: SortColumn.Supply,
      sortDirection: -1,
      entriesPerPage: 8,
      autoPageSize: true,
      includeUnknownTokens: false,
      showUnknownOracle: false,
      showLockedMarkets: false,
      showKnownTroubledMarkets: false,
      columnVisibility: DEFAULT_COLUMN_VISIBILITY,
      tableViewMode: 'compact',
      starredMarkets: [],
      usdMinSupply: DEFAULT_MIN_SUPPLY_USD.toString(),
      usdMinBorrow: '',
      usdMinLiquidity: '',
      minSupplyEnabled: false,
      minBorrowEnabled: false,
      minLiquidityEnabled: false,
      showOfficialTrending: true, // Default ON
      customTagConfig: DEFAULT_CUSTOM_TAG_CONFIG,

      setSortColumn: (column) => set({ sortColumn: column }),
      setSortDirection: (direction) => set({ sortDirection: direction }),
      setEntriesPerPage: (count) => set({ entriesPerPage: count }),
      setAutoPageSize: (enabled) => set({ autoPageSize: enabled }),
      setIncludeUnknownTokens: (include) => set({ includeUnknownTokens: include }),
      setShowUnknownOracle: (show) => set({ showUnknownOracle: show }),
      setShowLockedMarkets: (show) => set({ showLockedMarkets: show }),
      setShowKnownTroubledMarkets: (show) => set({ showKnownTroubledMarkets: show }),
      setColumnVisibility: (visibilityOrUpdater) =>
        set((state) => ({
          columnVisibility: typeof visibilityOrUpdater === 'function' ? visibilityOrUpdater(state.columnVisibility) : visibilityOrUpdater,
        })),
      setTableViewMode: (mode) => set({ tableViewMode: mode }),
      starMarket: (uniqueKey) =>
        set((state) => ({
          starredMarkets: state.starredMarkets.includes(uniqueKey) ? state.starredMarkets : [...state.starredMarkets, uniqueKey],
        })),
      unstarMarket: (uniqueKey) =>
        set((state) => ({
          starredMarkets: state.starredMarkets.filter((id) => id !== uniqueKey),
        })),
      isMarketStarred: (uniqueKey) => {
        const state = get();
        return state.starredMarkets.includes(uniqueKey);
      },
      setUsdMinSupply: (value) => set({ usdMinSupply: value }),
      setUsdMinBorrow: (value) => set({ usdMinBorrow: value }),
      setUsdMinLiquidity: (value) => set({ usdMinLiquidity: value }),
      setMinSupplyEnabled: (enabled) => set({ minSupplyEnabled: enabled }),
      setMinBorrowEnabled: (enabled) => set({ minBorrowEnabled: enabled }),
      setMinLiquidityEnabled: (enabled) => set({ minLiquidityEnabled: enabled }),

      // Official Growing
      setShowOfficialTrending: (show) => set({ showOfficialTrending: show }),

      // Custom Tags
      setCustomTagEnabled: (enabled) =>
        set((state) => ({
          customTagConfig: { ...state.customTagConfig, enabled },
        })),
      setCustomTagIcon: (icon) =>
        set((state) => ({
          customTagConfig: { ...state.customTagConfig, icon },
        })),
      setCustomTagWindowConfig: (window, config) =>
        set((state) => ({
          customTagConfig: {
            ...state.customTagConfig,
            windows: {
              ...state.customTagConfig.windows,
              [window]: { ...state.customTagConfig.windows[window], ...config },
            },
          },
        })),

      // Legacy aliases (point to custom tag methods)
      setTrendingEnabled: (enabled) =>
        set((state) => ({
          customTagConfig: { ...state.customTagConfig, enabled },
        })),
      setTrendingWindowConfig: (window, config) =>
        set((state) => ({
          customTagConfig: {
            ...state.customTagConfig,
            windows: {
              ...state.customTagConfig.windows,
              [window]: { ...state.customTagConfig.windows[window], ...config },
            },
          },
        })),

      setAll: (state) => set(state),
    }),
    {
      name: 'monarch_store_marketPreferences',
      version: 4,
      migrate: (persistedState: unknown, version: number) => {
        try {
          const state = persistedState as Record<string, unknown>;

          if (version < 4) {
            state.columnVisibility = {
              ...DEFAULT_COLUMN_VISIBILITY,
              ...(state.columnVisibility as Partial<ColumnVisibility>),
              trustedBy: true,
            };
          }

          if (version < 3) {
            const size = state.entriesPerPage;
            state.entriesPerPage = typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? size : 8;
            state.autoPageSize = state.entriesPerPage === 8;
          }

          if (version < 2) {
            // Migration: ensure customTagConfig is valid, remove 30d window
            const existingConfig = state.customTagConfig as Partial<CustomTagConfig> | undefined;

            // Validate icon - fall back to default if invalid
            const icon = existingConfig?.icon;
            const validIcon =
              icon && CUSTOM_TAG_ICONS.includes(icon as CustomTagIconId) ? (icon as CustomTagIconId) : DEFAULT_CUSTOM_TAG_CONFIG.icon;

            // Migrate windows - only keep valid ones (1h, 24h, 7d), drop 30d
            const oldWindows = existingConfig?.windows as Record<string, CustomTagWindowConfig> | undefined;
            const newWindows: Record<FlowTimeWindow, CustomTagWindowConfig> = {
              '1h': oldWindows?.['1h'] ?? DEFAULT_CUSTOM_TAG_CONFIG.windows['1h'],
              '24h': oldWindows?.['24h'] ?? DEFAULT_CUSTOM_TAG_CONFIG.windows['24h'],
              '7d': oldWindows?.['7d'] ?? DEFAULT_CUSTOM_TAG_CONFIG.windows['7d'],
            };

            state.customTagConfig = {
              enabled: Boolean(existingConfig?.enabled),
              icon: validIcon,
              windows: newWindows,
            };
          }

          return state;
        } catch {
          // If anything goes wrong, return state as-is (zustand will use defaults)
          return persistedState as Record<string, unknown>;
        }
      },
    },
  ),
);

# Monarch Technical Overview

## Executive Summary

Monarch is a DeFi dashboard for the Morpho Blue lending protocol. It aggregates data from multiple chains (Ethereum, Optimism, Base, Polygon, Arbitrum, Unichain, Etherlink, HyperEVM, Monad, Robinhood, Katana) and presents markets, vaults, and user positions in a unified interface. The app has **no app-owned backend database** and persists user preferences in localStorage, while shared Next.js server routes can cache selected expensive reads or call protected infrastructure endpoints such as API-key creation.

**Key Architectural Decisions:**
- Next.js 15 App Router with React 18
- Multi-source strategy: Monarch API + Morpho API fallback + on-chain RPC snapshots
- Zustand for client state, React Query for server state
- All user data in localStorage (no backend DB)
- Multi-chain support with custom RPC override capability
- Historical rolling market rates assume archive-capable RPCs on every supported chain

---

## Tech Stack

### Blockchain Layer
| Technology | Version | Purpose |
|-----------|---------|---------|
| Wagmi | 3.4.3 | React hooks for Ethereum |
| Viem | 2.58.15 | Ethereum utilities |
| RainbowKit + @wagmi/connectors | 2.2.11 / 7.1.7 | Wallet catalog, connection modal, injected wallets, Safe, and WalletConnect |
| @walletconnect/ethereum-provider | 2.26.2 | EVM wallet sessions for the WalletConnect connector |
| @morpho-org/blue-sdk | 5.3.0 | Morpho Blue protocol SDK |
| Velora (ParaSwap) API | HTTP | Same-chain quote + transaction payloads for swaps |

**Wagmi v3 integration notes:**
- RainbowKit 2.2.11 imports `gemini` from `wagmi/connectors`. Wagmi 3.4.4 and later remove that export. Check the wallet catalog test and production build when upgrading.
- Prefer `useConnection()` when you need wallet state (`address`, `chainId`, `isConnected`) in one place.
- Avoid introducing `useAccount()` + `useChainId()` pairs for new wallet-state sync logic.

### State Management
| Technology | Version | Purpose |
|-----------|---------|---------|
| Zustand | 5.0.9 | Client state (11 persisted stores) |
| TanStack React Query | 5.69.0 | Server state, caching |

### UI Layer
| Technology | Purpose |
|-----------|---------|
| Tailwind CSS 4.1 | Styling |
| Radix UI | Headless components |
| Framer Motion | Animations |
| Recharts | Charts |
| react-table | Tables |

---

### Provider Hierarchy
```
RootLayout
├── ThemeProviders (dark/light mode)
├── QueryProvider (React Query)
├── OnchainProviders
│   └── CustomRpcProvider → WagmiConfigProvider → RainbowKitProvider
├── VaultRegistryProvider (global vault lookup)
├── ClientProviders
│   ├── GlobalModalProvider
│   └── OnboardingProvider
├── DataPrefetcher
└── ModalRenderer
```

`DataPrefetcher` warms token metadata for product routes. Market views load whitelist metadata only when they consume it. The registry combines bundled and Pendle tokens with explicitly listed deployments from Monarch data-api’s `GET /v1/tokens/listed`. The client caches the catalog in IndexedDB. Markets publishes indexed quotes for recognized tokens immediately and reuses matching saved token descriptions with fresh balances. A separate query resolves additional tokens for markets allowed by the listing filter, including chains with no listing coverage. Both queries survive in-app navigation. Single-market lookups can run while the directory loads. Above 400 missing identities the client checks the cached `GET /v1/tokens/metadata` snapshot before sending sequential POSTs of up to 200 chain/address pairs. Each completed batch enters IndexedDB immediately. A valid POST omission is retried after 30 minutes. Errors retain earlier metadata without being cached as absence. Monarch data API reads share a visibility-aware queue and a Retry-After deadline independent of the indexer and Morpho. Token risk snapshots are requested when their tooltips open. Hide Unknown Tokens uses available recognized deployments while providers load or fail. The optional Robinhood Stock Token catalog loads after the registry inputs settle. The market registry keeps the indexed Robinhood rows so newly recognized markets can appear without fetching the registry again. The standalone analysis route manages its own data dependencies.

---

## Core Domain Objects

### Market
```typescript
{
  id: string;
  uniqueKey: string;              // Composite identifier
  lltv: string;                   // Liquidation LTV
  irmAddress: string;             // Interest Rate Model
  oracleAddress: string;
  loanAsset: TokenInfo;           // Borrow token
  collateralAsset: TokenInfo;     // Collateral token
  state: {
    supplyAssets, supplyUsd, supplyApy;
    borrowAssets, borrowUsd, borrowApy;
    liquidityAssets, liquidityUsd;
    utilization;
  };
}
```

### Position
```typescript
MarketPosition {
  market: Market;
  state: {
    supplyShares, supplyAssets;
    borrowShares, borrowAssets;
    collateral;
  };
}

GroupedPosition {  // Grouped by loan asset
  loanAsset, totalSupply, totalWeightedApy;
  markets: MarketPositionWithEarnings[];
  collaterals: { address, symbol, amount }[];
}
```

### Vault (Morpho V2)
```typescript
{
  address: string;
  chainId: number;
  name: string;
  totalAssets: string;
  assetAddress: string;
  curator: string;
  allocations: VaultAllocation[];
}
```

### Oracle
```typescript
StandardOracleOutput {
  address: string;
  chainId: number;
  type: 'standard';
  data: OracleOutputData; // { baseFeedOne, baseFeedTwo, quoteFeedOne, quoteFeedTwo, baseVault, quoteVault }
}

MetaOracleOutput {
  address: string;
  chainId: number;
  type: 'meta';
  data: MetaOracleOutputData; // { primaryOracle, backupOracle, currentOracle, oracleSources, ... }
}

CustomOracleOutputData {
  adapterId: string;
  adapterName: string;
  feeds?: Partial<OracleOutputData>;
  metadata?: { tier?: string; vendor?: string; description?: string; underlyingOracle?: string; priceDivisor?: string };
}

NonStandardOracleOutput = {
  address: string;
  chainId: number;
} & ({ type: 'custom'; data: CustomOracleOutputData } | { type: 'unknown'; data: { reason: string } });
```

Custom `data.feeds` exposes input dependencies using the existing feed/vault slots and their vendor metadata. `getOracleFeedData` shares these inputs with the breakdown, feed refresh, and feed detail pages; it does not decode the wrapper's final price path. Vendor filters and exposure charts use dependency vendors, while `metadata.vendor` identifies the wrapper. The default unknown-oracle guard requires the wrapper's own `metadata.tier: 'monarch_verified'` and recognized inputs; feed approval alone cannot approve a wrapper. Missing dependency metadata stays unknown.

---

## Transaction Architecture

### Bundler Responsibility Matrix

| Path | Bundler | Notes |
|------|---------|-------|
| Multi-supply / direct supply / borrow / repay / rebalance | Bundler V2 | Current production path |
| Leverage/deleverage (deterministic ERC4626 route) | Bundler V2 | Existing deterministic route remains unchanged |
| Leverage/deleverage (generic swap and Pendle PT routes) | Bundler V3 | Velora executes generic swaps; PT routes optionally bridge through Velora before a separately validated Pendle Router call |
| Generic swap-only modal | No bundler (Velora direct tx) | Quote + tx payload from Velora API |
| Planned: `rebalanceWithSwap` | Bundler V3 | Planned migration path for remaining swap-dependent actions |

### Authorization Model

- Any flow that sends Morpho actions through Bundler V2 must pass through `useBundlerAuthorizationStep`.
- Signature mode is used for Permit2 and native-token flows.
- Transaction mode is used for standard ERC20 approval flow when signature mode is not selected.
- See [`BUNDLER_STRATEGY.md`](/Users/antonasso/programming/morpho/monarch/docs/BUNDLER_STRATEGY.md) for migration rules and security guardrails.

---

## Data Sources

### Multi-Source Strategy

```
Market registry / market shells:
                    Monarch GraphQL (https://indexer.monarchlend.xyz/graphql)
                    ↓ (for missing supported chains)
                    Morpho API (https://blue-api.morpho.org/graphql)

Market detail state (30s)
                    Monarch market row → contract multicall → targeted official quote
                    On-chain RPC snapshot overrides balances, shares and liquidity
Market detail metadata (5 min)
                    Morpho GraphQL warnings, supplying vaults, token details and prices

Autovault metadata: Monarch GraphQL (https://indexer.monarchlend.xyz/graphql)
                   ↓ (if indexer lag / API failure)
                   Narrow on-chain RPC fallback

Market detail participants/activity + admin stats transactions:
                    Monarch GraphQL (https://indexer.monarchlend.xyz/graphql)
                    ↓ (for market-detail fallback only)
                    Morpho API

Market metrics: external data API via `/v1/markets/metrics`
```

**App-supported Morpho API Chains:** Mainnet, Optimism, Base, Unichain, Polygon, Arbitrum, HyperEVM, Monad, Robinhood, Katana

### Static Data (Build-time or cached)
| Data Type | Source | Location |
|-----------|--------|----------|
| Network configs | Hardcoded | `/src/utils/networks.ts` |
| Default blacklist | Hardcoded | `/src/constants/markets/blacklisted.ts` |

### Dynamic Data (Runtime fetched)
| Data Type | Source | Refresh | Query Hook |
|-----------|--------|---------|------------|
| Markets list | Monarch multi-chain → Morpho per supported missing chain | Show saved rows and check once per document, then manual refresh with a warning after 5 min | `useMarketsQuery` |
| Rolling market `24h/7d/30d` rates | Morpho API rolling fields for targeted selectors → archive RPC snapshots + Morpho SDK math fallback | 15 min stale | `useMarketRateEnrichmentQuery` |
| Market metrics and flags | Monarch API | 15 min stale | `useMarketMetricsQuery` and `useMarketDiscoveryFlagsQuery`; see `docs/MARKET_FLAGS.md` for the compact flags shape |
| Market state (APY, utilization, balances) | Monarch market row + RPC balances; contract multicall on fallback | 30s stale | `useMarketData` |
| Market detail warnings, vaults and token metadata | Morpho GraphQL | 5 min stale | `useMarketData` |
| Market historical chart series | Monarch GraphQL → Morpho API | 5 min stale | `useMarketHistoricalData` |
| User positions | Monarch position discovery/lifetime supply aggregates + on-chain snapshots + targeted market batches | Balances are fresh for 30 seconds. Portfolio views check stale balances on focus. | `useUserPositions` |
| Manual rebalance and market picker | RPC multicalls for the selected chain and loan asset | Every 30 seconds while visible and on confirmation | `useFreshMarketsState` |
| User transaction history | Monarch cross-chain activity pages → Morpho fallback for missing adapter histories or an outage | 60s | `useUserTransactionsQuery` |
| Listed V1 vaults and allocations | Morpho API | On demand for labels and trusted vaults, 30 min stale, no polling or focus/reconnect refresh | `useAllMorphoVaultsQuery` |
| User V2 vault metadata/holdings | Monarch GraphQL + Morpho REST holder discovery + on-chain enrichment | 60s | `useUserVaultsV2Query` |
| Vault detail/settings metadata | Monarch GraphQL + narrow RPC fallback | 30s | `useVaultV2Data` |
| Vault detail native-yield/deposits/share-price history | Morpho REST Vault V2 state and APY history → archive RPC fallback for deposits and share price | 5 min stale | `useVaultHistoryQuery` |
| Vault V2 rewards | Merkl API opportunities via `/api/merkl` | 5 min | `useVaultV2RewardsQuery` |
| Market detail participants/activity | Monarch GraphQL + Morpho API fallback | 2-5 min stale | `useMarketSuppliers` / `useMarketBorrowers` / `useMarketSupplies` / `useMarketBorrows` |
| Vault allocations | On-chain multicall | 30s | `useAllocationsQuery` |
| Token balances | On-chain multicall | 5 min | `useUserBalancesQuery` |
| Oracle metadata | Scanner Gist | 30 min | `useOracleMetadata` / `useAllOracleMetadata` |
| Account contract tags | Kleros Scout API | 6h stale | `useKlerosAddressTagsQuery` |
| User claimable rewards | Merkl `/rewards/summary` via `/api/merkl` | 5 min stale, forced refresh on manual refetch | `useUserRewardsQuery` |
| Market reward campaigns | Merkl API via `/api/merkl` | 5 min stale | `useMerklCampaignsQuery` |
| Market liquidations | Monarch GraphQL + Morpho API fallback | 5 min stale | `useMarketLiquidations` |
| Admin stats transactions | Monarch GraphQL + market registry/token price enrichment | 2 min stale | `useMonarchTransactions` |

### Data Hook Responsibility Matrix

This is the migration checklist for the Monarch API (Envio GraphQL endpoint). "Full Monarch support" here means the feature would still work if Morpho API reads were unavailable.

Hooks omitted from this matrix are local-state hooks or pure view/composition helpers that do not own remote transport reads.

#### Core Markets And Positions

| Hook / Family | Responsibility | Infra Today | Full Monarch Support Still Needs |
|---------------|----------------|-------------|----------------------------------|
| `useMarketsQuery` | Global market registry used across the app | Monarch multi-chain first, then Morpho per supported missing chain | Optional metadata parity from Morpho plus any non-core enrichment we may keep outside the primary registry |
| `useProcessedMarkets` | Blacklist/filtering layer on top of market registry, plus RPC historical-rate enrichment and USD backfill | `useMarketsQuery` + RPC/archive snapshots + `useTokenPrices` | Inherits `useMarketsQuery`; also needs a Monarch-native token price source if we want to remove Morpho price reads |
| `useMarketData` | Single-market state and risk information | Monarch with live RPC balances and a same-block RPC fallback | Replace the remaining GraphQL warnings, supplying vaults, token details and prices |
| `useMarketHistoricalData` | Historical market chart series | Monarch historical snapshots first; Morpho API only for fallback | Already aligned for the current asset-only market charts |
| `usePortfolioPrices` | Positions and saved portfolios share one bulk price catalog | Morpho bulk REST prices | Exclude unquoted balances from USD totals and APY. Keep their token amounts in the breakdown. |
| `useTokenPrices` | Token USD price lookup and peg fallback used by markets/admin stats | Morpho bulk REST prices, batched GraphQL for missing quotes + major price fallback | A complete bulk source for unlisted token prices |
| `useUserPositions` | Discover all current and exited markets where a user has positions, then attach lifetime supply aggregates and live balances | Monarch batched `Position` discovery/aggregates + RPC balances and oracle reads, targeted market batches and Morpho REST discovery. Read-only position views can value indexed shares against market totals when a live read is missing. | Backfill missing token metadata for all indexed markets |
| `useUserPosition` | Single-market user position | Caller-supplied market with RPC snapshot, then Monarch position state and finally Morpho REST shares | Same market-registry/detail gap as `useUserPositions` |
| `useUserTransactionsQuery` / `fetchUserTransactions` | User history across one or many chains | Monarch user-event tables across requested chains with a per-chain fallback for missing adapter history or an outage | Replace remaining GraphQL outage and adapter fallbacks |
| `useUserPositionsSummaryData` | Portfolio earnings summary for current and exited supply positions | Lifetime aggregates and cursor-filtered recent events for all time. Presets use boundary snapshots, daily supply flows and exact events for intraday timing. Custom ranges use raw events. | Inherits the remaining `useUserPositions` and `useUserTransactionsQuery` gaps; the aggregate path requires the earnings-enabled Envio schema |
| `usePositionReport` | Asset-scoped earnings/report generation | `fetchAllUserTransactions` by selected chain and loan-asset market IDs, including exits, plus RPC snapshots | Same fallback gap as wallet history |
| `usePositionHistoryChart` | Derive chart points for one asset/market group | Daily net-flow buckets for all time; bounded period transactions and boundary snapshots otherwise | The daily path requires Envio `PositionDailyFlow`; a data-API join could further reduce multi-market payloads |

#### Market Detail And Admin Reads

| Hook / Family | Responsibility | Infra Today | Full Monarch Support Still Needs |
|---------------|----------------|-------------|----------------------------------|
| `useMarketSuppliers` / `useMarketBorrowers` | Paginated open positions on one market | Monarch first, then Morpho API | Already Monarch-first; no new Envio schema gap identified |
| `useAllMarketSuppliers` / `useAllMarketBorrowers` | Non-paginated top positions for concentration charts | Monarch first, then Morpho API | Already Monarch-first; no new Envio schema gap identified |
| `useMarketSupplies` / `useMarketBorrows` | Paginated supply/withdraw and borrow/repay activity | Monarch first, then Morpho API | Already Monarch-first; no new Envio schema gap identified |
| `useMarketLiquidations` | Paginated liquidations | Monarch first, then Morpho API | Already Monarch-first; no new Envio schema gap identified |
| `useMonarchTransactions` | Admin stats feed and aggregated flow dashboards | Monarch transactions + `useProcessedMarkets` + `useTokenPrices` | If admin stats should be fully independent, Monarch also needs market registry/metadata and a non-Morpho price source |

#### Vaults And Allocators

| Hook / Family | Responsibility | Infra Today | Full Monarch Support Still Needs |
|---------------|----------------|-------------|----------------------------------|
| `useUserVaultsV2Query` | Owner list by default; Positions opts into deposited/held V2 vaults | Monarch deposit receivers/metadata + Morpho REST V2 holders + RPC balances/totalAssets/yield. Positions can display indexed assets for individual failed reads. | Morpho holder discovery covers transferred shares on supported chains; Monarch has deposit events but no holder/transfer table |
| `useVaultV2Data` | Vault detail/settings metadata for a single vault | Monarch vault detail first, narrow RPC fallback if metadata unavailable | Already aligned with Monarch-first design |
| `useVaultV2RewardsQuery` | Vault detail reward APR enrichment | Merkl API opportunity lookup by vault address through `/api/merkl` | Outside Monarch/Envio scope today |
| `useAllMorphoVaultsQuery` | Global whitelisted vault registry | Morpho API only | Intentionally Morpho-only today |
| `usePublicAllocatorVaults` | Identify eligible supplying vaults | Morpho allocation data and RPC multicalls for allocator permissions, fees and flow caps | Vault allocation data still uses Morpho GraphQL |
| `useAllocationsQuery` | Live vault `allocation(capId)` values | Pure RPC multicall | No Envio gap |
| `usePublicAllocatorLiveData` | Live flow caps, vault supply, and liquidity for allocator UX | Pure RPC multicall | No Envio gap |
| `useVaultHistoryQuery` | Vault detail selected-period realized yield, native yield over the REST averaging window, total-deposit, and share-price charts | Morpho REST `apy` + `total_assets` + `share_price_ray`; realized/implied yield derived from share-price growth; archive RPC data source for `totalAssets` + `previewRedeem` fallback | Historical vault state snapshots or an equivalent accrued-assets series; cumulative Monarch deposit/withdraw totals do not include accrued yield |
| `useVaultHistoricalApy` / `useErc4626VaultAPR` | Historical 4626 yield and expected carry calculations | Pure RPC share-price snapshots + RPC Morpho market reads | No Envio gap |

#### RPC Helpers And External Reads

| Hook / Family | Responsibility | Infra Today | Full Monarch Support Still Needs |
|---------------|----------------|-------------|----------------------------------|
| `useBlocksAtTimestamps` / `usePositionSnapshots` / `useFreshMarketsState` / `useHistoricalSupplierPositions` | Block, snapshot, and live-state helpers used by positions/charts | Pure RPC reads via viem/wagmi | No Envio gap |
| `useUserBalancesQuery` | ERC20 wallet balances across chains | Pure RPC multicall via wagmi | No Envio gap |
| `useTokensQuery` | Token metadata lookup for app UI | Local token registry + Pendle assets API + cached Morpho-listed tokens from data-api + deferred Robinhood Stock Token catalog via `/api/robinhood-tokens` | Not part of Monarch migration |
| `useOracleMetadata` / `useAllOracleMetadata` | Oracle classification and feed metadata | Scanner gist JSON | Not part of Monarch migration |
| `useMarketMetricsQuery` | Enhanced market metrics, flows, growing signal, scores, and current backend market flags | External data API via `/v1/markets/metrics` | Already Monarch-backed; compact discovery flags use `/v1/markets/flags` |
| `useUserRewardsQuery` | User claimable rewards and Merkl proofs | Merkl API through the server-side `/api/merkl` API-key proxy | Outside Monarch/Envio scope today |
| `useMerklCampaignsQuery` / `useMerklHoldIncentivesQuery` | Market reward campaign and HOLD incentive enrichment | Merkl API through `/api/merkl` for Morpho campaign data and hardcoded HOLD opportunities | Outside Monarch/Envio scope today |

### Data Flow Patterns

**Market Data Flow:**
```
Raw API fetch → Blacklist filtering →
Split: allMarkets vs whitelistedMarkets
```

**Position Data Flow:**
```
1. Discover current and exited market keys plus lifetime supply aggregates via Monarch batched `Position` reads; fall back to Morpho API and transaction discovery
2. Batch live balances and oracle prices by chain in `useUserPositions`. Pair each active market's totals with its stored target rate in the same multicall. A missing rate leaves the wallet balance usable.
3. Combine live balances with market hints and fresh cached details. `fetchMarketShells` batches missing chain and market pairs through Monarch, then Morpho.
4. Group by loan asset
5. Calculate all-time earnings from lifetime aggregates plus events strictly after the indexed block/log cursor.
6. Default to the previous UTC day unless a saved period exists. For direct supplies, fetch daily flows and market states together. Accrue the market independently to each midnight with the Blue SDK. Use the existing block snapshots on chains where the indexed balances cannot be verified. Rolling periods still end at the live balance.
7. Subtract deposits and add withdrawals to the change in balance. Fetch exact events when a cutoff splits activity or several timestamps affect personal APY. Receipts, incomplete coverage and custom ranges still use transaction history.
8. Build all-time charts from completed sparse `PositionDailyFlow` buckets, with current balances as the live endpoint
```

Manual rebalance and its picker share a query keyed by chain, RPC and sorted market IDs. Only held and selected markets feed back into the detail cache. The SDK accrues interest before applying pending moves. The preview uses the current reward rates and the user's APR or APY preference. Refresh positions after confirmation so a submitted transaction cannot trigger an early read of the old balance.

**Vault Data Flow:**
```
1. Fetch chain-scoped vault metadata from Monarch GraphQL
2. Enrich user-specific balances / totalAssets via multicall where needed
3. Use narrow RPC fallback only when Monarch vault metadata is unavailable
4. Load public V2 allocations, Blue exposure and Midnight adapter positions from Morpho REST. Keep onchain cap reads for management and for fallback.
5. Fetch detail-page native yield, deposits, and share price from Morpho Vault V2 history; fall back to archive RPC reads for deposits and share price
6. After vault writes, use shared bounded retry refreshes so Monarch indexing can catch up
7. Mark indexed wallet values with ≈. Exclude estimates from history calculations and actions that rely on verified holdings.
```

---

## State Management

### Server State (React Query)
```typescript
// Query client config
staleTime: 30 seconds
refetchOnWindowFocus: false
retry: 2 attempts (exponential backoff)
GraphQL errors: No retry
```

### Client State (Zustand Stores)

**Persisted to localStorage (11 stores):**
| Store | Key | Purpose |
|-------|-----|---------|
| `useAppSettings` | `monarch_store_appSettings` | Permit2, ETH, rate, timezone, and token-symbol display |
| `useMarketPreferences` | `monarch_store_marketPreferences` | Sort, filters, columns |
| `useTrustedVaults` | `monarch_store_trustedVaults` | User's vault whitelist |
| `useBlacklistedMarkets` | `monarch_store_blacklistedMarkets` | Custom blacklist |
| `useCustomRpc` | `monarch_store_customRpc` | Per-chain RPC URLs |
| `useUserMarketsCache` | `monarch_store_userMarketsCache` | Position cache |
| `useNotificationStore` | `monarch_store_notifications` | Dismissed notifications |
| `useTransactionFilters` | `monarch_store_transactionFilters` | Per-symbol filters |
| `usePositionsPreferences` | `monarch_store_positionsPreferences` | Position display |
| `usePositionsFilters` | `monarch_store_positionsFilters` | Earnings period |
| `useHistoryPreferences` | `monarch_store_historyPreferences` | History display |

**In-memory only:**
- `useModalStore` - Modal stack
- `useMarketsFilters` - Temporary filters
- `useMarketDetailChartState` - Chart state

---

## Data Fetching Internals

### Query Hooks

All hooks in `/src/hooks/queries/` follow React Query patterns:

| Hook | Key | Stale Time | Refetch | Focus |
|------|-----|------------|---------|-------|
| `useMarketsQuery` | `['markets']` | 5 min | 5 min | Yes |
| `useMarketMetricsQuery` | `['market-metrics', ...]` | 5 min | 5 min | No |
| `useTokensQuery` | `['tokens']` | 30 min | 30 min | Yes |
| `useRobinhoodTokensQuery` | `['robinhood-stock-tokens']` | 30 min | 30 min | No |
| `useUserBalancesQuery` | `['user-balances', addr, networks]` | 30s | - | Yes |
| `useUserVaultsV2Query` | `['user-vaults-v2', addr]` | 60s | - | Yes |
| `useVaultV2Data` | `['vault-v2-data', addr, chainId]` | 30s | - | No |
| `useVaultV2RewardsQuery` | `['vault-v2-rewards', addr, chainId]` | 5 min | - | No |
| `useUserRewardsQuery` | `['user-rewards', addr]` | 5 min | Manual forced reload | No |
| `useMerklCampaignsQuery` | `['merkl-campaigns']` | 5 min | 5 min | Yes |
| `useMarketLiquidations` | `['marketLiquidations', id, net]` | 5 min | - | Yes |
| `useUserTransactionsQuery` | `['user-transactions', ...]` | 60s | - | No |
| `useAllocationsQuery` | `['vault-allocations', ...]` | 30s | - | No |

### Data Source Switching

**File:** `/src/config/dataSources.ts`

```
supportsMorphoApi(network) returns true for:
- Mainnet, Optimism, Base, Unichain, Polygon, Arbitrum, HyperEVM, Monad, Robinhood, Katana

Fallback Strategy:
1. `useMarketsQuery` tries one shared Monarch market-registry read first
2. Any chain missing from that result falls back independently to Morpho API when supported
3. Unsupported or failed Morpho API chains remain empty unless Monarch returned data
4. Each network still fails independently (partial data OK)
```

### API fetchers

**Morpho API** (`/src/data-sources/morpho-api/fetchers.ts`):
- REST reads at `https://api.morpho.org` cover position discovery, market listings, bulk token prices, curator profiles and vault history. The legacy GraphQL endpoint still provides some batch and fallback reads.
- Both transports use a shared read queue and persist a cooldown when the browser exposes a 429. See [migration status](MORPHO_API_MIGRATION.md) for remaining gaps.
- Preserves valid partial data for NOT_FOUND-only errors. Other GraphQL failures reject. See the [fetcher contract](../src/data-sources/morpho-api/fetchers.ts).

**Monarch GraphQL** (`/src/data-sources/monarch-api/fetchers.ts`):
- Endpoint: `NEXT_PUBLIC_MONARCH_API_NEW`
- Browser fetch against a public endpoint. Production Monarch origins do not send an API key; Vercel preview builds can set `NEXT_PUBLIC_MONARCH_PREVIEW_API_KEY`, which is only sent when the app runs on a `*.vercel.app` host.
- Used as the primary read path for autovault V2 metadata, market-detail live state/history/activity, and admin transaction reads

### API Key Console

- Page: `/api-keys`
- Navigation: desktop and mobile More menus
- Wallet proof: client signs a short message with `useSignMessage`; server reconstructs the message from wallet address, Mainnet chain ID, purpose, and current timestamp.
- Server route: `POST /api/api-keys`
- Verification: the Next.js route verifies wallet ownership through a viem public client so contract wallets can use ERC-1271, then calls the data gateway admin API using server-only `MONARCH_API_KEYS_ADMIN_TOKEN` and `MONARCH_API_KEYS_ADMIN_URL`.
- Created keys use the `mk_live` prefix, `data.read,indexer.query` scopes, and the free rate-limit tier. Existing-key listing and revocation are not exposed in the Monarch UI yet.

### Referrals

- Referral links are visible only on the connected wallet's own `/rewards/:account` page after signing the same Mainnet wallet-ownership proof shape used for API-key creation.
- Referral attribution runs after transaction confirmation and never blocks transaction success UI.
- Server routes use `DATA_API_INTERNAL_ORIGIN` and `DATA_API_INTERNAL_ADMIN_KEY` for data-api `/internal/*` writes. Real origins and credentials belong only in deployment secret managers or local untracked env files.

### Market detail data flow

1. `useMarketData` starts the Monarch market lookup and a separately cached metadata request in parallel. An indexed row can then load its live balance snapshot alongside token resolution.
2. If Monarch cannot supply the row, a single RPC multicall reads the market parameters, balances, last update and stored target rate at one block. The SDK verifies the market ID before projecting rates. If the RPC or rate model is unavailable, one targeted Morpho query can recover the official quote.
3. The SDK projects rates from the indexed rate and timestamp. A successful RPC snapshot overrides balances, shares and liquidity.
4. Morpho GraphQL supplies warnings, supplying vaults and USD prices. Only missing token details can make the market wait for this request. A failed risk check offers a retry.
5. The oracle scanner independently resolves the feed structure by chain and oracle address.

### Key Patterns

1. **Feature-Scoped Priority**: Monarch-first for market detail/history/activity and the global market registry core shell, Morpho API fallback last
2. **Parallel Execution**: `Promise.all()` for multi-network
3. **Graceful Degradation**: Partial data > Error
4. Market detail state and optional metadata refresh independently.
5. **Hybrid Reads**: Scanner metadata for oracle structure + live RPC/API for market state

---

## External Integrations

### APIs
| Service | Endpoint | Purpose |
|---------|----------|---------|
| Morpho API | `https://api.morpho.org` and remaining legacy GraphQL | Markets, vaults, positions |
| Monarch GraphQL | `https://api.monarchlend.xyz/graphql` | Autovault metadata, market live state, historical charts, market detail/activity, admin transactions |
| Monarch Metrics | External data API `/v1/markets/metrics` | Market metrics and admin stats |
| Merkl API | `https://api.merkl.xyz` via `/api/merkl` | Market reward campaigns, Vault V2 reward opportunities, configured HOLD opportunity lookups, and user claimable rewards with server-side API-key auth |
| Velora API | `https://api.paraswap.io` | Swap quotes and executable tx payloads |

### Smart Contracts
- Morpho Blue core contracts
- Vault V2 contracts
- IRM (Interest Rate Model) contracts
- Oracle contracts (Chainlink, Redstone)

### Supported Networks
| Network | Chain ID | Block Time |
|---------|----------|------------|
| Ethereum Mainnet | 1 | 12s |
| Optimism | 10 | 2s |
| Base | 8453 | 0.2s since [Denim](https://www.base.org/blog/denim), 2s before block 53,556,127 |
| Polygon | 137 | 2s |
| Arbitrum | 42161 | 0.25s |
| Unichain | 130 | 1s |
| Etherlink | 42793 | 4.83s |
| HyperEVM | 999 | 1s |
| Monad | 143 | 0.4s |
| Robinhood | 4663 | 0.1s |
| Katana | 747474 | 1s |

---

## Critical Files Reference

| Purpose | Location |
|---------|----------|
| Type Definitions | `/src/utils/types.ts` |
| Network Configs | `/src/utils/networks.ts` |
| Data Source Config | `/src/config/dataSources.ts` |
| GraphQL Queries | `/src/graphql/morpho-api-queries.ts` |
| All Stores | `/src/stores/` |
| All Query Hooks | `/src/hooks/queries/` |
| Vault Storage | `/src/utils/vault-storage.ts` |
| Bundler Migration Notes | `/docs/BUNDLER_STRATEGY.md` |

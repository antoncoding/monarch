# Morpho API migration and positions request validation

Checked 2026-12-16 against the deployed positions bundle, live Monarch indexer, current Morpho OpenAPI schema, and the earlier Codex research “Find Morpho API deprecations” (2026-11-27).

## Confirmed failure

Before the request fixes in #664 and #666, the production example started ten Morpho whitelist scans from `DataPrefetcher`, ten chain-specific Vault V2 holder lookups, and one global Vault V1 catalog lookup. When the preflight failed, the browser reported `TypeError: Failed to fetch`. The default retry policy replayed the request groups twice, producing 63 logical attempts in about four seconds plus preflight traffic. The browser error alone cannot identify an IP block.

Separately, `useUserPositions` issued one Monarch market-shell query per discovered market. The stress account below has 364 markets across eight chains. Those shells now use one targeted cross-chain query (chunks of at most 1,000 IDs), followed by one shared token-metadata resolution. Missing shells retain the Morpho fallback, also queried as targeted cross-chain batches instead of one call per market.

The rebased branch keeps the merged request controls. Only label and trusted-vault consumers request the V1 directory. It has no periodic, focus or reconnect refresh. The REST holder list replaces the ten holder GraphQL calls. Browser fetch failures do not trigger automatic retries, and both Morpho transports honor the same persisted `Retry-After` deadline. REST pages are sequential, forward opaque cursors unchanged, dedupe by chain/address, and reject a repeated cursor. Discovery still includes unlisted, transferred-in and exited shares; live balances still come from the existing RPC reads.

## Preview accounts

[PR #665 preview](https://monarch-git-codex-morpho-read-migration-antoncodings-projects.vercel.app) — counts are indexed rows observed on 2026-12-16, before application visibility settings or live RPC balances.

| Account | Indexed positions | Active indexed positions | Chains |
| --- | ---: | ---: | ---: |
| `0xc2a11ba52ad80124ccc60774c881f93738f334d4` | 11 | 11 | 1 |
| `0xaf150c6d108d0c2c96bbfc3cef9b4848b5d99440` | 36 | 36 | 3 |
| `0x6b22171a3eb9cf39c0f3e56c4713f2e30e1ba262` | 31 | 29 | 1 |
| `0xfeed46c11f57b7126a773eec6ae9ca7ae1c03c9a` | 364 | 356 | 8 |

Append `/positions/<account>` to the preview URL. The original example is a confirmed adapter; the other three did not match the indexer's V2 vault or adapter tables.

In DevTools Network, filter `graphql` and then `positions`. A cold account load should have one `EnvioUserPositionsPage` and one `EnvioMarketsByIds` for these accounts, rather than one `EnvioMarketById` per market. Missing-shell fallbacks should use `getMarkets` with paired `selector_in` filters, rather than one `getMarketDetail` per market. Holder discovery should use `GET https://api.morpho.org/v0/vaults-v2/users/<account>/positions?chain_ids=...&active_only=false&limit=100`. Further pages are legitimate only when the preceding response has a non-null cursor. There should be no global `getMarketsWhitelistStatus` caused solely by `DataPrefetcher`. Market discovery or rebalance controls may load their own metadata when used.

On 429, subsequent Morpho requests must wait until `Retry-After`, including after reloading the page. If that header is not readable, the documented normal cooldown is ten minutes. Existing last-good holdings remain available through React Query; failed first loads must report an error rather than imply zero holdings.

To independently query the same accounts, POST this query and variables to `https://indexer.monarchlend.xyz/graphql` with an existing indexer API key (`X-API-Key` or supported bearer authentication). The preview app sends its configured preview key automatically. Do not paste keys into source, screenshots, or shared query examples.

```graphql
query PreviewPositions($users: [String!]!, $limit: Int!, $offset: Int!) {
  Position(
    where: { user: { _in: $users } }
    limit: $limit
    offset: $offset
    order_by: [{ user: asc }, { chainId: asc }, { marketId: asc }]
  ) {
    user
    chainId
    marketId
    supplyShares
    borrowShares
    collateral
  }
}
```

```json
{
  "users": [
    "0xc2a11ba52ad80124ccc60774c881f93738f334d4",
    "0xaf150c6d108d0c2c96bbfc3cef9b4848b5d99440",
    "0x6b22171a3eb9cf39c0f3e56c4713f2e30e1ba262",
    "0xfeed46c11f57b7126a773eec6ae9ca7ae1c03c9a"
  ],
  "limit": 1000,
  "offset": 0
}
```

If a page returns 1,000 rows, increment offset by the raw row count. The live indexer caps pages at 1,000 even when a larger limit is requested.

## Browser verification

On a fresh load, watch the actual requests to each provider including preflights, concurrent requests, and starts per second. The app queues background reads across chains within each page. These are local budgets, not a claim about other tabs or users sharing an IP.

| Traffic | Concurrent tasks | Minimum time between starts |
| --- | ---: | ---: |
| Public RPC clients used by portfolio reads | 6 | 100 ms |
| Monarch indexer | 4 | 50 ms |
| Monarch data API | 2 | 200 ms |
| Morpho, shared between REST and GraphQL | 2 | 250 ms |

Wallet interactions use their existing transport. An HTTP response can still be downloading after the browser makes its headers available. A client cannot inspect a 429 hidden behind a failed preflight. Verify the persisted cooldown by returning a readable 429 on the first REST request and reloading. Direct market balances should still appear without USD totals. Check a personal market block with Show Blacklisted Positions off, both from the indexer and with the discovery operation returning 503. The Markets page has a separate opt-in for known troubled markets. Neither that opt-in nor a price quote grants an exception to personal blocks or hard token exclusions.

## Earnings and principal

[Morpho Blue performance](https://docs.morpho.org/api/blue/user-market-position-performance/) reports cumulative supply earnings, borrow costs and non-annualized returns for one market and account. The bulk positions list omits these fields. The stress wallet has 359 supply histories, so loading performance for each would consume 359 additional calls. Keep the indexed totals and event cursors for lifetime earnings. For rolling and custom periods, keep both boundary balances and cash flows. When a market closes at a profit, deposits minus withdrawals is negative even though outstanding capital is zero.

In a read-only comparison, three closed positions matched exactly. On Ethereum at block 26,643,590 a quiet WETH market had gone 414 days since the stored market totals changed. Using stored totals gave 64,576,161,532 wei of lifetime earnings. Simulating interest accrual before reading totals gave 27,000,859,095,593 wei, exactly matching REST. A partial withdrawal also matched after accrual. The adapter differed by 231 raw units even then. Lifetime earnings still use the stored balance.

For direct Blue supplies, Yesterday covers the previous UTC day, including the opening midnight and excluding the closing midnight. One batched indexer query combines `PositionDailyFlow` with the latest `MarketDailySnapshot` before the day and any update during the day. An idle wallet can still earn. If yesterday has no flow, use today's opening shares or the unchanged live shares after checking the indexed position and activity cursor. The SDK accrues from the last recorded market state to each cutoff independently, including fee shares. Unsupported markets or inconsistent shares use the existing chain-level snapshot path.

The daily totals give the change in principal. Multiple activity times require a bounded supply and withdrawal query to weight the wallet's capital for realized APY. In a December 16, 2026 UTC replay, 20 of 30 accounts needed only the daily query and 10 needed the timing query. Across 105 markets, supply assets and shares matched Morpho at all 210 cutoffs. Replaying individual events against those values matched the earnings and APY of all 176 positions with capital. Eleven new deposits had no exposure that day.

[Vault V2 performance](https://docs.morpho.org/api/vaults-v2/user-v2-vault-position-performance/) accounts for share transfers. Two cumulative readings can cover a UTC date range. Check `as_of.timestamp` because the history is hourly or based on the last position change. This is useful for a single vault. The portfolio currently estimates earnings from the current balance and share-price change over the window. Deposits or transfers within the period can make those measures diverge.

If the indexer times out, the legacy activity fallback rejects `marketUniqueKey_in` above 100 IDs with HTTP 200 and `BAD_USER_INPUT`. For larger sets the fallback pages each account scope and chain over the same time interval and applies the allowed market IDs before returning rows. Exercise this case with blacklisted positions disabled.

## Use Monarch for facts it already indexes

The checked `envio-indexer/schema.graphql` has `Market`, `MarketHourlySnapshot`, `MarketDailySnapshot`, `Position`, `PositionDailyFlow`, Morpho event tables, `Vault`, `VaultAdapter`, `Adapter`, `VaultCap`, and deposit/withdrawal tables. It has no Vault V2 share-transfer/holder table. The data-api metrics job still obtains market metadata/prices/listing from Morpho and uses the indexer for event flows; exposing cached flags does not remove that upstream dependency.

| Read family | Appropriate source | Remaining work |
| --- | --- | --- |
| Market identity/state, user market positions | Monarch indexer + live RPC | Wallet and vault caps share targeted reads. Missing token metadata on these paths uses batched RPC. Blue REST covers discovery during indexer failures, including exited positions. |
| Earnings and market activity/participants | Monarch position aggregates, daily flows, events and snapshots | Wallet history is requested across chains in one paginated query. Reports use chain and loan-asset market IDs. Outage, adapter and participant fallbacks still use GraphQL. |
| Vault V2 configuration, roles, caps and adapters | Monarch indexer + existing RPC | Already primarily Monarch-backed. |
| Vault V2 holder discovery, including transfers | Morpho REST `GET /v0/vaults-v2/users/{user-address}/positions` | Migrated here. Monarch can replace it after indexing ERC20 share transfers and backfilling holder state. Deposits or ownership alone are insufficient. |
| Canonical USD token prices | Morpho bulk `/markets/blue/tokens` for positions. Other consumers still backfill via batched GraphQL. | The portfolio and supply rows share one catalog. Unquoted balances stay visible separately and are excluded from USD and yield calculations. The bulk feed is used by Monarch's listed-token job and is outside the versioned OpenAPI contract. Add a shared backend price cache before replacing the remaining batches with per-token REST. |
| Official market listing | Morpho REST `/v0/blue/markets` with documented `listed` filter | The directory is cursor-paged and cached. All 733 supported listed market IDs matched the previous source in a live comparison. |
| Vault V1 catalog and allocations | Morpho REST `/v0/vaults-v1` and targeted allocations, plus RPC | The remaining catalog query includes allocations and descriptions. It matched all 589 previously displayed supplying relationships. Positive supply alone missed 158 of them. V1 allocator authorization, fees and caps now use contract multicalls. |
| Vault V2 history/branding and market supplying vaults | REST history/details and targeted market vaults, or Monarch snapshots where equivalent | V2 history and wallet curator profiles now use REST. Settings and trusted-vault metadata still require unlisted vaults and branding. Hourly history uses share-price pairs six hours apart. Longer charts label the REST averaging window separately from the current six-hour rate. The V1 directory is cached for 30 minutes with no interval. The [private relationship lookup](https://github.com/antoncoding/monarch/pull/670) is a separate dependency. |
| Market detail | Monarch state + one same-block multicall for the selected market | The indexer supplies collateral and realized debt. A validated on-chain observation at least as recent as the indexed state supplies both balances and IRM inputs. A targeted official quote can recover a missing row if the RPC read fails. Morpho warnings, token details, reference USD prices and supplying vaults share a one-hour cache with manual refresh. Transaction oracle reads are separate. |
| Instant rates | Morpho SDK + indexed state | The list, detail and portfolio project spot supply, borrow and target APY from the same accrued state. Only displaying or sorting by rolling APYs triggers the table’s historical rate requests. |
| Rolling averages | [Shared hourly snapshot](https://github.com/monarch-xyz/data-api/pull/19) | 6h, 24h, 7d and 30d are available in the API. The existing table, position views and chart consume 24h, 7d and 30d. A single missing market can use [Morpho REST](https://docs.morpho.org/api/blue/get-market-apy-averages/). Multiple missing rows still use batched GraphQL to avoid per-market requests. |
| Rewards | Existing Merkl integration | Manual refresh on the market screens. |

### Market refresh behavior

Markets displays saved rows immediately and checks them on the first visit in a new document, including a browser reload. In-app navigation reuses the completed read. While the check runs, saved numbers appear in grey with a moving highlight. A failed check leaves the numbers available with a retry notice. The relative timestamp tracks the registry, even if a newer detail quote updated one row. It warns after five minutes. Refresh requests market data and prices, the displayed reward campaigns and active historical columns.

On a cold visit with unknown tokens enabled, the table can show markets with recognized assets while token metadata loads. The partial list stays local to the table. Only the completed registry drives historical rate requests, missing-price batches and persistence.

Visible detail and transaction screens share a 30-second market query. Transaction oracle reads and connected account positions use the same cadence. Allocator roles, fees and caps are read when an eligible transaction dialog opens. A failed quote refresh preserves the previous data and exposes a retry. Catalogs and rewards do not run interval, focus or reconnect refreshes on these routes. Other routes keep their own policies.

Morpho retired `Market.riskAnalysis`. The separate `Market.warnings` field still supplies oracle and bad-debt warnings and is deprecated with GraphQL. Keep it until the remaining flags have verified replacements. An unavailable check must stay visible. Local checks and Monarch bad-debt metrics remain independent.

Migrate the data-api scheduled jobs as well as the browser callers; otherwise metrics, token prices, official flags and vault caches can silently stop refreshing. The earlier research also identified the oracle scanner's fallback and two allocator-service clients; their production deployment was not verified in this investigation.

The current official shutdown date is **2027-01-31**; the older research recorded earlier field-level warnings. Prioritize the remaining GraphQL reads ahead of the full shutdown rather than relying on field cleanup alone. REST and GraphQL share the same unauthenticated IP quota: 750 requests/minute and a severe threshold of 834 requests/10 minutes, which can trigger a seven-day block. A REST URL change alone cannot solve overfetching.

Sources: [official migration guide](https://docs.morpho.org/developers/api/migrate-from-graphql/), [rate limits and API reference](https://docs.morpho.org/api/#rate-limits-and-best-practices), [OpenAPI schema](https://docs.morpho.org/openapi.json), [API changelog](https://docs.morpho.org/developers/api/changelog/).

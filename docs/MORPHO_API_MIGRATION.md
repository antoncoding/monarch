# Morpho API migration and positions request validation

Checked 2026-12-16 against the deployed positions bundle, live Monarch indexer, current Morpho OpenAPI schema, and the earlier Codex research “Find Morpho API deprecations” (2026-11-27).

## Confirmed failure

The production example starts ten Morpho whitelist scans from `DataPrefetcher`, ten chain-specific Vault V2 holder lookups, and one global Vault V1 catalog lookup. Morpho rate-limits the CORS preflights with HTTP 429. The browser reports `TypeError: Failed to fetch`, and the default React Query policy retries twice: 63 logical Morpho attempts in about four seconds, with additional preflight traffic. This was bounded retry amplification, not an infinite React effect or recursive pagination loop.

Separately, `useUserPositions` issued one Monarch market-shell query per discovered market. The stress account below has 364 markets across eight chains. Those shells now use one targeted cross-chain query (chunks of at most 1,000 IDs), followed by one shared token-metadata resolution. Missing shells retain the Morpho fallback, also queried as targeted cross-chain batches instead of one call per market.

The fix removes global whitelist prefetch, leaves whitelist fetching with its consumers, stops retrying browser fetch TypeErrors, replaces the ten holder GraphQL calls with the REST holder list, and honors a shared persisted Morpho `Retry-After` deadline. REST pages are sequential, forward opaque cursors unchanged, dedupe by chain/address, and reject a repeated cursor. Discovery still includes unlisted, transferred-in and exited shares; live balances still come from the existing RPC reads.

## Preview accounts

Preview: [PR #664 deployment](https://monarch-git-codex-fix-graphql-requ-63f21b-antoncodings-projects.vercel.app). Counts are indexed rows observed on 2026-12-16, before application visibility settings or live RPC balances.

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

## Use Monarch for facts it already indexes

The checked `envio-indexer/schema.graphql` has `Market`, `MarketHourlySnapshot`, `MarketDailySnapshot`, `Position`, `PositionDailyFlow`, Morpho event tables, `Vault`, `VaultAdapter`, `Adapter`, `VaultCap`, and deposit/withdrawal tables. It has no Vault V2 share-transfer/holder table. The data-api metrics job still obtains market metadata/prices/listing from Morpho and uses the indexer for event flows; exposing cached flags does not remove that upstream dependency.

| Read family | Appropriate source | Remaining work |
| --- | --- | --- |
| Market identity/state, user market positions | Monarch indexer + live RPC | Targeted market batching is included here; keep Morpho fallbacks isolated during migration. |
| Earnings and market activity/participants | Monarch position aggregates, daily flows, events and snapshots | Remove remaining Morpho fallback dependencies after parity checks, especially asset-filtered reports. |
| Vault V2 configuration, roles, caps and adapters | Monarch indexer + existing RPC | Already primarily Monarch-backed. |
| Vault V2 holder discovery, including transfers | Morpho REST `GET /v0/vaults-v2/users/{user-address}/positions` | Migrated here. Monarch can replace it after indexing ERC20 share transfers and backfilling holder state. Deposits or ownership alone are insufficient. |
| Canonical USD token prices | Morpho REST `/v0/tokens/{chainId}:{address}/price`, cached by chain/address | Still GraphQL-backed in the app. REST is per token, so avoid replacing one batch with an uncontrolled request per row; share cached prices through the data API. |
| Official market listing | Morpho REST `/v0/blue/markets` with documented `listed` filter | Cache centrally. The indexer has onchain facts, not Morpho's offchain registry membership. |
| Vault V1 catalog and allocations | Morpho REST `/v0/vaults-v1` and targeted allocations, plus RPC | Still GraphQL-backed. REST directory membership differs: it includes listed vaults and V1 vaults referenced by V2 adapters. Preserve product membership deliberately. |
| Vault V2 history/branding and market supplying vaults | REST history/details and targeted market vaults, or Monarch snapshots where equivalent | Still partly GraphQL-backed. Avoid an extra metadata/state/price call for every directory row. |
| Instant rates | Existing Morpho SDK + indexed/RPC state | Preserve current instant rates: REST exposes realized APY windows, not the same measure. |
| Rewards | Existing Merkl integration | Keep independent of Morpho GraphQL. |

Migrate the data-api scheduled jobs as well as the browser callers; otherwise metrics, token prices, official flags and vault caches can silently stop refreshing. The earlier research also identified the oracle scanner's fallback and two allocator-service clients; their production deployment was not verified in this investigation.

The current official shutdown date is **2027-01-31**; the older research recorded earlier field-level warnings. Prioritize the remaining GraphQL reads ahead of the full shutdown rather than relying on field cleanup alone. REST and GraphQL share the same unauthenticated IP quota: 750 requests/minute and a severe threshold of 834 requests/10 minutes, which can trigger a seven-day block. A REST URL change alone cannot solve overfetching.

Sources: [official migration guide](https://docs.morpho.org/developers/api/migrate-from-graphql/), [rate limits and API reference](https://docs.morpho.org/api/#rate-limits-and-best-practices), [OpenAPI schema](https://docs.morpho.org/openapi.json), [API changelog](https://docs.morpho.org/developers/api/changelog/).

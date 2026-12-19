# Proposed migration of market vault discovery

The **Trusted By** column and market detail should agree on which vaults use a market. A vault can be configured with zero current supply. Filtering for positive balances lost 158 of the 589 relationships checked in the [migration audit](MORPHO_API_MIGRATION.md).

## Dependency

Morpho documents [market vault discovery](https://docs.morpho.org/api/blue/list-vaults-configured-for-or-holding-a-position-in-a-market/) as private. Keep the existing sources until server access is available and coverage has been measured. Keep any private key in the data API. A browser must never receive it.

## Proposed data flow

1. In the data API, read `GET /v0/blue/markets/{chainId}:{marketId}/vaults` with a bounded queue. Follow cursors to completion. Treat a repeated cursor, invalid page, timeout, or authorization error as an incomplete read. Honor Retry-After.
2. Preserve V1 and V2 relationships, including unlisted vaults and zero balances. Key records by chain, market, vault version and address. Preserve adapter details separately so a vault with several adapters appears once in the table.
3. Publish complete per-market snapshots with an observation time. A successful empty result can remove a relationship. A failed page keeps the previous snapshot and its original timestamp. Share the directory across list and detail without starting a lookup per table row.
4. Keep transaction checks separate. Vault discovery alone establishes neither allocator permission nor executable liquidity. Recheck current roles, fees, flow caps, positions and balances for executable reallocations. Reject a plan when verification fails.

## Conditions for switching

- Compare the same markets and block ranges against the current V1 allocation directory and V2 adapter lookup. Investigate any missing vault, especially zero-balance, unlisted and multi-adapter cases.
- Replay a failed second page, an expired credential, rate limiting, a delisting and a verified empty result. Check that failures cannot erase the last complete directory or authorize a transaction.
- Confirm in the browser that a full table and a direct detail link agree and never contact the private host. Keep a rollback path to the existing source while both are available.

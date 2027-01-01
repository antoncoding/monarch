# Verifying changes in Monarch

Use the sections relevant to the change. Replay the same user action with the same inputs on the affected and fixed builds. For a rejected API request, check the actual operation, variables and response body, including GraphQL errors on HTTP 200 and deprecation warnings.

## Request limits and UI availability

For changes to data loading, use a production build or preview. Compare a cold load with a stale tab return. For pagination or polling changes, also hide the tab mid-request, restore two tabs and reconnect. Inject failures in the browser to avoid exhausting a live provider’s quota.

| Check | What to verify |
| --- | --- |
| Respect rate limits | Simulate HTTP 429 while requests are queued. Verify zero new requests against that quota during `Retry-After`, then a paced recovery. Morpho REST and GraphQL share a cooldown across tabs and reloads. Monarch’s data API has its own. Do not automatically retry a rejected query or blocked CORS preflight. |
| Prevent bursts | For each RPC endpoint, the Monarch indexer, Monarch data API and Morpho, record total requests, peak starts in any one second and peak concurrent requests. Include retries and count OPTIONS separately. Investigate higher peaks even if total traffic falls. Pause background reads in hidden tabs. Resuming or refreshing must not replay completed pages or release the backlog at once. |
| Keep the page usable | Stall or fail an optional API. Measure time to usable rows, compare balances and open the affected action while the request is still pending. A slow vault catalog must not hide direct positions. If allocator data fails, a user must still be able to borrow within verified market liquidity. |
| Protect dependent actions | If a required balance, permission, fee or cap cannot be verified, block only the affected action before signing. Explain why, keep unrelated actions available and verify recovery after a successful refresh. Stale data cannot authorize a transaction. |

Check the limits in the [Morpho fetcher](../src/data-sources/morpho-api/fetchers.ts), [Monarch indexer and data API fetchers](../src/data-sources/monarch-api/fetchers.ts) and [analytics RPC client](../src/utils/rpc.ts). Count requests after RPC libraries split or retry calls. Compare the same [sample accounts](MORPHO_API_MIGRATION.md#preview-accounts) for portfolio changes.

## Async And Errors

- Define and follow API outcome contracts at the shared transport/data-source boundary: confirmed absence is `null` for a nullable entity or an empty collection; transport, timeout, decoding, malformed required fields, and unexpected GraphQL failures are errors. Never use the same `null`/empty fallback for both absence and unavailability.
- Normalize only recognized not-found responses. Preserve valid partial data for not-found-only errors, but reject mixed not-found and other GraphQL errors. Model explicit nullable fields in TypeScript and distinguish them from missing required fields.
- Test these contracts through the real shared fetcher with raw response envelopes: success, empty, NOT_FOUND, explicit entity null, malformed data, unexpected/mixed errors, and mixed-chain success/absence. Caller-only mocks of already-normalized results are insufficient.
- A background refresh error must preserve last-good rows and aggregate values with a warning/retry; first-load failures must not look like confirmed empty state. Retaining holdings must not suppress independent price errors.

## State Persistence

- Do not call `window.localStorage` directly in new code.
- Use an existing persisted Zustand store for user preferences or shared app state.
- Use the project storage adapter (`local-storage-fallback`) only inside a small shared utility when the value is a browser-scoped hint or cache, not durable app state.
- Storage utilities must namespace keys, normalize values, and catch unavailable-storage or quota failures.
- Large API responses and metadata caches must use the IndexedDB-backed API response cache, not persisted Zustand/localStorage. Measure representative serialized payloads when cache size is not obviously bounded below WebKit's quota.
- Validate SSR/client boundaries when persistence touches browser-only APIs.
- State-transition tests must use store actions and verify prior snapshots/query keys remain unchanged. Do not mutate `getState()`/`getInitialState()` results to make an SSR harness behave like a client.
- Preset or subscription toggles must not delete user-owned persisted selections. Preserve the raw user list and dedupe or hide preset overlaps in derived views unless the user explicitly removes them.

## Data And Domain Flows

- Data fetching should use existing React Query hooks and established cache keys where possible.
- Keep global metadata scans out of unrelated page startup. Forward REST cursors unchanged and stop on a repeated cursor.
- Please respect the setting in "useCustomRPC" whenever a request is RPC-related.
- Default RPC selection must use each chain's configured `NEXT_PUBLIC_*_RPC` directly. Do not add a shared provider-priority layer that can override a chain-specific endpoint; verify env-backed RPC changes in the compiled client bundle without exposing credential-bearing URL paths.
- External GraphQL API field removals should be checked against the live schema or official changelog, then handled at the shared query/module boundary with aliases or shared mappers when preserving Monarch's internal domain contract.
- Shared Morpho API callers must gate requested chain IDs with the Morpho API support helper before building GraphQL variables; Monarch-supported chains are not always Morpho-API-supported chains.
- External API list mappers must isolate nullable or malformed records at the item boundary so one bad record does not fail an entire page, chain, or batch; pagination offsets should still use the raw API page size/count, not the post-filtered valid item count.
- Grouped fetching via RPC must be bundled with `multicall` to increase efficiency if they're on the same chain or block.
- Domain matching, token resolution, unit conversion, entity ID normalization, address normalization, and formatting should live in shared chokepoints.
- Multi-chain logic must respect chain ID and address together; do not match by address alone across chains.
- Address grouping/comparison must normalize case at the shared domain chokepoint; mixed primary/fallback sources may return the same token with different casing.
- Address equality checks must compare lowercase-normalized values, or use a helper that normalizes both sides; do not compare raw wallet, SDK, or API address strings directly.
- Fallback data should be marked or shaped consistently with primary data so downstream components can reason about it safely.
- All-chain metadata aggregators that call hooks explicitly must cover every entry in `ALL_SUPPORTED_NETWORKS`. When adding a chain, compare the hook query list with the supported-network list and verify the live metadata source serves that chain ID.
- Metadata-backed display guards must expose readiness through the shared dependency-status layer, must not treat missing metadata as a negative match, and must preserve the list or previous data while the guard cannot be evaluated.
- Market-table data enrichments that affect visible columns or sorting must report degraded readiness to the shared market-data notice surface instead of silently replacing values with empty placeholders.
- Market reward campaign display must use Merkl campaign/opportunity data through the shared `/api/merkl` path; do not attach generic HOLD/vault opportunities to Morpho markets unless the campaign identifies a market or an explicit single-token "any Morpho Market" incentive.
- Vault V2 reward APR display must use Merkl opportunities by vault address through `/api/merkl` when Merkl has the reward; do not add a Morpho API reward-field dependency unless Merkl lacks the data.
- Vault V2 Merkl opportunity lookups by vault address must not require `mainProtocolId=morpho`; ERC20LOGPROCESSOR vault campaigns can be live for a Morpho vault address without that protocol classification.
- User reward claiming must use Merkl `/v4/users/{address}/rewards/summary` claim/proof data; deprecated Morpho URD/non-Merkl reward claim paths and Merkl legacy combined reward endpoints should stay out of the app.
- Large optional metadata or enrichment queries used only for secondary badges, warnings, filters, or tooltips must be gated or deferred so core table rendering does not wait on them during cold start.
- Vault-scoped pages with configured cap or market IDs must use targeted market reads for first render; do not wait on the global market registry when the vault metadata already identifies the relevant markets.
- Opened V2 vault pages must resolve the connected wallet's shares independently of vault ownership or discovery lists, use the vault's share-to-asset conversion, and distinguish failed reads from confirmed zero balances. Verify a non-owner depositor, wallet changes, and post-transaction refresh.
- Wallet-level V2 vault positions must discover deposit receivers and share holders independently of vault ownership and listing status. Confirm positive balances onchain, preserve last good data on failed reads, and test a non-owner depositor plus an exited position. Management lists must keep their owner-only scope.
- In Positions and Vault, fail the balance RPC after discovery. Use Morpho's indexed amounts for display only. Verify the estimate marker, disabled balance-dependent actions, missing earnings and recovery after a successful RPC refresh. Confirmed onchain zero must win over positive indexed balances. An omitted or malformed API balance must never be interpreted as a confirmed exit.
- Vault adapter selection must be cap-aware when a vault has multiple active adapters; do not let list order alone choose the adapter used for positions, activity, withdrawals, or settings.
- On a cold multi-chain portfolio, compare request counts, concurrent reads and peak starts per second for RPC, data API, indexer and Morpho. Include an outage and verify a personally blocked market stays hidden on both primary and fallback discovery when blacklisted positions are disabled.
- Position market metadata must use targeted batches keyed by chain and market ID; verify a large multi-chain portfolio does not issue one indexer request per position.
- Verify market rate requests use selected chain and market pairs, with no more than 100 selectors per request. A failed refresh must retain verified listings. Confirm a manual retry recovers the failed network. Check that default Markets, idle timers, refocus and reconnect do not start `AllVaults`. Confirm labels and Trusted By still load the catalog on demand.
- Verify token metadata with unknown tokens enabled and disabled. Only successful targeted omissions get a short cache lifetime. Closed token tooltips should not request risk snapshots, and vault caps must use scoped market batches.
- Expensive queries must not start with placeholder dependency data that immediately invalidates the same query. Gate on prerequisite readiness, or use a stable query key that does not refetch equivalent work.
- Vault analytics must keep chain lists and period boundaries stable after first resolution; background dependency updates must preserve rendered chart data instead of re-entering a cold skeleton.
- When vault-native APY history is unavailable but share-price history exists, derive APY at the shared history-query boundary and label the actual sampling lookback.
- Expensive enrichment queries derived from filtered, sorted, or paginated rows must wait for the inputs that can change those rows, such as USD price enrichment, before they start.
- Portfolio and position analysis must preserve transaction-discovered market IDs even when current on-chain balances are zero. Generic list-level hide settings must not remove those markets from summary or history inputs.
- Lifetime position earnings must use indexed lifetime aggregates plus only events strictly after the aggregate's block/log cursor, with a zero opening balance before the first supply. Complete paginated history is a fallback for indexes that do not expose the aggregate; do not request protocol contract state at chain block 0.
- All-time position charts must use stable completed daily-flow buckets plus the live position endpoint; transaction-history tables must page at the data boundary instead of downloading lifelong events and slicing in the component.
- Exception: the blacklisted-position visibility preference allows users to opt out. This preference must filter at the shared `useUserPositions` boundary so visible rows and portfolio APR/APY agree.
- Test partial pricing with the same asset on two chains. Unquoted holdings must stay visible and separate from priced amounts, contribute neither earnings nor capital to APY, and never trigger per-asset requests. Distinguish an unpriced balance from an empty portfolio.
- Verify legacy positions with a known token decimal change against their original market units. Keep reporting precision separate from wallet and transaction amounts. Compare visible counts and plausible balances as well as request counts on real wallets.
- Check repeated partial history refreshes, vault-only block lookup failures, and a full page at the combined history limit. Distinguish an unavailable vault directory from a confirmed removal of its last allocation.
- Force an indexer history failure with 100 and 101 market IDs. Verify fallback pages retain the account, chain and time range and exclude unrelated markets before applying the requested offset. Check GraphQL errors even on HTTP 200.
- Simulate a failed refresh after a deposit. Never pair newly increased balances with stale or incomplete transaction history for earnings. Check mixed-precision asset breakdowns in both row orders, and verify failed role refreshes invalidate cached allocator plans.
- Verify physical RPC attempts on preflight/429 failures, including the vault share multicall through the real analytics transport. Network deadlines must start after queue admission.
- On a saved portfolio, hold the combined discovery request open and check that individual accounts do not start their own discovery. Verify individual discovery can still recover a failed combined request.
- Hide a page with a loaded price catalog and missing-price batch until both are stale. With focus refresh disabled, returning to the tab must not repeat either read.
- Current portfolio value and holdings breakdowns must use current positive balances only; history-preserved zero-balance positions belong in analytics/history inputs, not current holdings tooltips.
- Shared components/modals launched from multiple pages may receive prefetched data, but every launcher must be verified to provide the same canonical data source and field completeness; do not let one route skip fields required by shared limits, previews, or transaction availability.
- Keep private service origins, generated provider URLs, secrets, tokens, account IDs, and credential-shaped examples out of git. Use placeholders in committed examples and set real values only in deployment secret managers or local untracked env files.
- Public routes that trigger user-owned backend artifacts must verify wallet ownership server-side. Use a server-reconstructed message and a single expected verification chain unless the product explicitly needs chain-specific ownership.


## Transactions And Wallet Flows

- Any flow that sends Morpho actions through Bundler V2 must pass through `useBundlerAuthorizationStep`.
- Preserve the distinction between signature mode and transaction mode for approvals.
- Use shared logic hooks like useBundlerAuthorizationStep, useTransactionWithToast, useTransactionProcessStore...etc. Look at a similar hook and try to follow the pattern instead of creating from scratch.
- Validate chain IDs, token addresses, and allowance/permit assumptions at the transaction boundary.
- Verify chain-specific bundler and approval targets against the canonical deployment address for that chain. Deployed bytecode alone is insufficient because compatible bundler code may exist at multiple addresses.
- Make sure chain switching and wallet connection are handled. Use shared component like `ExecuteTransactionButton`.
- Post-confirmation referral attribution must be fire-and-forget; it must not block, fail, or change the user transaction success flow.


## UI And Accessibility

- Avoid repeated large UI blocks; extract or reuse only when it reduces real duplication.
- Validate loading, empty, disabled, error, and success states for changed flows; period-derived metrics must not show stale values while recalculating.
- Related analytics sections that share period-dependent data should expose one period control at the shared container level, not competing child-level dropdowns.
- Yield, rate, and share-price charts must use period-aware minimum y-axis bands when comparing growth; do not let data-only auto-fit scaling make materially different APRs look visually identical.
- Cold-start loading for optional metadata or enrichment must not trigger warning/error banners; warn only after a source is partial, stale, or unavailable.
- Product routes must not add render-blocking external font CSS or multi-megabyte custom font assets to the app shell; prefer system font stacks or prove a small subset budget.
- Font performance changes must preserve the intended design-token font families. Optimize with self-hosted subsets or scoped loading, not by silently mapping custom font utilities to system stacks.
- Dismissible data-quality warnings must be keyed per failing source and use a bounded TTL, so dismissing one source does not hide unrelated failures.
- Do not use Next.js raw image patterns where the project expects `next/image`.
- Components using Radix `Slot`/`asChild` must pass exactly one child; do not append loading spinners, icons, or other siblings beside the slotted child.
- Identity metadata must extend the existing account/header surface before adding a new card; do not repeat the same avatar, address, name, or kind badge in a second nearby panel.
- In one identity header, express the entity kind once as the main identifier; relationship rows should show only secondary facts and counterpart links.
- Neutral identity classifications such as ENS, vault, and adapter must not use warning icons, warning copy, or warning-colored treatments.
- Relationship metadata must not link to the current page's own account again; only link to counterpart accounts, external protocol pages, or expandable details.
- V2 vault position pages must not render native vault-address market or vault tables when the meaningful market exposure is held by a linked adapter.
- Vault and adapter relationship UI should prefer short chips, address badges, and structural grouping over explanatory paragraphs.
- Vault adapter labels must come from confirmed adapter type metadata or fall back to a generic "vault adapter" label; do not infer protocol-specific adapter types from a missing `adapterType`.
- Vault identity and vault action links should resolve to Monarch's canonical `/vault/:chainId/:address` route by default; external Morpho vault links belong only in explicit "View on Morpho" actions.
- Use available entity icons in compact metadata chips before adding extra explanatory text.
- Dense product headers should use compact chips, short address links, icon buttons, and tooltips for secondary navigation; avoid long text buttons unless they are the primary action.
- Downstream detail-panel empty states must not contradict confirmed parent/header metadata; if a relationship is configured but no child detail exists, hide the optional panel or use neutral child-specific copy.
- Selection lists should expose the inverse action at the selection point; a selected row should not become a disabled dead end when the only removal path is elsewhere.
- Make sure Mobile view is considered.
- Simplify wording to provide a clear call to action; remove unnecessary explanations. Focus on what a user should do and what they should see, not what you want to say.
- Modals should let the main panel own vertical scrolling; avoid nested scroll regions inside sections unless the content needs an independent fixed context.

### Markets row expansion

At 1500 px wide, open Markets in Responsive mode with the default columns. Expand and collapse the Base USDC / cbBTC row with the BTC/USD warning. The table edges and column headers should stay in place as the warning wraps. Repeat in Full Width mode. At phone width, scroll the table horizontally and check that the detail text stays visible.

### Market table cards

Switch between Activities and Positions on a market. Top Suppliers and Top Borrowers should match the activity cards with a single small, uppercase secondary title inside the border and actions aligned right. At phone width, scroll a wide borrower table horizontally and confirm the title and buttons stay in place. Check both filters, borrower column preferences, loading and empty states, and pagination outside the card.

### Search and keyboard focus

In light and dark mode, open the Positions address search by clicking the magnifier and again with Enter. The field should accept typing immediately with a thin neutral underline and no outer ring. Escape should close it. Check Markets search, compact search, and a dialog input as well. Tab and Shift+Tab should visibly identify the focused control without an orange outline. Keep validation errors visible.

### Modal spacing and focus regression

1. Open Supply with a pointer, then with Enter. The dialog should receive initial focus without highlighting the title or close action. Tab and Shift+Tab should show a visible focus indicator and stay in the dialog. Check that Create portfolio still focuses its name field.
2. Switch to Withdraw on a supplied position and type an amount. Verify a neutral underline appears while editing and disappears on blur. The amount should align with its label. Cancel without submitting.
3. Check Supply and Borrow with both overlay and space-reserving scrollbars. Use a short window to force vertical scrolling. Measure from the inside of the dialog border to the market row and amount cards. The two sides should match at 20 px with default font sizing, including the scrollbar. The close icon should align with the right edge of the cards.

## Local checks

Use the project-pinned tools. Run focused tests as you iterate and the relevant checks on the final change. `pnpm exec biome check` accepts file paths, `pnpm typecheck` checks TypeScript, and `pnpm test:contracts` exercises the offline contracts. For data loading changes, report the observed traffic, what the user could do and any gaps.

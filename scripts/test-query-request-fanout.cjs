// biome-ignore-all lint/style/noDoneCallback: node:test passes TestContext, not a completion callback.
'use strict';
process.env.NEXT_PUBLIC_MONARCH_API_NEW = 'https://indexer.invalid';
process.env.NEXT_PUBLIC_DATA_API_BASE_URL = 'https://data.invalid';
require('tsx/cjs');
for (const extension of ['.png', '.svg', '.webp', '.jpg']) {
  require.extensions[extension] = (module) => {
    // biome-ignore lint/suspicious/noExportsInTest: Image stub for transitive token imports.
    module.exports = { src: '/test-image.png', width: 16, height: 16 };
  };
}
const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { QueryClient, QueryClientProvider, useQueryClient } = require('@tanstack/react-query');
const { PathnameContext } = require('next/dist/shared/lib/hooks-client-context.shared-runtime');
const { QueryProvider } = require('../src/components/providers/QueryProvider');
const { DataPrefetcher } = require('../src/components/DataPrefetcher');
const useUserPositions = require('../src/hooks/useUserPositions').default;
// The bare Node JSX transform uses the classic runtime.
globalThis.React = React;

test('positions cold start does not prefetch the global Morpho whitelist', () => {
  const client = new QueryClient();
  renderToString(
    React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(PathnameContext.Provider, { value: '/positions/0x123' }, React.createElement(DataPrefetcher)),
    ),
  );
  assert.equal(client.getQueryCache().findAll({ queryKey: ['morpho-market-metadata'] }).length, 0);
  client.clear();
});

test('production retry policy does not amplify a rate-limited CORS preflight', async () => {
  let client;
  function Probe() {
    client = useQueryClient();
    return null;
  }
  renderToString(React.createElement(QueryProvider, null, React.createElement(Probe)));
  let calls = 0;
  await assert.rejects(
    client.fetchQuery({
      queryKey: ['test-cors-rate-limit'],
      queryFn: () => {
        calls++;
        throw new TypeError('Failed to fetch');
      },
      retryDelay: 0,
    }),
    /Failed to fetch/,
  );
  assert.equal(calls, 1);
  const retry = client.getDefaultOptions().queries.retry;
  assert.equal(retry(0, new Error('Network response was not ok from Morpho API: 429 Too Many Requests')), false);
  assert.equal(retry(0, new Error('Temporary RPC error')), true);
  assert.equal(retry(2, new Error('Temporary RPC error')), false);
  client.clear();
});

function marketRegistryQuery(t) {
  const { CustomRpcProvider } = require('../src/components/providers/CustomRpcProvider');
  const { useMarketsQuery } = require('../src/hooks/queries/useMarketsQuery');
  let client;
  function Probe() {
    client = useQueryClient();
    useMarketsQuery();
    return null;
  }
  renderToString(React.createElement(QueryProvider, null, React.createElement(CustomRpcProvider, null, React.createElement(Probe))));
  t.after(() => client.clear());
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  return client.getQueryCache().find({ queryKey: ['markets'], exact: false });
}

test('a late registry failure keeps cached markets without replaying pages or scanning Morpho', async (t) => {
  const query = marketRegistryQuery(t);
  const cached = { markets: [{ uniqueKey: 'cached' }], robinhoodRows: [], tokenMetadataUnavailable: false };
  query.setData(cached);
  const offsets = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { variables } = JSON.parse(init.body);
    offsets.push(variables.offset);
    if (variables.offset === 0) return Response.json({ data: { Market: new Array(variables.limit).fill({}) } });
    return new Response(null, { status: 504 });
  });
  await assert.rejects(query.fetch(), /504/);
  assert.deepEqual(offsets, [0, 1000]);
  assert.deepEqual(query.state.data, cached);
  assert.equal(query.options.refetchOnWindowFocus(query), false);
  assert.equal(query.options.refetchOnReconnect(query), false);
  assert.equal(query.options.refetchOnMount(query), false);
});

test('a cold registry outage tries supported chains once and surfaces the error', async (t) => {
  const query = marketRegistryQuery(t);
  const { MORPHO_API_SUPPORTED_NETWORKS } = require('../src/config/dataSources');
  const chains = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { variables } = JSON.parse(init.body);
    if (variables.where) chains.push(...variables.where.chainId_in);
    return new Response(null, { status: 503 });
  });
  await assert.rejects(query.fetch(), /503/);
  assert.equal(fetch.mock.callCount(), 1 + MORPHO_API_SUPPORTED_NETWORKS.length);
  assert.deepEqual(chains.sort(), [...MORPHO_API_SUPPORTED_NETWORKS].sort());
  assert.equal(query.state.data, undefined);
});

test('indexer pagination parks the next page while hidden, resumes once and drops cancelled queries', async (t) => {
  const { fetchMonarchMarkets } = require('../src/data-sources/monarch-api/markets');
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const original = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    globalThis.document = original;
  });
  const offsets = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const {
      variables: { offset, limit },
    } = JSON.parse(init.body);
    offsets.push(offset);
    doc.visibilityState = 'hidden';
    if (offset) return new Response(null, { status: 504 });
    return Response.json({ data: { Market: new Array(limit).fill({}) } });
  });
  const load = assert.rejects(fetchMonarchMarkets(), /504/);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.deepEqual(offsets, [0]);
  const controller = new AbortController();
  const cancelled = fetchMonarchMarkets(undefined, {}, { signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  await load;
  assert.deepEqual(offsets, [0, 1000]);
});

test('an indexer repeating a full page cannot create an endless registry or position scan', async (t) => {
  const { fetchMonarchMarkets } = require('../src/data-sources/monarch-api/markets');
  const {
    fetchMonarchUserPositionMarketsForNetworks,
    fetchMonarchPortfolioPositionMarketsForNetworks,
  } = require('../src/data-sources/monarch-api/positions');
  const user = '0x1111111111111111111111111111111111111111';
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => {
    const {
      variables: { limit, offset },
    } = JSON.parse(init.body);
    assert.ok(offset <= limit);
    const rows = Array.from({ length: limit }, (_, i) => ({
      user,
      chainId: 1,
      marketId: `0x${i.toString(16).padStart(64, '0')}`,
      firstSupplyTimestamp: null,
      supplyShares: '1',
    }));
    return Response.json({ data: { Market: rows, Position: rows } });
  });
  await assert.rejects(fetchMonarchMarkets(), /did not advance/);
  await assert.rejects(fetchMonarchUserPositionMarketsForNetworks(user, [1]), /did not advance/);
  await assert.rejects(fetchMonarchPortfolioPositionMarketsForNetworks([user], [1]), /did not advance/);
  assert.equal(request.mock.callCount(), 6);
});

test('cancelling paginated history prevents later pages and fallback after a hidden tab resumes', async (t) => {
  const { fetchAllUserTransactions } = require('../src/hooks/queries/fetchUserTransactions');
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const original = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    globalThis.document = original;
  });
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => {
    const {
      variables: { limit },
    } = JSON.parse(init.body);
    doc.visibilityState = 'hidden';
    const event = { id: '1_123_1', txHash: '0x123', market_id: '0x123', assets: '1', timestamp: 123 };
    return Response.json({ data: { supplies: new Array(limit).fill(event) } });
  });
  const controller = new AbortController();
  const history = fetchAllUserTransactions(
    { userAddress: ['0x1111111111111111111111111111111111111111'], chainId: 1 },
    1000,
    controller.signal,
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
  controller.abort();
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  await assert.rejects(history, { name: 'AbortError' });
  assert.equal(request.mock.callCount(), 1);
});

test('analytics RPC respects custom endpoints, pauses hidden reads, drops obsolete work and does not retry 429s', async (t) => {
  const { getAnalyticsClient } = require('../src/utils/rpc');
  const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const original = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    globalThis.document = original;
  });
  const url = 'https://rpc.invalid/';
  const controller = new AbortController();
  const client = getAnalyticsClient(1, url, controller.signal);
  const request = t.mock.method(globalThis, 'fetch', async (input) => {
    assert.equal(String(input), url);
    return new Response(null, { status: 429 });
  });
  const block = assert.rejects(client.getBlockNumber(), /429/);
  const obsolete = new AbortController();
  const second = getAnalyticsClient(8453, url, obsolete.signal);
  const cancelled = assert.rejects(second.getBlockNumber(), { name: 'AbortError' });
  await new Promise((resolve) => setTimeout(resolve, 35));
  obsolete.abort();
  assert.equal(request.mock.callCount(), 0);
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  await Promise.all([block, cancelled]);
  assert.equal(request.mock.callCount(), 1);
});

test('position history waits for markets and the resolved block timestamp, with range fallback on lookup failure', (t) => {
  const { CustomRpcProvider } = require('../src/components/providers/CustomRpcProvider');
  const useSummary = require('../src/hooks/useUserPositionsSummaryData').default;
  const client = new QueryClient();
  t.after(() => client.clear());
  const user = '0x1111111111111111111111111111111111111111';
  const uniqueKey = `0x${'a'.repeat(64)}`;
  const find = (key) =>
    client
      .getQueryCache()
      .findAll({ queryKey: [key] })
      .at(-1);
  function Probe() {
    useSummary(user, 'day', [1]);
    return null;
  }
  function render() {
    client.removeQueries({ queryKey: ['user-transactions'] });
    renderToString(
      React.createElement(QueryClientProvider, { client }, React.createElement(CustomRpcProvider, null, React.createElement(Probe))),
    );
    return find('user-transactions').options.enabled;
  }
  assert.equal(render(), false);
  find('positions').setData({ finalMarketKeys: [{ chainId: 1, marketUniqueKey: uniqueKey }] });
  render();
  find('enhanced-positions').setData([{ market: { uniqueKey, morphoBlue: { chain: { id: 1 } } }, state: { supplyAssets: '1' } }]);
  assert.equal(render(), false);
  client.setQueryData(['current-blocks', [1]], { 1: 1234 });
  assert.equal(render(), false);
  const boundary = client
    .getQueryCache()
    .findAll({ queryKey: ['blocks-at-timestamps'] })
    .find((q) => q.options.enabled);
  boundary.setData({ 1: { timestamp: 123, block: 1230 } });
  assert.equal(render(), true);
  assert.equal(find('user-transactions').queryKey[5], 123);
  client.setQueryData(['current-blocks', [1]], {});
  assert.equal(render(), true);
  assert.ok(find('user-transactions').queryKey[5] > 123);
});

test('an unavailable position fallback preserves the fetch error so it cannot trigger wrapper retries', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(() => client.clear());
  t.mock.method(console, 'warn', () => {});
  const failure = new TypeError('Failed to fetch');
  t.mock.method(globalThis, 'fetch', async () => {
    throw failure;
  });
  const user = '0x1111111111111111111111111111111111111111';
  function PositionsProbe() {
    useUserPositions(user, true);
    return null;
  }
  const render = () => renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(PositionsProbe)));
  render();
  client
    .getQueryCache()
    .findAll({ queryKey: ['positions', 'initialData', user] })[0]
    .setData({
      finalMarketKeys: [{ chainId: 1, marketUniqueKey: `0x${'1'.repeat(64)}` }],
    });
  render();
  const enhanced = client
    .getQueryCache()
    .findAll({ queryKey: ['enhanced-positions', user] })
    .find((q) => q.options.enabled);
  await assert.rejects(enhanced.fetch(), (error) => error === failure);
});

const { fetchMorphoMarketRateEnrichments } = require('../src/data-sources/morpho-api/market-rate-fields');
const { fetchMarketRateEnrichmentWithStatus, getMarketRateEnrichmentKey } = require('../src/utils/market-rate-enrichment');

test('rolling rates target only distinct requested markets in batches of at most 100', async (t) => {
  const ids = Array.from({ length: 101 }, (_, i) => `0x${i.toString(16).padStart(64, '0')}`);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { variables } = JSON.parse(init.body);
    requests.push(variables);
    const items = variables.where.selector_in.map(({ marketId }) => ({
      uniqueKey: marketId,
      state: { dailySupplyApy: 0.04, weeklyBorrowApy: 0.05, monthlySupplyApy: 0 },
    }));
    return Response.json({ data: { markets: { items, pageInfo: { countTotal: items.length } } } });
  });
  const result = await fetchMorphoMarketRateEnrichments(1, [...ids, ids[10].toUpperCase()]);
  assert.deepEqual(
    requests.map((r) => r.first),
    [100, 1],
  );
  assert.deepEqual(
    requests.flatMap((r) => r.where.selector_in),
    ids.map((marketId) => ({ chainId: 1, marketId })),
  );
  assert.equal(result.size, ids.length);
  assert.equal(result.get(`1:${ids[0]}`).monthlySupplyApy, 0);
  assert.equal((await fetchMorphoMarketRateEnrichments(1, [])).size, 0);
  assert.equal((await fetchMorphoMarketRateEnrichments(42793, ids)).size, 0);
  assert.equal(requests.length, 2);
});

test('targeted position shells use the same selector cap and exclude unsupported chains', async (t) => {
  const { fetchMorphoMarketsByIds } = require('../src/data-sources/morpho-api/market');
  const keys = Array.from({ length: 101 }, (_, i) => ({ chainId: 1, marketUniqueKey: `0x${i.toString(16).padStart(64, '0')}` }));
  const batches = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    batches.push(JSON.parse(init.body).variables.where.selector_in);
    return Response.json({ data: { markets: { items: [] } } });
  });
  await fetchMorphoMarketsByIds([...keys, keys[0], { ...keys[1], chainId: 42793 }]);
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [100, 1],
  );
  assert.deepEqual(
    batches.flat(),
    keys.map(({ chainId, marketUniqueKey }) => ({ chainId, marketId: marketUniqueKey })),
  );
});

test('a failed or malformed Morpho page stops the scan before later offsets are sent', async (t) => {
  const { fetchMorphoMarkets } = require('../src/data-sources/morpho-api/market');
  const { fetchMorphoUserPositionMarketsForNetworks } = require('../src/data-sources/morpho-api/positions');
  const skips = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const {
      query,
      variables: { first, skip },
    } = JSON.parse(init.body);
    skips.push(skip);
    const positions = query.includes('getUserPositionMarkets');
    if (positions && skip) return new Response(null, { status: 503 });
    const items = skip ? null : new Array(first).fill(null);
    return Response.json({ data: { [positions ? 'marketPositions' : 'markets']: { items, pageInfo: { countTotal: 1851 } } } });
  });
  await assert.rejects(fetchMorphoMarkets(1), /Incomplete/);
  await assert.rejects(fetchMorphoUserPositionMarketsForNetworks('0x123', [1, 8453]), /503/);
  assert.deepEqual(skips, [0, 500, 0, 500]);
});

test('an unavailable rate batch stays quiet across toggles and can recover after cooldown', async (t) => {
  const { QueryObserver } = require('@tanstack/react-query');
  const { FAILURE_COOLDOWN_MS } = require('../src/utils/paginatedQueryOptions');
  const { useMarketRateEnrichmentQuery } = require('../src/hooks/queries/useMarketRateEnrichmentQuery');
  const { CustomRpcProvider } = require('../src/components/providers/CustomRpcProvider');
  const client = new QueryClient();
  t.after(() => client.clear());
  t.mock.method(console, 'warn', () => {});
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  function Probe() {
    useMarketRateEnrichmentQuery([{ uniqueKey: `0x${'b'.repeat(64)}`, morphoBlue: { chain: { id: 1 } } }]);
    return null;
  }
  renderToString(
    React.createElement(QueryClientProvider, { client }, React.createElement(CustomRpcProvider, null, React.createElement(Probe))),
  );
  const query = client.getQueryCache().find({ queryKey: ['market-rate-enrichment'], exact: false });
  const options = query.options;
  await assert.rejects(query.fetch(), /unavailable/);
  const observer = new QueryObserver(client, options);
  const unsubscribe = observer.subscribe(() => {});
  observer.setOptions({ ...options, enabled: false });
  observer.setOptions(options);
  query.onFocus();
  query.onOnline();
  assert.equal(query.state.fetchStatus, 'idle');
  assert.equal(fetch.mock.callCount(), 1);
  unsubscribe();
  clock.mock.mockImplementation(() => now + FAILURE_COOLDOWN_MS);
  fetch.mock.mockImplementation(async () => Response.json({ data: { markets: { items: [], pageInfo: { countTotal: 0 } } } }));
  const stop = observer.subscribe(() => {});
  assert.equal(query.state.fetchStatus, 'fetching');
  await query.promise;
  stop();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(query.state.status, 'success');
});

test('a failed chain does not hide healthy rolling rates or poison the next refresh', async (t) => {
  const id = `0x${'a'.repeat(64)}`;
  const market = (chainId) => ({ uniqueKey: id, morphoBlue: { chain: { id: chainId } } });
  let fail = true;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { where } = JSON.parse(init.body).variables;
    const { chainId } = where.selector_in[0];
    if (fail && chainId === 1) return Response.json({ errors: [{ status: 'INTERNAL_SERVER_ERROR' }] });
    const items = [null, { uniqueKey: id, state: { dailySupplyApy: chainId === 1 ? 0.05 : 0.03 } }];
    return Response.json({ data: { markets: { items, pageInfo: { countTotal: items.length } } } });
  });
  const result = await fetchMarketRateEnrichmentWithStatus([market(1), market(8453), market(42793)]);
  assert.deepEqual([...result.morphoRateFailedChainIds], [1]);
  assert.equal(result.enrichments.get(getMarketRateEnrichmentKey(id, 8453)).dailySupplyApy, 0.03);
  fail = false;
  const retry = await fetchMarketRateEnrichmentWithStatus([market(1)]);
  assert.equal(retry.enrichments.get(getMarketRateEnrichmentKey(id, 1)).dailySupplyApy, 0.05);
});

test('rate lookups distinguish confirmed absence from incomplete pages', async (t) => {
  const id = `0x${'d'.repeat(64)}`;
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: null, errors: [{ status: 'NOT_FOUND' }] }));
  assert.equal((await fetchMorphoMarketRateEnrichments(1, [id])).size, 0);
  fetch.mock.mockImplementation(async () => Response.json({ data: { markets: { items: [], pageInfo: { countTotal: 1 } } } }));
  await assert.rejects(fetchMorphoMarketRateEnrichments(1, [id]), /incomplete/i);
  assert.equal(fetch.mock.callCount(), 2);
});

test('a queued Morpho read gets its full timeout after admission', async (t) => {
  const { morphoGraphqlFetcher } = require('../src/data-sources/morpho-api/fetchers');
  const calls = t.mock.method(globalThis, 'fetch', async (_, init) => {
    init.signal.throwIfAborted();
    return Response.json({ data: { value: 1 } });
  });
  await Promise.all([1, 2, 3].map((i) => morphoGraphqlFetcher('query Rate { value }', { i }, { timeoutMs: 50 })));
  assert.equal(calls.mock.callCount(), 3);
});

test('a hidden or restored page holds reads until visible and spaces them on resume', async (t) => {
  const { createReadQueue } = require('../src/utils/read-queue');
  const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const original = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    globalThis.document = original;
  });
  const starts = [];
  const queue = createReadQueue(2, 25);
  const jobs = [1, 2, 3].map(() => queue(async () => starts.push(performance.now())));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(starts.length, 0);
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  await Promise.all(jobs);
  assert.equal(starts.length, 3);
  assert.ok(starts[2] - starts[0] >= 48);
});

test('listed market refresh follows cursors and keeps unavailable chains distinct from empty ones', async (t) => {
  const { fetchListedMarkets } = require('../src/data-sources/morpho-api/market-whitelist-status');
  const id = `0x${'b'.repeat(64)}`;
  const cursors = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (input) => {
    const params = new URL(input).searchParams;
    assert.equal(params.get('listed'), 'true');
    cursors.push(params.get('cursor'));
    return Response.json(
      params.has('cursor')
        ? { data: [{ chain_id: 1, market_id: id }], cursor: null }
        : {
            data: [
              { chain_id: 8453, market_id: null },
              { chain_id: 42793, market_id: id },
            ],
            cursor: 'opaque/+',
          },
    );
  });
  const result = await fetchListedMarkets();
  assert.deepEqual(cursors, [null, 'opaque/+']);
  assert.deepEqual(result.find((r) => r.network === 1).statuses, [{ chainId: 1, uniqueKey: id, listed: true }]);
  assert.deepEqual(result.find((r) => r.network === 10).statuses, []);
  assert.ok(!result.some((r) => r.network === 8453 || r.network === 42793));
  fetch.mock.mockImplementation(async () => Response.json({ data: [], cursor: 'repeat' }));
  await assert.rejects(fetchListedMarkets(), /did not advance/);
});

test('the global provider and listing-only consumers do not start AllVaults, but can read saved allocations', (t) => {
  const { VaultRegistryProvider } = require('../src/contexts/VaultRegistryContext');
  const { useMorphoWhitelistStatusQuery } = require('../src/hooks/queries/useMorphoWhitelistStatusQuery');
  const { getMarketIdentityKey } = require('../src/utils/market-identity');
  const id = `0x${'e'.repeat(64)}`;
  const address = `0x${'aa'.repeat(20)}`;
  let lookup;
  function ListingProbe() {
    lookup = useMorphoWhitelistStatusQuery().supplyingVaultsLookup;
    return null;
  }
  for (const component of [VaultRegistryProvider, ListingProbe]) {
    const client = new QueryClient();
    t.after(() => client.clear());
    client.setQueryData(['persisted-api-response', 'morpho-v1-allocations:v1'], {
      data: [{ chainId: 1, address, marketIds: [id] }],
      updatedAt: 1,
    });
    renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(component)));
    const query = client.getQueryCache().find({ queryKey: ['morpho-vaults'] });
    const { enabled } = query.options;
    assert.equal(typeof enabled === 'function' ? enabled(query) : enabled, false);
    assert.deepEqual(query.state.data[0].marketIds, [id]);
  }
  assert.deepEqual(lookup.get(getMarketIdentityKey(1, id)), [{ address }]);
});

test('vault directory consumers share one load and never poll or replay on focus or reconnect', async (t) => {
  const { QueryObserver } = require('@tanstack/react-query');
  const { useAllMorphoVaultsQuery } = require('../src/hooks/queries/useAllMorphoVaultsQuery');
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(['persisted-api-response', 'morpho-v1-allocations:v1'], null);
  function Probe() {
    useAllMorphoVaultsQuery();
    return null;
  }
  renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
  const query = client.getQueryCache().find({ queryKey: ['morpho-vaults'] });
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.match(JSON.parse(init.body).query, /query AllVaults/);
    return Response.json({ data: { vaults: { items: [], pageInfo: { countTotal: 0 } } } });
  });
  const observer = new QueryObserver(client, query.options);
  const other = new QueryObserver(client, query.options);
  const unsubscribe = observer.subscribe(() => {});
  const stop = other.subscribe(() => {});
  try {
    await query.promise;
    assert.equal(request.mock.callCount(), 1);
    assert.ok(!query.options.refetchInterval);
    query.invalidate();
    for (let i = 0; i < 3; i++) {
      query.onFocus();
      query.onOnline();
    }
    assert.equal(query.state.fetchStatus, 'idle');
    assert.equal(request.mock.callCount(), 1);
    await Promise.all([observer.refetch({ cancelRefetch: false }), other.refetch({ cancelRefetch: false })]);
    assert.equal(request.mock.callCount(), 2);
  } finally {
    unsubscribe();
    stop();
  }
});

test('the existing vault catalog supplies zero-balance relationships with one read', async (t) => {
  const { fetchAllMorphoVaults } = require('../src/data-sources/morpho-api/vaults');
  const id = `0x${'c'.repeat(64)}`;
  const address = `0x${'cc'.repeat(20)}`;
  const get = t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.match(JSON.parse(init.body).query, /allocation/);
    const vault = {
      chain: { id: 1 },
      address,
      name: 'Vault',
      asset: { address, symbol: 'A' },
      state: { totalAssets: '0', allocation: [null, { market: { marketId: id } }] },
    };
    const unknown = { ...vault, chain: { id: 8453 }, state: { totalAssets: '0', allocation: null } };
    const empty = { ...vault, chain: { id: 10 }, state: { totalAssets: '0', allocation: [] } };
    return Response.json({ data: { vaults: { items: [null, vault, unknown, empty], pageInfo: { countTotal: 4 } } } });
  });
  assert.deepEqual(
    (await fetchAllMorphoVaults()).map((vault) => vault.marketIds),
    [[id], null, []],
  );
  assert.equal(get.mock.callCount(), 1);
});

test('price refresh packs per-chain filters into one call and discards obsolete queued work', async (t) => {
  const { fetchTokenPrices, getTokenPriceKey } = require('../src/data-sources/morpho-api/prices');
  const address = `0x${'cd'.repeat(20)}`;
  const tokens = [1, 8453, 42793, 1].map((chainId) => ({ chainId, address }));
  const get = t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { variables } = JSON.parse(init.body);
    assert.deepEqual(variables, { p0: { address_in: [address], chainId_in: [1] }, p1: { address_in: [address], chainId_in: [8453] } });
    return Response.json({ data: { p0: { items: [null, { address, chain: { id: 1 }, price: { usd: 0.9 } }] }, p1: { items: [] } } });
  });
  const c = new AbortController();
  const read = fetchTokenPrices(tokens);
  const obsolete = fetchTokenPrices(tokens, c.signal);
  c.abort();
  const failed = assert.rejects(obsolete, { name: 'AbortError' });
  assert.deepEqual(await read, new Map([[getTokenPriceKey(address, 1), 0.9]]));
  await failed;
  assert.equal(get.mock.callCount(), 1);
});

test('a not-found price alias retains other chains, but missing data is unavailable', async (t) => {
  const { fetchTokenPrices, getTokenPriceKey } = require('../src/data-sources/morpho-api/prices');
  const address = `0x${'ab'.repeat(20)}`;
  const tokens = [1, 8453].map((chainId) => ({ chainId, address }));
  const data = { p0: null, p1: { items: [{ address, chain: { id: 8453 }, price: { usd: 2 } }] } };
  const get = t.mock.method(globalThis, 'fetch', async () => Response.json({ data, errors: [{ status: 'NOT_FOUND', path: ['p0'] }] }));
  assert.deepEqual(await fetchTokenPrices(tokens), new Map([[getTokenPriceKey(address, 8453), 2]]));
  get.mock.mockImplementation(async () => Response.json({ data }));
  await assert.rejects(fetchTokenPrices(tokens), /unavailable/);
});

function positionDiscovery(t, chainIds, showEmpty = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 2, retryDelay: 0 } } });
  t.after(() => client.clear());
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  function Probe() {
    useUserPositions('0x1111111111111111111111111111111111111111', showEmpty, chainIds);
    return null;
  }
  renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
  return client.getQueryCache().find({ queryKey: ['positions', 'initialData'], exact: false });
}

test('an outage during position discovery does not replay both providers across every chain', async (t) => {
  const query = positionDiscovery(t);
  const calls = [];
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => {
    calls.push(JSON.parse(init.body).query.match(/query (\w+)/)[1]);
    return new Response(null, { status: 503 });
  });
  await assert.rejects(query.fetch(), /503/);
  assert.deepEqual(calls, ['EnvioUserPositionsPage', 'getUserPositionMarkets']);
  assert.equal(query.state.data, undefined);

  const { useUserMarketsCacheStore } = require('../src/stores/useUserMarketsCache');
  const row = { chainId: 1, marketId: `0x${'d'.repeat(64)}`, firstSupplyTimestamp: '1', lastSupplyActivityTimestamp: '2' };
  request.mock.mockImplementation(async () => Response.json({ data: { Position: [row] } }));
  const previous = await query.fetch();
  assert.ok(previous.finalMarketKeys[0].supplyHistory);
  useUserMarketsCacheStore.getState().addUserMarkets(query.queryKey[2], [{ chainId: 1, marketUniqueKey: row.marketId }]);
  t.after(() => useUserMarketsCacheStore.getState().setAll({ cache: {} }));
  request.mock.mockImplementation(async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(query.fetch(), /Failed to fetch/);
  assert.equal(query.state.data, previous);
  assert.equal(request.mock.callCount(), 5);
});

test('a blocked Morpho preflight still allows independent Monarch history to recover exited positions', async (t) => {
  const query = positionDiscovery(t, [1, 8453]);
  const id = `0x${'e'.repeat(64)}`;
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { query: operation, variables } = JSON.parse(init.body);
    if (operation.includes('EnvioUserPositionsPage')) return Response.json({ errors: [{ message: 'Position unavailable' }] });
    if (operation.includes('EnvioUserTransactionsPage')) {
      const event = { id: `${variables.chainId}_123_1`, txHash: id, market_id: id, assets: '5', timestamp: 123 };
      return Response.json({ data: { withdraws: [event] } });
    }
    throw new TypeError('Failed to fetch');
  });
  const { finalMarketKeys, sourceError } = await query.fetch();
  assert.deepEqual(
    finalMarketKeys.map((market) => [market.chainId, market.marketUniqueKey, market.hasSupplyHistory]),
    [
      [1, id, true],
      [8453, id, true],
    ],
  );
  assert.ok(sourceError instanceof TypeError);
  assert.ok(query.options.staleTime(query) > 0);
  assert.equal(request.mock.callCount(), 4);
});

test('an empty active market list cannot hide unavailable position history', async (t) => {
  const query = positionDiscovery(t, [1]);
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    if (JSON.parse(init.body).query.includes('getUserPositionMarkets')) {
      return Response.json({ data: { marketPositions: { items: [], pageInfo: { countTotal: 0 } } } });
    }
    return new Response(null, { status: 503 });
  });
  await assert.rejects(query.fetch(), /503/);
});

test('a chain-specific position error preserves results on healthy chains', async (t) => {
  const query = positionDiscovery(t, [1, 8453, 10], false);
  const market = { uniqueKey: `0x${'f'.repeat(64)}`, morphoBlue: { chain: { id: 1 } } };
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { variables } = JSON.parse(init.body);
    if (variables.chainId === 1) return Response.json({ data: { userByAddress: { marketPositions: [{ market }] } } });
    if (variables.chainId === 8453) return Response.json({ data: null, errors: [{ status: 'NOT_FOUND' }] });
    return Response.json({ errors: [{ message: 'Position unavailable' }] });
  });
  const { finalMarketKeys, sourceError } = await query.fetch();
  assert.deepEqual(
    finalMarketKeys.map((row) => row.chainId),
    [1],
  );
  assert.equal(sourceError.network, 10);
});

test('oversized fallback history filters locally across pages without leaking excluded markets', async (t) => {
  const { fetchUserTransactions, fetchAllUserTransactions } = require('../src/hooks/queries/fetchUserTransactions');
  const id = `0x${'ab'.repeat(32)}`;
  const userAddress = '0x1111111111111111111111111111111111111111';
  t.mock.method(console, 'warn', () => {});
  const excluded = `0x${'ff'.repeat(32)}`;
  const keys = [id, ...Array.from({ length: 100 }, (_, i) => `0x${i.toString(16).padStart(64, '0')}`)];
  const filters = { chainId: 1, userAddress: [userAddress], marketUniqueKeys: keys, timestampGte: 100, timestampLte: 200 };
  const pages = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://indexer.invalid') return Response.json({}, { status: 503 });
    const { where, first, skip } = JSON.parse(init.body).variables;
    pages.push({ where, skip });
    const rows = [excluded, id.toUpperCase(), id].map((uniqueKey, i) => ({
      market: { uniqueKey },
      hash: '0x1234',
      logIndex: i,
      type: 'Supply',
      timestamp: 150 - i,
      data: { assets: '10', shares: '1' },
    }));
    const items = rows.slice(skip, skip + first);
    return Response.json({ data: { transactions: { items, pageInfo: { countTotal: rows.length, count: items.length } } } });
  });
  const history = await fetchAllUserTransactions(filters, 2);
  assert.deepEqual(
    pages.map((p) => p.skip),
    [0, 2],
  );
  for (const page of pages) {
    assert.deepEqual(page.where, { userAddress_in: [userAddress], chainId_in: [1], timestamp_gte: 100, timestamp_lte: 200 });
  }
  assert.deepEqual(
    history.items.map((tx) => tx.logIndex),
    [1, 2],
  );
  const page = await fetchUserTransactions({ ...filters, chainId: 1, first: 1, skip: 1 });
  assert.deepEqual(
    page.items.map((tx) => tx.logIndex),
    [2],
  );
  assert.deepEqual(page.pageInfo, { count: 1, countTotal: 2 });
  await fetchAllUserTransactions({ ...filters, marketUniqueKeys: keys.slice(0, 100) });
  assert.deepEqual(pages.at(-1).where.marketUniqueKey_in, keys.slice(0, 100));
});

test('restored metadata and a later Merkl page pause while hidden and reject repeated campaign pages', async (t) => {
  const { fetchActiveCampaigns } = require('../src/utils/merklApi');
  const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const original = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    globalThis.document = original;
  });
  const pages = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    pages.push(new URL(url, 'https://example.invalid').searchParams.get('page'));
    if (pages.length === 1) doc.visibilityState = 'hidden';
    assert.ok(pages.length <= 2);
    return Response.json([{ id: 'same' }]);
  });
  const resume = () => {
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  const result = assert.rejects(fetchActiveCampaigns({ items: 1 }), /did not advance/);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(pages, []);
  resume();
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.deepEqual(pages, ['0']);
  resume();
  await result;
  assert.deepEqual(pages, ['0', '1']);
});

test('closed token tooltips do not subscribe to asset risk data', (t) => {
  const { TokenIcon } = require('../src/components/shared/token-icon');
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const client = new QueryClient();
  t.after(() => client.clear());
  const icon = React.createElement(TokenIcon, {
    address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    chainId: 1,
    width: 20,
    height: 20,
    showExplorerLink: true,
  });
  const markup = renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(TooltipProvider, null, icon)));
  assert.match(markup, /USDC/);
  assert.equal(client.getQueryCache().findAll({ queryKey: ['asset-risk'] }).length, 0);
});

test('failed listed token reads do not replay on new icons or reconnect and allow manual recovery', async (t) => {
  const { QueryObserver } = require('@tanstack/react-query');
  const { useListedTokensQuery } = require('../src/hooks/queries/useListedTokensQuery');
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(['persisted-api-response', 'morpho-listed-tokens:v1:https://data.invalid'], null);
  function Probe() {
    useListedTokensQuery(false);
    return null;
  }
  renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
  const query = client.getQueryCache().find({ queryKey: ['morpho-listed-tokens', true], exact: false });
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(query.fetch(), /503/);
  const observer = new QueryObserver(client, query.options);
  const stop = observer.subscribe(() => {});
  try {
    query.onOnline();
    assert.equal(query.state.fetchStatus, 'idle');
    assert.equal(request.mock.callCount(), 1);
    request.mock.mockImplementation(async () => Response.json({ updatedAt: 123, tokens: [] }));
    const result = await observer.refetch();
    assert.equal(result.isSuccess, true);
    assert.equal(request.mock.callCount(), 2);
  } finally {
    stop();
  }
});

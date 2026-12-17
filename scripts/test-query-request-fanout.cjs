// biome-ignore-all lint/style/noDoneCallback: node:test passes TestContext, not a completion callback.
'use strict';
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
    return Response.json({ data: { vaults: { items: [null, vault], pageInfo: { countTotal: 2 } } } });
  });
  assert.deepEqual((await fetchAllMorphoVaults())[0].marketIds, [id]);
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

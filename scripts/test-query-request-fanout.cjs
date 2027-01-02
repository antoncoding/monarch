// biome-ignore-all lint/style/noDoneCallback: node:test passes TestContext, not a completion callback.
'use strict';
process.env.NEXT_PUBLIC_MONARCH_API_NEW = 'https://indexer.invalid';
process.env.NEXT_PUBLIC_ETHEREUM_RPC = 'https://ethereum.invalid';
process.env.NEXT_PUBLIC_BASE_RPC = 'https://base.invalid';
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
const { QueryClient, QueryClientProvider, QueryObserver, useQueryClient } = require('@tanstack/react-query');
const { QueryProvider } = require('../src/components/providers/QueryProvider');
const useUserPositions = require('../src/hooks/useUserPositions').default;
const { fetchMorphoUserPositionMarketsForNetworks, fetchMorphoUserPositionState } = require('../src/data-sources/morpho-api/positions');
const { fetchAllUserTransactions, fetchUserTransactions } = require('../src/hooks/queries/fetchUserTransactions');
const { fetchMorphoVaultV2History } = require('../src/data-sources/morpho-api/vault-history');
const { fetchPriceCatalog, fetchMissingPrices, getTokenPriceKey } = require('../src/data-sources/morpho-api/prices');
const { fetchCurators } = require('../src/data-sources/morpho-api/vaults');
const { createReadQueue } = require('../src/utils/read-queue');
const userAddress = `0x${'ab'.repeat(20)}`;
const id = `0x${'cd'.repeat(32)}`;
const row = { chain_id: 1, market_id: id, collateral_assets: '0', supply_shares: '0', borrow_shares: '0' };

const { CustomRpcProvider } = require('../src/components/providers/CustomRpcProvider');
const useSummary = require('../src/hooks/useUserPositionsSummaryData').default;

// The bare Node JSX transform uses the classic runtime.
globalThis.React = React;

test('a failed listing fetch reaches the production retry policy without replaying the directory', async (t) => {
  const { fetchListedMarkets } = require('../src/data-sources/morpho-api/market-whitelist-status');
  let client;
  function Probe() {
    client = useQueryClient();
    return null;
  }
  renderToString(React.createElement(QueryProvider, null, React.createElement(Probe)));
  t.after(() => client.clear());
  const request = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(client.fetchQuery({ queryKey: ['morpho-market-metadata'], queryFn: fetchListedMarkets, retryDelay: 0 }), TypeError);
  assert.equal(request.mock.callCount(), 1);
});

function marketRegistryQuery(t) {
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
  return { client, query: client.getQueryCache().find({ queryKey: ['markets'], exact: false }) };
}

test('a late registry failure keeps cached markets without replaying pages or scanning Morpho', async (t) => {
  const { client, query } = marketRegistryQuery(t);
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
  // SSR leaves dependencies pending. Exercise a mounted, enabled, stale query.
  query.invalidate();
  const unsubscribe = new QueryObserver(client, { ...query.options, enabled: true }).subscribe(() => {});
  t.after(unsubscribe);
  query.onFocus();
  query.onOnline();
  assert.equal(query.state.fetchStatus, 'idle');
  assert.deepEqual(offsets, [0, 1000]);
});

test('a cold registry outage tries supported chains once and surfaces the error', async (t) => {
  const { query } = marketRegistryQuery(t);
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
    const event = { id: '1_123_1', chainId: 1, txHash: '0x123', market_id: '0x123', assets: '1', timestamp: 123 };
    return Response.json({
      data: {
        supplies: new Array(limit).fill(event),
        withdraws: [],
        borrows: [],
        repays: [],
        supplyCollateral: [],
        withdrawCollateral: [],
        liquidations: [],
      },
    });
  });
  const controller = new AbortController();
  const history = fetchAllUserTransactions({ userAddress: ['0x1111111111111111111111111111111111111111'] }, [1], 1000, controller.signal);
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

test('Base supplier charts span the requested dates across Denim with one block read per sample', async () => {
  const { fetchBlocksWithTimestamps } = require('../src/utils/blockEstimation');
  const { calculateTimePoints } = require('../src/stores/useMarketDetailChartState');
  const head = 73_178_810; // 2026-12-21 04:08:57.600 UTC
  const now = 1_797_826_137;
  let reads = 0;
  const client = {
    async getBlock({ blockNumber }) {
      reads++;
      const offset = Number(blockNumber) - 53_556_127;
      const timestamp = 1_793_901_601 + (offset < 0 ? offset * 2 : Math.floor(offset / 5));
      return { timestamp: BigInt(timestamp) };
    },
  };

  // RPC block timestamps immediately before, at and after the upgrade.
  // There is no block at 18:00:00 UTC. Use the next block in that case.
  const boundary = [1_793_901_599, 1_793_901_600, 1_793_901_601, 1_793_901_602];
  const samples = await fetchBlocksWithTimestamps(client, 8453, boundary, head, now);
  assert.deepEqual(
    samples.map((sample) => sample.blockNumber),
    [53_556_126, 53_556_127, 53_556_127, 53_556_132],
  );

  for (const timeframe of ['1d', '7d', '30d', '3m', '6m']) {
    reads = 0;
    const targets = calculateTimePoints(timeframe, now);
    const blocks = await fetchBlocksWithTimestamps(client, 8453, targets, head, now);
    assert.equal(reads, targets.length);
    assert.equal(blocks.length, targets.length);
    for (const [index, block] of blocks.entries()) {
      const delay = block.timestamp - targets[index];
      assert.ok(delay >= 0 && delay <= 1, `${timeframe} sample ${index} missed its target`);
    }
    assert.equal(blocks.at(-1).blockNumber, head);
  }
});

const { fetchMorphoMarketRateEnrichments } = require('../src/data-sources/morpho-api/market-rate-fields');
const { fetchMarketRateEnrichmentWithStatus, getMarketRateEnrichmentKey } = require('../src/utils/market-rate-enrichment');

test('rolling rates target only distinct requested markets in batches of at most 100', async (t) => {
  const ids = Array.from({ length: 101 }, (_, i) => `0x${i.toString(16).padStart(64, '0')}`);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { variables, query } = JSON.parse(init.body);
    assert.doesNotMatch(query, /apyAtTarget|rateAtTarget/);
    requests.push(variables);
    const items = variables.where.selector_in.map(({ marketId }) => ({
      uniqueKey: marketId,
      state: { dailySupplyApy: 0.04, weeklyBorrowApy: 0.05, monthlySupplyApy: 0, apyAtTarget: 0, rateAtTarget: '0' },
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
  assert.equal('apyAtTarget' in result.get(`1:${ids[0]}`), false);
  assert.equal('rateAtTarget' in result.get(`1:${ids[0]}`), false);
  assert.equal((await fetchMorphoMarketRateEnrichments(1, [])).size, 0);
  assert.equal((await fetchMorphoMarketRateEnrichments(42793, ids)).size, 0);
  assert.equal(requests.length, 2);
});

test('targeted position shells use the same selector cap and exclude unsupported chains', async (t) => {
  const { fetchMorphoMarketsByIds } = require('../src/data-sources/morpho-api/market');
  const keys = Array.from({ length: 100 }, (_, i) => ({ chainId: 1, marketUniqueKey: `0x${i.toString(16).padStart(64, '0')}` }));
  const batches = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    batches.push(JSON.parse(init.body).variables.where.selector_in);
    return Response.json({ data: { markets: { items: [] } } });
  });
  keys.push({ ...keys[0], chainId: 8453 });
  await fetchMorphoMarketsByIds([
    ...keys,
    { chainId: 1, marketUniqueKey: keys[10].marketUniqueKey.toUpperCase() },
    { ...keys[1], chainId: 42793 },
  ]);
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [100, 1],
  );
  assert.deepEqual(
    batches.flat(),
    keys.map(({ chainId, marketUniqueKey }) => ({ chainId, marketId: marketUniqueKey })),
  );
});

test('a failed or malformed Morpho page stops the scan before later offsets or cursors are sent', async (t) => {
  const { fetchMorphoMarkets } = require('../src/data-sources/morpho-api/market');
  const skips = [];
  const cursors = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!init.body) {
      const cursor = new URL(url).searchParams.get('cursor');
      cursors.push(cursor);
      if (cursor) return new Response(null, { status: 503 });
      return Response.json({ data: [row], cursor: 'next' });
    }
    const {
      variables: { first, skip },
    } = JSON.parse(init.body);
    skips.push(skip);
    const items = skip ? null : new Array(first).fill(null);
    return Response.json({ data: { markets: { items, pageInfo: { countTotal: 1851 } } } });
  });
  await assert.rejects(fetchMorphoMarkets(1), /Incomplete/);
  await assert.rejects(fetchMorphoUserPositionMarketsForNetworks(userAddress, [1, 8453]), /503/);
  assert.deepEqual(skips, [0, 500]);
  assert.deepEqual(cursors, [null, 'next']);
});

test('an unavailable rate batch stays quiet across toggles and can recover after cooldown', async (t) => {
  const { FAILURE_COOLDOWN_MS } = require('../src/utils/paginatedQueryOptions');
  const { useMarketRateEnrichmentQuery } = require('../src/hooks/queries/useMarketRateEnrichmentQuery');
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
  // One snapshot, one targeted REST request and one legacy batch. No
  // additional requests on remount, reconnect, or focus during cooldown.
  assert.equal(fetch.mock.callCount(), 3);
  assert.match(fetch.mock.calls[0].arguments[0], /markets\/apy-averages$/);
  assert.match(fetch.mock.calls[1].arguments[0], /markets\/1:0x.*\/apy-averages$/);
  assert.match(fetch.mock.calls[2].arguments[0], /graphql$/);
  unsubscribe();
  clock.mock.mockImplementation(() => now + FAILURE_COOLDOWN_MS);
  fetch.mock.mockImplementation(async () => Response.json({ data: { markets: { items: [], pageInfo: { countTotal: 0 } } } }));
  const stop = observer.subscribe(() => {});
  assert.equal(query.state.fetchStatus, 'fetching');
  await query.promise;
  stop();
  assert.equal(fetch.mock.callCount(), 6);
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
  const responses = await Promise.all([1, 2, 3].map((i) => morphoGraphqlFetcher('query Rate { value }', { i }, { timeoutMs: 50 })));
  assert.ok(responses.every((r) => r.data.value === 1));
  assert.equal(calls.mock.callCount(), 3);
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
  fetch.mock.mockImplementation(async () => Response.json({ data: [] }));
  await assert.rejects(fetchListedMarkets(), /unavailable/);
});

test('vault directory consumers share one load and skip stale focus and reconnect', async (t) => {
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
  const request = t.mock.method(globalThis, 'fetch', async () => {
    return Response.json({ data: { vaults: { items: [], pageInfo: { countTotal: 0 } } } });
  });
  const observer = new QueryObserver(client, query.options);
  const other = new QueryObserver(client, query.options);
  const unsubscribe = observer.subscribe(() => {});
  const stop = other.subscribe(() => {});
  try {
    await query.promise;
    assert.equal(request.mock.callCount(), 1);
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
  const { morphoVaultToTrustedVault } = require('../src/utils/vaults');
  const id = `0x${'c'.repeat(64)}`;
  const address = `0x${'cc'.repeat(20)}`;
  const image = 'https://cdn.morpho.org/vault.svg';
  const get = t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.match(JSON.parse(init.body).query, /curators\s*\{\s*image\s*\}/);
    const vault = {
      chain: { id: 1 },
      address,
      name: 'Vault',
      asset: { address, symbol: 'A' },
      state: { totalAssets: '0', allocation: [null, { market: { marketId: id } }], curators: [{ image }] },
    };
    const unknown = { ...vault, chain: { id: 8453 }, state: { totalAssets: '0', allocation: null } };
    const empty = { ...vault, chain: { id: 10 }, state: { totalAssets: '0', allocation: [], curators: [{ image }, { image: null }] } };
    return Response.json({ data: { vaults: { items: [null, vault, unknown, empty], pageInfo: { countTotal: 4 } } } });
  });
  const vaults = await fetchAllMorphoVaults();
  assert.deepEqual(
    vaults.map((vault) => vault.marketIds),
    [[id], null, []],
  );
  assert.deepEqual(
    vaults.map((vault) => morphoVaultToTrustedVault(vault).metadataImage),
    [image, undefined, undefined],
  );
  assert.equal(get.mock.callCount(), 1);
});

test('price refresh packs per-chain filters into one call and discards obsolete queued work', async (t) => {
  const address = `0x${'cd'.repeat(20)}`;
  const tokens = [1, 8453, 42793, 1].map((chainId) => ({ chainId, address }));
  const get = t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { variables } = JSON.parse(init.body);
    assert.deepEqual(variables, { p0: { address_in: [address], chainId_in: [1] }, p1: { address_in: [address], chainId_in: [8453] } });
    return Response.json({ data: { p0: { items: [null, { address, chain: { id: 1 }, price: { usd: 0.9 } }] }, p1: { items: [] } } });
  });
  const c = new AbortController();
  const read = fetchMissingPrices(tokens);
  const obsolete = fetchMissingPrices(tokens, c.signal);
  c.abort();
  const failed = assert.rejects(obsolete, { name: 'AbortError' });
  assert.deepEqual(await read, new Map([[getTokenPriceKey(address, 1), 0.9]]));
  await failed;
  assert.equal(get.mock.callCount(), 1);
});

test('a not-found price alias retains other chains, but missing data is unavailable', async (t) => {
  const address = `0x${'ab'.repeat(20)}`;
  const tokens = [1, 8453].map((chainId) => ({ chainId, address }));
  const data = { p0: null, p1: { items: [{ address, chain: { id: 8453 }, price: { usd: 2 } }] } };
  const get = t.mock.method(globalThis, 'fetch', async () => Response.json({ data, errors: [{ status: 'NOT_FOUND', path: ['p0'] }] }));
  assert.deepEqual(await fetchMissingPrices(tokens), new Map([[getTokenPriceKey(address, 8453), 2]]));
  get.mock.mockImplementation(async () => Response.json({ data }));
  await assert.rejects(fetchMissingPrices(tokens), /unavailable/);
});

const discoveryUser = '0x1111111111111111111111111111111111111111';

function positionDiscovery(t, chainIds, showEmpty = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 2, retryDelay: 0 } } });
  t.after(() => client.clear());
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  function Probe() {
    useUserPositions(discoveryUser, showEmpty, chainIds);
    return null;
  }
  renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
  return client.getQueryCache().find({ queryKey: ['positions', 'initialData'], exact: false });
}

test('an outage during position discovery does not replay both providers across every chain', async (t) => {
  const query = positionDiscovery(t);
  const calls = [];
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => {
    calls.push(init.body ? JSON.parse(init.body).query.match(/query (\w+)/)[1] : 'Blue REST');
    return new Response(null, { status: 503 });
  });
  await assert.rejects(query.fetch(), /503/);
  assert.deepEqual(calls, ['EnvioUserPositionsPage', 'Blue REST']);
  assert.equal(query.state.data, undefined);

  const { useUserMarketsCacheStore } = require('../src/stores/useUserMarketsCache');
  const row = { chainId: 1, marketId: `0x${'d'.repeat(64)}`, firstSupplyTimestamp: '1', lastSupplyActivityTimestamp: '2' };
  request.mock.mockImplementation(async () => Response.json({ data: { Position: [row] } }));
  const previous = await query.fetch();
  assert.ok(previous.finalMarketKeys[0].supplyHistory);
  useUserMarketsCacheStore.getState().addUserMarkets(discoveryUser, [{ chainId: 1, marketUniqueKey: row.marketId }]);
  t.after(() => useUserMarketsCacheStore.getState().setAll({ cache: {} }));
  request.mock.mockImplementation(async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(query.fetch(), /Failed to fetch/);
  assert.equal(query.state.data, previous);
  assert.equal(request.mock.callCount(), 5);
});

test('unavailable Morpho REST still allows a single indexed history to recover exited positions', async (t) => {
  const query = positionDiscovery(t, [1, 8453]);
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => {
    if (!init.body) throw new TypeError('Failed to fetch');
    const { query: operation, variables } = JSON.parse(init.body);
    if (operation.includes('EnvioUserPositionsPage')) return Response.json({ errors: [{ message: 'Position unavailable' }] });
    assert.match(operation, /EnvioUserTransactionsPage/);
    assert.deepEqual(variables.chainIds, [1, 8453]);
    const withdraws = variables.chainIds.map((chainId) => ({
      chainId,
      id: `${chainId}_123_1`,
      txHash: id,
      market_id: id,
      assets: '5',
      timestamp: 123,
    }));
    return Response.json({
      data: { supplies: [], withdraws, borrows: [], repays: [], supplyCollateral: [], withdrawCollateral: [], liquidations: [] },
    });
  });
  const { finalMarketKeys, sourceError } = await query.fetch();
  assert.deepEqual(finalMarketKeys.map((market) => [market.chainId, market.marketUniqueKey, market.hasSupplyHistory]).sort(), [
    [1, id, true],
    [8453, id, true],
  ]);
  assert.ok(sourceError instanceof TypeError);
  assert.equal(request.mock.callCount(), 3);
});

test('an empty active market list cannot hide unavailable position history', async (t) => {
  const query = positionDiscovery(t, [1]);
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    if (!init.body) return Response.json({ data: [], cursor: null });
    return new Response(null, { status: 503 });
  });
  await assert.rejects(query.fetch(), /503/);
});

test('a chain unavailable to REST preserves healthy position results and signals incomplete coverage', async (t) => {
  const query = positionDiscovery(t, [1, 8453, 42793], false);
  const request = t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (init.body) return new Response(null, { status: 503 });
    assert.equal(new URL(input).searchParams.get('chain_ids'), '1,8453');
    return Response.json({ data: [row], cursor: null });
  });
  const { finalMarketKeys, sourceError } = await query.fetch();
  assert.deepEqual(
    finalMarketKeys.map((market) => market.chainId),
    [1],
  );
  assert.match(sourceError.message, /503/);
  assert.equal(request.mock.callCount(), 2);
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

test('Blue REST portfolio reads keep exited IDs, pair chains, and validate all pages through the shared transport', async (t) => {
  const urls = [];
  const request = t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    urls.push(url);
    assert.equal(url.searchParams.get('active_only'), 'false');
    assert.equal(url.searchParams.get('chain_ids'), '1,8453');
    return Response.json(
      urls.length === 1
        ? { data: [null, row, { ...row, chain_id: 10 }], cursor: 'opaque/+=' }
        : { data: [row, { ...row, chain_id: 8453, borrow_shares: '1' }], cursor: null },
    );
  });
  assert.deepEqual(await fetchMorphoUserPositionMarketsForNetworks(userAddress, [1, 8453, 42793]), [
    { marketUniqueKey: id, chainId: 1 },
    { marketUniqueKey: id, chainId: 8453 },
  ]);
  assert.equal(urls.length, 2);
  assert.equal(urls[1].searchParams.get('cursor'), 'opaque/+=');
  request.mock.mockImplementation(async () => Response.json({ data: [], cursor: null }));
  assert.deepEqual(await fetchMorphoUserPositionMarketsForNetworks(userAddress, [1]), []);
  const sibling = `0x${'12'.repeat(32)}`;
  request.mock.mockImplementation(async () => Response.json({ data: [row, { chain_id: 1, market_id: sibling }], cursor: null }));
  assert.deepEqual(await fetchMorphoUserPositionMarketsForNetworks(userAddress, [1]), [
    { chainId: 1, marketUniqueKey: id },
    { chainId: 1, marketUniqueKey: sibling },
  ]);
  await assert.rejects(fetchMorphoUserPositionState(userAddress, { uniqueKey: sibling, morphoBlue: { chain: { id: 1 } } }), /unavailable/);
  request.mock.mockImplementation(async () => Response.json({ data: [{}], cursor: null }));
  await assert.rejects(fetchMorphoUserPositionMarketsForNetworks(userAddress, [1]), /unavailable/);
  request.mock.mockImplementation(async (input) => {
    assert.equal(new URL(input).searchParams.get('market_ids'), id);
    return Response.json({ data: [{ ...row, supply_shares: '1234', collateral_assets: '45' }], cursor: null });
  });
  assert.deepEqual(await fetchMorphoUserPositionState(userAddress, { uniqueKey: id, morphoBlue: { chain: { id: 1 } } }), {
    supplyShares: '1234',
    borrowShares: '0',
    collateral: '45',
  });
});

test('one indexer history query keeps identical market IDs separate by chain and retains event cursors', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://indexer.invalid');
    requests.push(JSON.parse(init.body));
    const supplies = [1, 8453].map((chainId) => ({
      chainId,
      market_id: id,
      txHash: '0x1234',
      id: `${chainId}_123_3`,
      assets: '8',
      shares: '80',
      timestamp: 12345,
    }));
    return Response.json({
      data: { supplies, withdraws: [], borrows: [], repays: [], supplyCollateral: [], withdrawCollateral: [], liquidations: [] },
    });
  });
  const result = await fetchAllUserTransactions({ userAddress: [userAddress], marketUniqueKeys: [id], timestampGte: 100 }, [1, 8453]);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].variables.chainIds, [1, 8453]);
  assert.deepEqual(result.items.map((tx) => tx.chainId).sort(), [1, 8453]);
  assert.ok(result.items.every((tx) => tx.blockNumber === 123 && tx.logIndex === 3));
});

test('a timed-out batch isolates only the indexer-only chain and never replays after a 429', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const calls = [];
  let status = 504;
  let full = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url !== 'https://indexer.invalid') return new Response(null, { status: 503 });
    const { variables } = JSON.parse(init.body);
    calls.push(variables.chainIds);
    if (variables.chainIds.length > 1) return new Response(null, { status });
    assert.deepEqual(variables.marketIds, [id]);
    assert.equal(variables.timestampGte, 100);
    assert.equal(variables.timestampLte, 200);
    const supply = { id: '42793_5_1', chainId: 42793, market_id: id, txHash: id, timestamp: 150, assets: '1', shares: '1' };
    const supplies = full ? new Array(variables.limit).fill(supply) : [supply];
    return Response.json({
      data: { supplies, withdraws: [], borrows: [], repays: [], supplyCollateral: [], withdrawCollateral: [], liquidations: [] },
    });
  });
  const load = () =>
    fetchAllUserTransactions({ userAddress: [userAddress], marketUniqueKeys: [id], timestampGte: 100, timestampLte: 200 }, [1, 42793]);
  const partial = await load();
  assert.deepEqual(partial.failedChainIds, [1]);
  assert.deepEqual(
    partial.items.map((item) => item.chainId),
    [42793],
  );
  full = true;
  assert.deepEqual((await load()).failedChainIds, [1, 42793]);
  t.mock.method(Date, 'now', () => 1_000);
  status = 429;
  assert.deepEqual((await load()).failedChainIds, [1, 42793]);
  assert.deepEqual(calls, [[1, 42793], [42793], [1, 42793], [42793], [1, 42793]]);
});

test('a daily-history 429 blocks queued indexer reads across reloads and leaves the data API available', async (t) => {
  const path = require.resolve('../src/data-sources/monarch-api/fetchers');
  const { monarchGraphqlFetcher, fetchMonarchData } = require(path);
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    if (calls.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
    return Response.json({ data: {} });
  });
  await Promise.all([assert.rejects(monarchGraphqlFetcher('daily'), /429/), assert.rejects(monarchGraphqlFetcher('history'), /cooldown/)]);
  const original = require.cache[path];
  delete require.cache[path];
  t.after(() => {
    require.cache[path] = original;
  });
  const reloaded = require(path);
  now += 119_000;
  await assert.rejects(reloaded.monarchGraphqlFetcher('history'), /cooldown/);
  await fetchMonarchData('/v1/tokens');
  now += 1_000;
  await reloaded.monarchGraphqlFetcher('history');
  assert.deepEqual(calls, ['https://indexer.invalid', 'https://data.invalid/v1/tokens', 'https://indexer.invalid']);
});

test('failed adapter verification marks only the empty chains unavailable without more reads', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const request = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { query, variables } = JSON.parse(init.body);
    if (query.includes('AdaptersByAddress')) {
      assert.deepEqual(variables.chainIds, [8453]);
      return Response.json({ errors: [{ message: 'Unavailable' }] });
    }
    const supply = { id: '1_5_1', chainId: 1, market_id: id, txHash: id, timestamp: 150, assets: '1', shares: '1' };
    return Response.json({
      data: { supplies: [supply], withdraws: [], borrows: [], repays: [], supplyCollateral: [], withdrawCollateral: [], liquidations: [] },
    });
  });
  const result = await fetchAllUserTransactions({ userAddress: [userAddress] }, [1, 8453]);
  assert.equal(request.mock.callCount(), 2);
  assert.deepEqual(result.failedChainIds, [8453]);
  assert.equal(result.items[0].chainId, 1);
  assert.match(result.error, /Adapter/);
});

test('oversized fallback history filters locally across pages without leaking excluded markets', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const excluded = `0x${'ff'.repeat(32)}`;
  const keys = [id, ...Array.from({ length: 100 }, (_, i) => `0x${i.toString(16).padStart(64, '0')}`)];
  const filters = { userAddress: [userAddress], marketUniqueKeys: keys, timestampGte: 100, timestampLte: 200 };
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
  const history = await fetchAllUserTransactions(filters, [1, 42793], 2);
  assert.deepEqual(
    pages.map((p) => p.skip),
    [0, 2],
  );
  for (const page of pages) {
    assert.deepEqual(page.where, { userAddress_in: [userAddress], chainId_in: [1], timestamp_gte: 100, timestamp_lte: 200 });
  }
  assert.deepEqual(history.failedChainIds, [42793]);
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
  await fetchAllUserTransactions({ ...filters, marketUniqueKeys: keys.slice(0, 100) }, [1]);
  assert.deepEqual(pages.at(-1).where.marketUniqueKey_in, keys.slice(0, 100));
});

test('REST curators are unambiguous and scoped by chain', async (t) => {
  const profile = {
    name: 'One',
    image_url: null,
    addresses: [
      { chain_id: 1, curator_address: userAddress },
      { chain_id: 8453, curator_address: userAddress },
    ],
  };
  t.mock.method(globalThis, 'fetch', async (input) => {
    assert.equal(new URL(input).pathname, '/v0/curators');
    return Response.json({ data: [profile, { ...profile, name: 'Two', addresses: [profile.addresses[1]] }], cursor: null });
  });
  const curators = await fetchCurators();
  assert.equal(curators.get(`1:${userAddress}`).name, 'One');
  assert.equal(curators.get(`8453:${userAddress}`), null);
});

test('a malformed curator profile cannot hide a conflicting claim on the same chain', async (t) => {
  const claim = { chain_id: 1, curator_address: userAddress };
  const valid = { name: 'One', image_url: null, addresses: [claim, { ...claim, chain_id: 8453 }] };
  const broken = { name: 'Two', image_url: 'broken', addresses: [null, claim] };
  let data;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data, cursor: null }));
  for (data of [
    [valid, broken],
    [broken, valid],
  ]) {
    const curators = await fetchCurators();
    assert.equal(curators.get(`1:${userAddress}`), null);
    assert.equal(curators.get(`8453:${userAddress}`).name, 'One');
  }
});

test('REST vault charts use the requested window, raw asset decimals, RAY and the real APY averaging period', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    assert.equal(url.searchParams.get('lookback'), 'one_year');
    return Response.json({
      data: [
        null,
        { timestamp: 2, apy: 0.05, total_assets: '2500000', share_price_ray: String(11n * 10n ** 26n) },
        { timestamp: 1, apy: 0.07 },
      ],
    });
  });
  const result = await fetchMorphoVaultV2History({
    chainId: 1,
    vaultAddress: userAddress,
    timeframe: '6m',
    assetDecimals: 6,
    startTimestamp: 2,
    endTimestamp: 3,
  });
  assert.deepEqual(result.totalAssets, [{ timestamp: 2, value: 2.5 }]);
  assert.deepEqual(result.sharePrice, [{ timestamp: 2, value: 1.1 }]);
  assert.deepEqual(result.nativeApy, [{ timestamp: 2, value: 0.05 }]);
  assert.equal(result.nativeApyLookbackSeconds, 30 * 86400);
});

test('malformed APY history is unavailable unless usable share prices remain', async (t) => {
  const load = () =>
    fetchMorphoVaultV2History({
      chainId: 1,
      vaultAddress: userAddress,
      timeframe: '6m',
      assetDecimals: 6,
      startTimestamp: 2,
      endTimestamp: 4,
    });
  let apy = 'broken';
  let state = [];
  t.mock.method(globalThis, 'fetch', async (url) =>
    url.includes('/apy/')
      ? Response.json({ data: [{ timestamp: 1, apy }] })
      : state.length
        ? Response.json({ data: state })
        : new Response(null, { status: 503 }),
  );
  await assert.rejects(load(), /Invalid vault APY/);
  apy = 0.05;
  assert.deepEqual((await load()).nativeApy, []);
  apy = 'broken';
  state = [2, 3].map((timestamp) => ({ timestamp, total_assets: '1500000', share_price_ray: String(10n ** 27n) }));
  assert.equal((await load()).sharePrice.length, 2);
});

test('a malformed price refresh retains only the affected quote while explicit absence removes it', async (t) => {
  const { usePriceCatalog } = require('../src/hooks/useTokenPrices');
  const { render, query } = observe(t, () => usePriceCatalog(true));
  const timestamp = Math.floor(Date.now() / 1000);
  let price = { usd: 3, timestamp };
  let usd = 2;
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      data: [
        { chain_id: 1, address: userAddress, price: { usd, timestamp } },
        { chain_id: 8453, address: userAddress, price },
      ],
    }),
  );
  render();
  const catalog = query('tokenPrices');
  await catalog.fetch();
  price = { usd: 'broken', timestamp };
  usd = 4;
  await catalog.fetch();
  assert.ok(render().data.error);
  assert.equal(render().data.prices.get(getTokenPriceKey(userAddress, 1)), 4);
  assert.equal(render().data.prices.get(getTokenPriceKey(userAddress, 8453)), 3);
  price = null;
  await catalog.fetch();
  assert.equal(render().data.error, null);
  assert.equal(render().data.prices.size, 1);
  assert.equal(request.mock.callCount(), 3);
});

test('bulk prices exclude stale quotes, isolate chains and backfill mixed chains in one call', async (t) => {
  const now = Math.floor(Date.now() / 1000);
  const get = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('/markets/blue/tokens'))
      return Response.json({
        data: [
          { chain_id: 1, address: userAddress, price: { usd: 2, timestamp: now } },
          { chain_id: 8453, address: userAddress, price: { usd: 1, timestamp: now - 86401 } },
          null,
        ],
      });
    const { variables } = JSON.parse(init.body);
    assert.deepEqual(variables, {
      p0: { chainId_in: [8453], address_in: [userAddress] },
      p1: { chainId_in: [10], address_in: [userAddress] },
    });
    return Response.json({
      data: { p0: { items: [{ address: userAddress, chain: { id: 8453 }, price: { usd: 3 } }] }, p1: { items: [] } },
    });
  });
  assert.deepEqual((await fetchPriceCatalog()).prices, new Map([[getTokenPriceKey(userAddress, 1), 2]]));
  assert.deepEqual(
    await fetchMissingPrices([8453, 10, 42793].map((chainId) => ({ chainId, address: userAddress }))),
    new Map([[getTokenPriceKey(userAddress, 8453), 3]]),
  );
  assert.equal(get.mock.callCount(), 2);
});

test('a stalled or rejected read cannot exceed the concurrency budget or block the queue', async () => {
  const run = createReadQueue(2, 10);
  let active = 0;
  let peak = 0;
  const starts = [];
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      run(async () => {
        starts.push(performance.now());
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 35));
        active--;
        if (i === 1) throw new Error('unavailable');
      }),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  assert.ok(peak <= 2);
  assert.ok(starts.at(-1) - starts[0] >= 60);
});

const { getClient } = require('../src/utils/rpc');
const { fetchPublicAllocatorVaults } = require('../src/data-sources/morpho-api/public-allocator-vaults');
const { PUBLIC_ALLOCATOR_ADDRESSES } = require('../src/constants/public-allocator');

test('allocator reads exclude revoked vaults, preserve cap order and fail closed on RPC failure', async (t) => {
  const other = `0x${'12'.repeat(20)}`;
  const markets = [id, `0x${'ef'.repeat(32)}`];
  const vault = (address) => ({
    address,
    asset: { address: userAddress },
    state: { allocation: markets.map((uniqueKey) => ({ market: { uniqueKey } })) },
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { vaults: { items: [null, vault(other), vault(userAddress)] } } }));
  const methods = [];
  const rpc = t.mock.method(getClient(1), 'multicall', async ({ contracts, allowFailure }) => {
    assert.equal(allowFailure, false);
    const method = contracts[0].functionName;
    methods.push(method);
    if (method === 'isAllocator') {
      assert.deepEqual(
        contracts.map((c) => c.args[0]),
        [PUBLIC_ALLOCATOR_ADDRESSES[1], PUBLIC_ALLOCATOR_ADDRESSES[1]],
      );
      return [false, true];
    }
    assert.ok(contracts.every((c) => c.address === PUBLIC_ALLOCATOR_ADDRESSES[1] && c.args[0] === userAddress));
    if (method === 'fee') return [123n];
    assert.deepEqual(
      contracts.map((c) => c.args[1]),
      markets,
    );
    return [
      [1n, 2n],
      [3n, 4n],
    ];
  });
  const result = await fetchPublicAllocatorVaults([other, userAddress], 1);
  assert.deepEqual(methods, ['isAllocator', 'fee', 'flowCaps']);
  assert.equal(result.length, 1);
  assert.equal(result[0].address, userAddress);
  assert.equal(result[0].feeBigInt, 123n);
  assert.deepEqual(result[0].flowCapsByMarket.get(markets[1]), { maxIn: 3n, maxOut: 4n });
  rpc.mock.mockImplementation(async () => {
    throw new Error('RPC unavailable');
  });
  await assert.rejects(fetchPublicAllocatorVaults([other, userAddress], 1), /RPC unavailable/);
});

function observe(t, hook) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } });
  t.after(() => client.clear());
  let result;
  function Probe() {
    result = hook();
    return null;
  }
  function render() {
    renderToString(
      React.createElement(QueryClientProvider, { client }, React.createElement(CustomRpcProvider, null, React.createElement(Probe))),
    );
    return result;
  }
  const query = (key) =>
    client
      .getQueryCache()
      .findAll({ queryKey: [key] })
      .filter((q) => q.options.enabled !== false)
      .at(-1);
  return { client, render, query };
}

test('portfolio totals and yield use only quoted holdings without scheduling a GraphQL backfill', async (t) => {
  const { usePortfolioValue } = require('../src/hooks/usePortfolioValue');
  const main = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const base = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
  const position = (address, chainId, earned) => ({
    market: { loanAsset: { address, symbol: 'USDC', decimals: 6 }, morphoBlue: { chain: { id: chainId } } },
    state: { supplyAssets: '10000000', borrowAssets: '3000000' },
    earned,
    avgCapital: '10000000',
    effectiveTime: 365 * 86400,
  });
  const positions = [position(base, 8453, '9000000'), position(main, 1, '1000000')];
  const vaults = [{ asset: base, networkId: 8453, balance: 20000000n, earningsPeriodSeconds: 86400, earnedAssets: 1000000n }];
  const { client, render, query } = observe(t, () => usePortfolioValue(positions, vaults));
  render();
  const catalog = query('tokenPrices');
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      data: [{ chain_id: 1, address: main, price: { usd: 1, timestamp: Math.floor(Date.now() / 1000) } }],
    }),
  );
  await catalog.fetch();
  const result = render();
  assert.equal(query('tokenPrices'), catalog);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(result.totalUsd, 10);
  assert.equal(result.totalDebtUsd, 3);
  assert.equal(result.portfolioAnalytics.totalEarningsUsd, 1);
  assert.equal(result.portfolioAnalytics.averageSupplyUsd, 10);
  assert.equal(result.portfolioAnalytics.unpricedSourceCount, 2);
  assert.deepEqual(
    result.assetBreakdown.map((row) => [row.balance, row.usdValue]),
    [
      [10, 10],
      [30, null],
    ],
  );
  assert.deepEqual(
    result.debtBreakdown.map((row) => row.usdValue),
    [3, null],
  );
  fetch.mock.mockImplementation(async () => Response.json({}, { status: 503 }));
  await assert.rejects(catalog.fetch(), /503/);
  assert.equal(render().totalUsd, 10);
  assert.ok(render().error);
  client.setQueryData(catalog.queryKey, { prices: new Map([[getTokenPriceKey(userAddress, 1), 10]]), error: null });
  const unpriced = render();
  assert.ok(unpriced.assetBreakdown.length > 0 && unpriced.assetBreakdown.every((row) => row.usdValue === null));
  assert.equal(unpriced.portfolioAnalytics.annualizedApy, null);
});

test('a blocked background RPC performs one physical attempt even when viem would retry', async (t) => {
  const { getAnalyticsClient } = require('../src/utils/rpc');
  const rpc = getAnalyticsClient(1, 'https://rpc.invalid', new AbortController().signal);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 429 }));
  await assert.rejects(rpc.getBlockNumber({ cacheTime: 0 }));
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(rpc.getBlockNumber({ cacheTime: 0 }));
  assert.equal(fetch.mock.callCount(), 2);
});

const marketHints = [1, 8453].map((chainId) => ({
  chainId,
  marketUniqueKey: id,
  market: {
    uniqueKey: id,
    morphoBlue: { chain: { id: chainId } },
    irmAddress: userAddress,
    loanAsset: { address: userAddress, decimals: 6 },
    collateralAsset: { address: userAddress },
    state: { supplyApy: 0 },
  },
}));

test('a cached portfolio uses a newer list quote for the same chain without reading balances again', (t) => {
  const { client, render, query } = observe(t, () =>
    useUserPositions(userAddress, false, undefined, { marketHints, sourceMarketKeysProvided: true }),
  );
  render();
  const positions = marketHints.map(({ market }) => ({
    market: { ...market, state: { borrowApy: 0.04, ratesAsOf: 100 } },
    state: { borrowAssets: '12' },
  }));
  client.setQueryData(query('enhanced-positions').queryKey, { positions, incomplete: false });
  const baseMarket = positions[1].market;
  client.setQueryData(['markets', 'cached'], { markets: [{ ...baseMarket, state: { borrowApy: 0.08, ratesAsOf: 110 } }] });
  const request = t.mock.method(globalThis, 'fetch', () => assert.fail('cached rate lookup started a request'));
  const result = render().data;
  assert.deepEqual(
    result.map((position) => position.market.state.borrowApy),
    [0.04, 0.08],
  );
  assert.equal(result[1].state.borrowAssets, '12');
  assert.equal(request.mock.callCount(), 0);
});

test('rebalance confirmation runs once even without a mounted receipt observer', async (t) => {
  const { WagmiProvider, createConfig } = require('wagmi');
  const { createClient, custom } = require('viem');
  const { mainnet } = require('viem/chains');
  const { useTransactionWithToast } = require('../src/hooks/useTransactionWithToast');
  const receipt = Promise.withResolvers();
  const wait = t.mock.fn(() => receipt.promise);
  const confirmed = t.mock.fn();
  const config = createConfig({
    chains: [mainnet],
    ssr: true,
    client: ({ chain }) =>
      createClient({
        chain,
        transport: custom({ request: () => assert.fail('Unexpected network request') }),
      }).extend(() => ({ sendTransaction: async () => id, waitForTransactionReceipt: wait })),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(() => client.clear());
  let submit;
  function Probe() {
    submit = useTransactionWithToast({
      toastId: 'rebalance',
      chainId: 1,
      trackAfterClose: true,
      onSuccess: confirmed,
    }).sendTransactionAsync;
    return null;
  }
  // The server render supplies a mutation but never mounts a receipt effect.
  renderToString(
    React.createElement(WagmiProvider, { config }, React.createElement(QueryClientProvider, { client }, React.createElement(Probe))),
  );
  await submit({ account: { type: 'local', address: userAddress }, chainId: 1, to: userAddress });
  assert.equal(wait.mock.callCount(), 1);
  assert.equal(confirmed.mock.callCount(), 0);
  receipt.resolve({ transactionHash: id, status: 'success', logs: [] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(confirmed.mock.callCount(), 1);
});

test('manual rebalance and its picker share paired quotes, keep good rows on failure and recover together', async (t) => {
  const { MarketParams, Market, addresses } = require('@morpho-org/blue-sdk');
  const { useFreshMarketsState } = require('../src/hooks/useFreshMarketsState');
  const { previewMarketState } = require('../src/utils/morpho');
  const { decodeFunctionData, encodeFunctionResult, multicall3Abi } = require('viem');
  const morpho = require('../src/abis/morpho').default;
  const { morphoIrmAbi } = require('../src/abis/morpho-irm');
  const now = 1800000000n;
  t.mock.method(Date, 'now', () => Number(now) * 1000);
  const params = [1n, 2n].map(
    (lltv) =>
      new MarketParams({
        loanToken: userAddress,
        collateralToken: userAddress,
        oracle: userAddress,
        irm: addresses[1].adaptiveCurveIrm,
        lltv,
      }),
  );
  const markets = params.map((p) => ({
    ...marketHints[0].market,
    uniqueKey: p.id,
    irmAddress: p.irm,
    lltv: String(p.lltv),
    oracleAddress: p.oracle,
    hasUSDPrice: true,
    state: {
      supplyApy: 0.01,
      utilization: 0.4,
      dailySupplyApy: 0.06,
      supplyAssets: '500000',
      borrowAssets: '200000',
      liquidityAssets: '300000',
      supplyAssetsUsd: 1,
      borrowAssetsUsd: 0.4,
      liquidityAssetsUsd: 0.6,
      collateralAssetsUsd: 42,
    },
  }));
  let totalBorrowAssets = 970000n;
  let failure = 'none';
  const raw = {
    totalSupplyAssets: 1000000n,
    totalSupplyShares: 1000000000000n,
    totalBorrowShares: 970000000000n,
    lastUpdate: now - 864000n,
    fee: 0n,
    rateAtTarget: 1700000000n,
  };
  const request = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).href, 'https://ethereum.invalid/');
    if (failure === 'all') return new Response(null, { status: 503 });
    const {
      params: [call],
      id: requestId,
    } = JSON.parse(init.body);
    const {
      args: [calls],
    } = decodeFunctionData({ abi: multicall3Abi, data: call.data });
    assert.equal(calls.length, 4);
    const results = calls.map(({ callData }, i) => {
      const abi = i % 2 ? morphoIrmAbi : morpho;
      const {
        functionName,
        args: [key],
      } = decodeFunctionData({ abi, data: callData });
      assert.equal(functionName, i % 2 ? 'rateAtTarget' : 'market');
      assert.equal(key, markets.map((m) => m.uniqueKey).sort()[Math.floor(i / 2)]);
      if (failure === 'one' && key === params[0].id && i % 2) return { success: false, returnData: '0x' };
      const result =
        i % 2
          ? raw.rateAtTarget
          : [raw.totalSupplyAssets, raw.totalSupplyShares, totalBorrowAssets, raw.totalBorrowShares, raw.lastUpdate, raw.fee];
      return { success: true, returnData: encodeFunctionResult({ abi, functionName, result }) };
    });
    return Response.json({
      jsonrpc: '2.0',
      id: requestId,
      result: encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results }),
    });
  });
  const { client, render, query } = observe(t, () => ({
    modal: useFreshMarketsState(markets),
    picker: useFreshMarketsState([...markets].reverse()),
  }));
  render();
  const batch = query('fresh-markets-state');
  assert.equal(client.getQueryCache().findAll({ queryKey: ['fresh-markets-state'] }).length, 1);
  assert.equal(batch.options.refetchIntervalInBackground, false);
  assert.equal(batch.options.refetchOnWindowFocus, true);
  await batch.fetch();
  const first = render();
  const live = first.modal.markets[0];
  const accrued = new Market({ params: params[0], ...raw, totalBorrowAssets }).accrueInterest(now);
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(first.picker.markets[1], live);
  assert.equal(live.state.supplyApy, accrued.getSupplyApy(now));
  assert.equal(live.state.utilization, Number(accrued.utilization) / 1e18);
  assert.equal(live.state.dailySupplyApy, 0.06);
  assert.equal(live.state.liquidityAssets, '30000');
  // Revalue all loan-side totals at the same $2 unit price without repricing collateral.
  assert.equal(live.state.supplyAssetsUsd, 2);
  assert.equal(live.state.borrowAssetsUsd, 1.94);
  assert.equal(live.state.liquidityAssetsUsd, 0.06);
  assert.equal(live.state.collateralAssetsUsd, 42);
  assert.equal(markets[0].state.supplyAssetsUsd, 1);
  const after = accrued.supply(10000n, 0n).market;
  const preview = previewMarketState(live, 10000n);
  assert.equal(preview.supplyApy, after.getSupplyApy(now));
  assert.equal(preview.totalSupplyAssets, after.totalSupplyAssets);

  totalBorrowAssets = 800000n;
  failure = 'one';
  await batch.fetch();
  const partial = render();
  assert.equal(partial.modal.stale, true);
  assert.deepEqual(partial.modal.markets[0], live);
  assert.equal(partial.picker.markets[0].state.liquidityAssets, '200000');
  failure = 'all';
  await assert.rejects(batch.fetch());
  assert.deepEqual(render().modal.markets, partial.modal.markets);
  failure = 'none';
  await batch.fetch();
  const recovered = render();
  assert.equal(recovered.picker.stale, false);
  assert.equal(recovered.modal.markets[0].state.liquidityAssets, '200000');
  assert.equal(request.mock.callCount(), 4);
});

test('a non-adaptive picker refreshes balances without manufacturing an adaptive rate or flagging an outage', async (t) => {
  const { MarketParams } = require('@morpho-org/blue-sdk');
  const { useFreshMarketsState } = require('../src/hooks/useFreshMarketsState');
  const { encodeFunctionResult, multicall3Abi } = require('viem');
  const abi = require('../src/abis/morpho').default;
  const params = new MarketParams({
    loanToken: userAddress,
    collateralToken: userAddress,
    oracle: userAddress,
    irm: userAddress,
    lltv: 1n,
  });
  const market = {
    ...marketHints[0].market,
    uniqueKey: params.id,
    lltv: '1',
    oracleAddress: params.oracle,
    state: { supplyAssets: '100', supplyApy: 0.05, borrowApy: 0.08, ratesAsOf: 100, rateAtTarget: '12' },
  };
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { id: requestId } = JSON.parse(init.body);
    const returnData = encodeFunctionResult({ abi, functionName: 'market', result: [200n, 2000n, 120n, 1200n, 104n, 0n] });
    const result = encodeFunctionResult({
      abi: multicall3Abi,
      functionName: 'aggregate3',
      result: [
        { success: true, returnData },
        { success: false, returnData: '0x' },
      ],
    });
    return Response.json({ jsonrpc: '2.0', id: requestId, result });
  });
  const { render, query } = observe(t, () => useFreshMarketsState([market]));
  render();
  await query('fresh-markets-state').fetch();
  const {
    markets: [fresh],
    stale,
  } = render();
  assert.equal(stale, false);
  assert.equal(fresh.state.supplyAssets, '200');
  assert.equal(fresh.state.borrowAssets, '120');
  assert.equal(fresh.state.liquidityAssets, '80');
  assert.equal(fresh.state.supplyApy, 0.05);
  assert.equal(fresh.state.borrowApy, 0.08);
  assert.equal(fresh.state.rateAtTarget, '12');
  assert.equal(fresh.state.ratesAsOf, 100);
});
test('the 101st live market starts a new multicall without splitting the balance and rate pair', async (t) => {
  const { fetchMarketBalances } = require('../src/data-sources/rpc/market');
  const { getAnalyticsClient } = require('../src/utils/rpc');
  const { decodeFunctionData, encodeFunctionResult, multicall3Abi } = require('viem');
  const morpho = require('../src/abis/morpho').default;
  const { morphoIrmAbi } = require('../src/abis/morpho-irm');
  const ids = Array.from({ length: 101 }, (_, index) => `0x${String(index).padStart(64, '0')}`);
  const sizes = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).href, 'https://custom.invalid/');
    const {
      params: [call],
      id: requestId,
    } = JSON.parse(init.body);
    const {
      args: [calls],
    } = decodeFunctionData({ abi: multicall3Abi, data: call.data });
    sizes.push(calls.length);
    const result = calls.map(({ callData }, index) => {
      const abi = index % 2 ? morphoIrmAbi : morpho;
      const {
        functionName,
        args: [key],
      } = decodeFunctionData({ abi, data: callData });
      const value = BigInt(key);
      return {
        success: true,
        returnData: encodeFunctionResult({ abi, functionName, result: index % 2 ? value : [value, 0n, 0n, 0n, 1n, 0n] }),
      };
    });
    return Response.json({
      jsonrpc: '2.0',
      id: requestId,
      result: encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result }),
    });
  });
  const rpc = getAnalyticsClient(1, 'https://custom.invalid', new AbortController().signal);
  const balances = await fetchMarketBalances(ids, 1, rpc, undefined, true);
  assert.deepEqual(sizes, [200, 2]);
  assert.deepEqual(
    balances.map((b) => b.totalSupplyAssets),
    ids.map(BigInt),
  );
  assert.deepEqual(
    balances.map((b) => b.rateAtTarget),
    ids.map(BigInt),
  );
});

test('a partial refresh retains the previous multi-chain portfolio while a confirmed exit removes the row', async (t) => {
  const { render, query } = observe(t, () =>
    useUserPositions(userAddress, false, undefined, { marketHints, sourceMarketKeysProvided: true }),
  );
  let base = 'open';
  t.mock.method(console, 'error', () => {});
  const { decodeFunctionData, encodeFunctionResult, multicall3Abi } = require('viem');
  const morpho = require('../src/abis/morpho').default;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const endpoint = new URL(url).href;
    const isBase = endpoint === 'https://base.invalid/';
    assert.ok(isBase || endpoint === 'https://ethereum.invalid/');
    if (isBase && base === 'failed') return new Response(null, { status: 503 });
    const { params, id: requestId } = JSON.parse(init.body);
    const {
      args: [[call]],
    } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
    const { functionName } = decodeFunctionData({ abi: morpho, data: call.callData });
    const shares = isBase && base === 'closed' ? 0n : 100000000n;
    const returnData = encodeFunctionResult({
      abi: morpho,
      functionName,
      result: functionName === 'position' ? [shares, 0n, 0n] : [100n, 100000000n, 0n, 0n, 1n, 0n],
    });
    // A failed rate model read must not turn a confirmed balance into a missing position.
    const results = [{ success: true, returnData }];
    if (functionName === 'market') results.push({ success: false, returnData: '0x' });
    const result = encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results });
    return Response.json({ jsonrpc: '2.0', id: requestId, result });
  });
  render();
  const enhanced = query('enhanced-positions');
  await enhanced.fetch();
  assert.equal(render().data.length, 2);
  base = 'failed';
  await assert.rejects(enhanced.fetch(), /position balances/);
  assert.equal(render().data.length, 2);
  assert.ok(render().positionsError);
  base = 'closed';
  await enhanced.fetch();
  assert.deepEqual(
    render().data.map((p) => p.market.morphoBlue.chain.id),
    [1],
  );
  assert.equal(render().positionsError, null);
});

test('a cross-chain history outage cannot turn a missing deposit into earnings', async (t) => {
  const now = 1700000000;
  t.mock.method(Date, 'now', () => now * 1000);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const { client, render, query } = observe(t, () =>
    useSummary(userAddress, 'day', undefined, { marketHints, sourceMarketKeysProvided: true }),
  );
  render();
  const initial = query('positions');
  await initial.fetch();
  render();
  const positions = marketHints.map(({ market }) => ({
    market,
    state: { supplyAssets: '1100', supplyShares: '1', borrowAssets: '0', borrowShares: '0', collateral: '0' },
  }));
  client.setQueryData(query('enhanced-positions').queryKey, { positions, incomplete: false });
  render();
  for (const chainId of [1, 8453]) {
    const boundary = client.getQueryCache().find({ queryKey: ['blocks-at-timestamps', chainId], exact: false });
    client.setQueryData(boundary.queryKey, { chainId, block: 500, timestamp: now - 86400 });
  }
  render();
  const before = new Map([[id, { supplyAssets: '100' }]]);
  client.setQueryData(query('all-position-snapshots').queryKey, { 1: before, 8453: before });
  let outage = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (outage || url.endsWith('.invalid') || JSON.parse(init.body).variables.where.chainId_in[0] === 8453)
      return new Response(null, { status: 503 });
    return Response.json({
      data: {
        transactions: {
          items: [
            {
              hash: '0xabc',
              logIndex: 1,
              timestamp: now - 100,
              type: 'Supply',
              market: { uniqueKey: id },
              data: { assets: '1000', shares: '1' },
            },
          ],
          pageInfo: { countTotal: 1, count: 1 },
        },
      },
    });
  });
  await query('user-transactions').fetch();
  const result = render();
  assert.ok(result.error);
  assert.equal(result.positions.length, 2);
  assert.equal(result.positions[0].totalDeposits, '1000');
  assert.equal(result.positions[1].earned, '0');
  assert.equal(result.positions[1].actualApy, 0);

  await query('user-transactions').fetch();
  assert.equal(render().positions[0].totalDeposits, '1000');

  // An old complete history can be stale when a new deposit lands during
  // a failed refresh. It must not be combined with a new snapshot.
  const history = query('user-transactions');
  const holdings = query('enhanced-positions');
  const beforeDeposit = positions.map((p) => ({ ...p, state: { ...p.state, supplyAssets: '100' } }));
  client.setQueryData(holdings.queryKey, { positions: beforeDeposit, incomplete: false });
  client.setQueryData(history.queryKey, { items: [], pageInfo: { count: 0, countTotal: 0 }, error: null });
  assert.ok(render().positions.every((p) => p.earned === '0'));
  // First the history advances, but the balance refresh fails.
  await assert.rejects(holdings.fetch(), /position balances/);
  await history.fetch();
  const stale = render();
  assert.match(stale.earningsError.message, /position balances/);
  assert.equal(stale.positions[0].state.supplyAssets, '100');
  assert.equal(stale.positions[0].earned, '0');
  assert.equal(stale.positions[0].effectiveTime, 0);
  // A complete cached page must not suppress fresh activity on the healthy chain.
  client.setQueryData(holdings.queryKey, { positions, incomplete: false });
  client.setQueryData(history.queryKey, { items: [], pageInfo: { count: 0, countTotal: 0 }, error: null });
  await history.fetch();
  assert.equal(render().positions[0].totalDeposits, '1000');
  assert.equal(render().positions[1].effectiveTime, 0);
  outage = true;
  await assert.rejects(history.fetch(), /503/);
  const after = render();
  assert.ok(after.earningsError);
  assert.ok(after.positions.every((p) => p.state.supplyAssets === '1100' && p.earned === '0' && p.actualApy === 0));
});

test('hourly vault history reproduces the six-hour trailing return from exact share-price pairs', async (t) => {
  const values = Array.from({ length: 10 }, (_, i) => ({
    timestamp: 3600 * (i + 1),
    total_assets: '12000000',
    share_price_ray: String(10n ** 27n + BigInt(i) * 10n ** 21n),
  }));
  t.mock.method(globalThis, 'fetch', async (input) => Response.json({ data: input.includes('/state/') ? values : [] }));
  const history = await fetchMorphoVaultV2History({
    chainId: 1,
    vaultAddress: userAddress,
    timeframe: '1d',
    startTimestamp: 7 * 3600,
    endTimestamp: 10 * 3600,
    assetDecimals: 6,
  });
  assert.equal(history.nativeApyLookbackSeconds, 21600);
  assert.equal(history.nativeApy.length, 4);
  assert.ok(Math.abs(history.nativeApy[0].value - (1.000006 ** 1460 - 1)) < 1e-10);
});

test('Trusted By keeps verified zero-balance allocations on a directory refresh error', async (t) => {
  const { useMorphoWhitelistStatusQuery } = require('../src/hooks/queries/useMorphoWhitelistStatusQuery');
  const { client, render } = observe(t, () => useMorphoWhitelistStatusQuery());
  render();
  assert.equal(render().supplyingVaultsLookup, undefined);
  const cached = [{ address: userAddress, chainId: 1, marketIds: [id] }];
  client.setQueryData(['persisted-api-response', 'morpho-v1-allocations:v1'], { updatedAt: 1, data: cached });
  assert.deepEqual(render().supplyingVaultsLookup.get(`1-${id}`), [{ address: userAddress }]);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const directory = client.getQueryCache().find({ queryKey: ['morpho-vaults'] });
  assert.equal(directory.options.enabled, false);
  await assert.rejects(directory.fetch(), /503/);
  const state = render();
  assert.ok(state.vaultError);
  assert.deepEqual(state.supplyingVaultsLookup.get(`1-${id}`), [{ address: userAddress }]);
  client.setQueryData(directory.queryKey, []);
  assert.equal(render().supplyingVaultsLookup.size, 0);
});

test('vault earnings expose failed boundary lookups without inventing a zero rate', async (t) => {
  const { useVaultHistoricalApy } = require('../src/hooks/useVaultHistoricalApy');
  const vaults = [{ networkId: 1, address: userAddress, balance: 100n }];
  const { client, render, query } = observe(t, () => useVaultHistoricalApy(vaults, 100));
  client.setQueryDefaults(['blocks-at-timestamps'], { retryOnMount: false });
  render();
  const boundary = query('blocks-at-timestamps');
  t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 503 }));
  await assert.rejects(boundary.fetch());
  assert.ok(render().error);
});

test('hiding a settled market price observer does not re-enable stale queries on return', (t) => {
  const { focusManager, QueryObserver } = require('@tanstack/react-query');
  const { useTokenPrices, tokenPriceKeys } = require('../src/hooks/useTokenPrices');
  const tokens = [{ address: userAddress, chainId: 1 }];
  const { client, render } = observe(t, () => useTokenPrices(tokens, { refetchOnWindowFocus: false }));
  const serverStore = React.useSyncExternalStore;
  let visible = true;
  t.mock.method(React, 'useSyncExternalStore', (subscribe, get, server) =>
    subscribe === focusManager.subscribe ? visible : serverStore(subscribe, get, server),
  );
  const keys = [tokenPriceKeys.catalog, tokenPriceKeys.batch(tokens)];
  client.setQueryData(keys[0], { prices: new Map(), error: null });
  client.setQueryData(keys[1], new Map());
  render();
  const queries = keys.map((queryKey) => client.getQueryCache().find({ queryKey }));
  const observers = queries.map((query) => new QueryObserver(client, query.options));
  const stop = observers.map((observer) => observer.subscribe(() => {}));
  try {
    const now = Date.now();
    const clock = t.mock.method(Date, 'now', () => now);
    visible = false;
    render();
    for (const [i, observer] of observers.entries()) observer.setOptions(queries[i].options);
    clock.mock.mockImplementation(() => now + 400_000);
    visible = true;
    render();
    for (const [i, observer] of observers.entries()) {
      observer.setOptions(queries[i].options);
      queries[i].onFocus();
      assert.equal(queries[i].state.fetchStatus, 'idle');
    }
  } finally {
    for (const unsubscribe of stop) unsubscribe();
  }
});

test('market price enrichment reports a failed initial catalog when backfill misses the token', async (t) => {
  const { useTokenPrices } = require('../src/hooks/useTokenPrices');
  const { render, query, client } = observe(t, () => useTokenPrices([{ address: userAddress, chainId: 1 }]));
  client.setQueryDefaults(['tokenPrices'], { retryOnMount: false });
  render();
  t.mock.method(globalThis, 'fetch', async (url) =>
    url.includes('/markets/blue/tokens') ? Response.json({}, { status: 503 }) : Response.json({ data: { p0: { items: [] } } }),
  );
  await assert.rejects(query('tokenPrices').fetch(), /503/);
  render();
  await query('tokenPrices').fetch();
  assert.ok(render().error);
});

test('manual price recovery retries the catalog and backfills only remaining chain/address pairs', async (t) => {
  const { useTokenPrices } = require('../src/hooks/useTokenPrices');
  const tokens = [1, 8453].map((chainId) => ({ chainId, address: userAddress }));
  const { client, render, query } = observe(t, () => useTokenPrices(tokens));
  client.setQueryDefaults(['tokenPrices'], { retryOnMount: false });
  render();
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(query('tokenPrices').fetch(), /503/);
  render();
  await assert.rejects(query('tokenPrices').fetch(), /503/);
  assert.ok(render().error);
  const recovered = [];
  request.mock.mockImplementation(async (url, init) => {
    if (url.includes('/markets/blue/tokens')) {
      recovered.push('catalog');
      return Response.json({ data: [{ chain_id: 1, address: userAddress, price: { usd: 2, timestamp: Math.floor(Date.now() / 1000) } }] });
    }
    recovered.push(JSON.parse(init.body).variables);
    return Response.json({ data: { p0: { items: [{ address: userAddress, chain: { id: 8453 }, price: { usd: 3 } }] } } });
  });
  assert.equal(await render().refetch(), true);
  assert.deepEqual(recovered, ['catalog', { p0: { chainId_in: [8453], address_in: [userAddress] } }]);
  const result = render();
  assert.equal(result.error, null);
  assert.equal(result.prices.get(getTokenPriceKey(userAddress, 1)), 2);
  assert.equal(result.prices.get(getTokenPriceKey(userAddress, 8453)), 3);
  assert.equal(request.mock.callCount(), 4);
});

test('refreshing prices with a smaller backfill keeps the previous chain quote during an outage', async (t) => {
  const { useTokenPrices } = require('../src/hooks/useTokenPrices');
  const tokens = [1, 8453].map((chainId) => ({ chainId, address: userAddress }));
  const { client, render, query } = observe(t, () => useTokenPrices(tokens));
  render();
  const catalog = query('tokenPrices');
  client.setQueryData(catalog.queryKey, { prices: new Map(), error: null });
  render();
  const known = getTokenPriceKey(userAddress, 1);
  const stillMissing = getTokenPriceKey(userAddress, 8453);
  client.setQueryData(
    query('tokenPrices').queryKey,
    new Map([
      [known, 2],
      [stillMissing, 3],
    ]),
  );
  assert.equal(render().prices.get(stillMissing), 3);
  client.setQueryData(catalog.queryKey, { prices: new Map([[known, 4]]), error: null });
  assert.equal(render().prices.get(known), 4);
  const next = query('tokenPrices');
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 503 }));
  await assert.rejects(next.fetch(), /503/);
  assert.equal(render().prices.get(stillMissing), 3);
  mock.mock.mockImplementation(async () => Response.json({ data: { p0: { items: [] } } }));
  await next.fetch();
  assert.ok(!render().prices.has(stillMissing));
});

test('a full fiftieth activity page across two chains can finish on the indexer without replaying history', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://indexer.invalid');
    const { offset, limit } = JSON.parse(init.body).variables;
    assert.equal(offset, requests++ * 1000);
    const supplies = Array.from({ length: offset === 50000 ? 0 : limit }, (_, index) => {
      const n = offset + index;
      const chainId = n === 0 ? 42793 : 1;
      return { chainId, market_id: id, txHash: '0x1234', id: `${chainId}_${n}_0`, assets: '1', shares: '1', timestamp: 100000 - n };
    });
    return Response.json({
      data: { supplies, withdraws: [], borrows: [], repays: [], supplyCollateral: [], withdrawCollateral: [], liquidations: [] },
    });
  });
  const result = await fetchAllUserTransactions({ userAddress: [userAddress] }, [1, 42793]);
  assert.equal(requests, 51);
  assert.equal(result.items.length, 50000);
  assert.equal(result.error, null);
});

const yesterday = Math.floor(1_700_000_000 / 86400) * 86400 - 86400;
const dailyFlow = (extra = {}) => ({
  id: 'first',
  chainId: 1,
  marketId: id,
  bucketStart: String(yesterday),
  openingSupplyShares: '0',
  closingSupplyShares: '1',
  firstActivityTimestamp: String(yesterday + 100),
  lastActivityTimestamp: String(yesterday + 100),
  suppliedAssets: '1000',
  withdrawnAssets: '0',
  netSupplyAssets: '1000',
  ...extra,
});

test('daily history rejects missing, malformed, repeated and mixed error data through the shared fetcher', async (t) => {
  const { fetchPositionDailyFlows } = require('../src/data-sources/monarch-api/position-daily-flows');
  const request = () =>
    fetchPositionDailyFlows({
      userAddress,
      chainIds: [1, 8453],
      marketIds: [id],
      startTimestamp: yesterday,
      endTimestamp: yesterday + 86400,
    });
  let body;
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  for (body of [
    { data: {} },
    { data: { PositionDailyFlow: null } },
    { data: { PositionDailyFlow: [] }, errors: [{ message: 'unavailable' }] },
    { data: { PositionDailyFlow: [dailyFlow(), dailyFlow({ chainId: 8453, withdrawnAssets: null })] } },
    { data: { PositionDailyFlow: [dailyFlow(), dailyFlow()] } },
    { data: { PositionDailyFlow: [dailyFlow({ openingSupplyShares: null })] } },
    { data: { PositionDailyFlow: [dailyFlow({ firstActivityTimestamp: String(yesterday + 101) })] } },
  ])
    await assert.rejects(request());
  body = { data: { PositionDailyFlow: [] } };
  assert.deepEqual(await request(), []);
  body = { data: { PositionDailyFlow: [dailyFlow(), dailyFlow({ id: 'second', chainId: 8453 })] } };
  assert.deepEqual(
    (await request()).map((f) => f.chainId),
    [1, 8453],
  );
});

// Real, idle Blue market. Morpho's two midnight readings include accrued interest
// even though there was no on-chain update for 35 days.
const dailyMarketState = {
  market_id: `1_${id}`,
  bucketStart: String(yesterday - 36 * 86400),
  lastUpdate: String(yesterday - 3077101),
  totalSupplyAssets: '665437082',
  totalSupplyShares: '403387532424245',
  totalBorrowAssets: '602278955',
  fee: '0',
  rateAtTarget: '33891918279',
};

test('Back joins an in-flight registry refresh and a stalled token lookup cannot block fresh quotes', async (t) => {
  const { useMarketsQuery } = require('../src/hooks/queries/useMarketsQuery');
  const { MORPHO_API_SUPPORTED_NETWORKS } = require('../src/config/dataSources');
  const browse = { listingsLoading: false, coveredChains: new Set(MORPHO_API_SUPPORTED_NETWORKS), listed: new Map([[`8453-${id}`, true]]) };
  const { client, render } = observe(t, () => useMarketsQuery({ browse, includeUnknownTokens: true }));
  render();
  const registry = client.getQueryCache().find({ queryKey: ['markets'], exact: false });
  const options = { ...registry.options, enabled: true };
  const saved = { markets: [{ uniqueKey: id, morphoBlue: { chain: { id: 10 } }, state: { supplyAssets: '1' } }], robinhoodRows: [] };
  registry.setData(saved, { updatedAt: Date.now() - 86400000 });
  const started = Promise.withResolvers();
  const indexer = Promise.withResolvers();
  const details = Promise.withResolvers();
  const inputs = [];
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://indexer.invalid') {
      reads++;
      started.resolve();
      await indexer.promise;
      return Response.json({
        data: {
          Market: MORPHO_API_SUPPORTED_NETWORKS.map((chainId) => ({
            ...dailyMarketState,
            chainId,
            marketId: id,
            totalBorrowShares: '600000000',
            lltv: '860000000000000000',
            loanToken: chainId === 1 ? '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' : '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
            collateralToken: chainId === 1 ? '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599' : userAddress,
            oracle: userAddress,
            irm: userAddress,
          })),
        },
      });
    }
    assert.equal(url, 'https://data.invalid/v1/tokens/metadata');
    inputs.push(...JSON.parse(init.body).tokens);
    await details.promise;
    return Response.json({ tokens: {} });
  });
  const leave = new QueryObserver(client, options).subscribe(() => {});
  await started.promise;
  leave();
  assert.equal(registry.state.fetchStatus, 'fetching');
  const back = new QueryObserver(client, options).subscribe(() => {});
  t.after(back);
  indexer.resolve();
  await registry.fetch();
  assert.equal(reads, 1);
  assert.equal(render().isLoadingMore, true);
  const metadata = client
    .getQueryCache()
    .findAll({ queryKey: ['market-token-infos'] })
    .find((q) => q.options.enabled);
  const fill = metadata.fetch();
  const partial = render();
  assert.equal(partial.isRefetching, false);
  assert.equal(partial.data[0].state.supplyAssets, dailyMarketState.totalSupplyAssets);
  assert.equal(partial.dataUpdatedAt, registry.state.dataUpdatedAt);
  details.resolve();
  await fill;
  assert.deepEqual(inputs, [{ address: userAddress, chainId: 8453 }]);
  assert.equal(render().isLoadingMore, false);
  assert.equal(reads, 1);
});

test('daily market states distinguish sparse markets from unavailable or malformed data', async (t) => {
  const { fetchSupplyDays } = require('../src/data-sources/monarch-api/position-daily-flows');
  const request = async () =>
    (
      await fetchSupplyDays({
        userAddress,
        chainIds: [1, 8453],
        marketIds: [id],
        rateIds: [`1_${id}`, `8453_${id}`],
        startTimestamp: yesterday,
        endTimestamp: yesterday + 86400,
      })
    ).rates;
  let body;
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  for (body of [
    { data: null },
    { data: { PositionDailyFlow: [], opening: null, closing: [] } },
    { data: { PositionDailyFlow: [], opening: [], closing: [] }, errors: [{ message: 'NOT_FOUND' }, { message: 'unavailable' }] },
  ])
    await assert.rejects(request());
  body = { data: { PositionDailyFlow: [], opening: [], closing: [] } };
  assert.equal((await request()).size, 0);
  body = { data: { PositionDailyFlow: [], opening: [dailyMarketState], closing: [] } };
  assert.equal((await request()).size, 1);
  body.data.opening.push({ ...dailyMarketState, market_id: `8453_${id}`, fee: null });
  const rates = await request();
  assert.ok(rates.get(`8453_${id}`) instanceof Error);
  assert.equal(rates.get(`1_${id}`).opening.totalSupplyAssets, 753524068n);
  assert.equal(rates.get(`1_${id}`).closing.totalSupplyAssets, 756529099n);
});

test('continuing market batches do not replay the wallet history', async (t) => {
  const { fetchSupplyDays } = require('../src/data-sources/monarch-api/position-daily-flows');
  const marketIds = Array.from({ length: 1001 }, (_, i) => `0x${i.toString(16).padStart(64, '0')}`);
  const batches = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { ids, marketIds: markets } = JSON.parse(init.body).variables;
    batches.push([ids.length, markets.length]);
    return Response.json({ data: { PositionDailyFlow: [], opening: [{ ...dailyMarketState, market_id: ids[0] }], closing: [] } });
  });
  const result = await fetchSupplyDays({
    userAddress,
    chainIds: [1],
    marketIds,
    rateIds: marketIds.map((key) => `1_${key}`),
    startTimestamp: yesterday,
    endTimestamp: yesterday + 86400,
  });
  assert.equal(result.rates.size, 2);
  assert.deepEqual(batches, [
    [1000, 1001],
    [1, 0],
  ]);
});

test('idle and newly supplied positions use one batched read each without any historical RPC or raw events', async (t) => {
  const midnight = yesterday + 86400;
  t.mock.method(Date, 'now', () => (midnight + 100) * 1000);
  const { addresses } = require('@morpho-org/blue-sdk');
  const { client, render, query } = observe(t, () =>
    useSummary(userAddress, 'yesterday', [1], {
      marketHints: [marketHints[0]],
      sourceMarketKeysProvided: true,
    }),
  );
  render();
  await query('positions').fetch();
  render();
  const key = query('enhanced-positions').queryKey;
  const shares = '318650295264927';
  const seed = (timestamp) => {
    client.setQueryData(key, {
      incomplete: false,
      positions: [
        {
          market: { ...marketHints[0].market, irmAddress: addresses[1].adaptiveCurveIrm },
          state: { supplyShares: shares, supplyAssets: '600000000' },
          supplyHistory: { indexedSupplyShares: shares, lastSupplyActivityTimestamp: timestamp, firstSupplyTimestamp: timestamp },
        },
      ],
    });
    render();
  };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { query, variables } = JSON.parse(init.body);
    if (query.includes('MarketDailySnapshot')) {
      requests.push('rates');
      assert.deepEqual(variables.ids, [`1_${id}`]);
      return Response.json({ data: { PositionDailyFlow: [], opening: [dailyMarketState], closing: [] } });
    }
    requests.push('flows');
    return Response.json({
      data: {
        PositionDailyFlow: [
          dailyFlow({
            bucketStart: String(midnight),
            firstActivityTimestamp: String(midnight),
            lastActivityTimestamp: String(midnight),
            closingSupplyShares: shares,
          }),
        ],
      },
    });
  });
  seed(yesterday - 4000000);
  await query('user-transactions').fetch();
  const idle = render();
  assert.equal(idle.positions[0].earned, '2373782');
  assert.equal(idle.positions[0].effectiveTime, 86400);
  assert.equal(idle.positions[0].state.supplyAssets, '600000000');
  assert.ok(idle.positions[0].actualApy > 0);
  assert.deepEqual(requests, ['rates']);
  seed(midnight);
  await query('user-transactions').fetch();
  const fresh = render();
  assert.equal(fresh.positions[0].awaitingFirstDay, true);
  assert.equal(fresh.positions[0].totalDeposits, '0');
  assert.equal(fresh.positions[0].effectiveTime, 0);
  assert.deepEqual(requests, ['rates', 'flows']);
  assert.equal(query('blocks-at-timestamps'), undefined);
  assert.equal(query('all-position-snapshots'), undefined);
  assert.equal(fresh.isEarningsLoading, false);
  assert.equal(fresh.earningsError, null);
});

test('the expanded history chart uses the same boundary events as the earnings table', (t) => {
  const { usePositionHistoryChart } = require('../src/hooks/usePositionHistoryChart');
  const end = yesterday + 86400;
  const supply = (timestamp) => ({ chainId: 1, timestamp, type: 'MarketSupply', data: { market: { uniqueKey: id }, assets: '10' } });
  let bounds = 'utc';
  const { render } = observe(t, () =>
    usePositionHistoryChart({
      chainId: 1,
      loanAssetDecimals: 6,
      markets: [{ uniqueKey: id, currentSupplyAssets: '10' }],
      startTimestamp: yesterday,
      endTimestamp: end,
      bounds,
      transactions: [supply(yesterday), supply(end)],
    }),
  );
  const events = () =>
    render()
      .dataPoints.filter((p) => p.eventType)
      .map((p) => p.timestamp);
  assert.deepEqual(events(), [yesterday]);
  bounds = 'block';
  assert.deepEqual(events(), [end]);
});

test('full days count the opening midnight once and carry only verified supply shares across idle days', () => {
  const { calculateEarningsFromSnapshot } = require('../src/utils/interest');
  const { buildYesterdaySupplyBoundaries } = require('../src/utils/position-boundary-snapshots');
  const { addresses } = require('@morpho-org/blue-sdk');
  const positions = marketHints.map(({ market, chainId }) => ({
    market: { ...market, irmAddress: addresses[chainId].adaptiveCurveIrm },
    state: { supplyShares: '200000000' },
    supplyHistory: { indexedSupplyShares: '200000000', lastSupplyActivityTimestamp: yesterday },
  }));
  const rate = { totalSupplyAssets: 1000n, totalSupplyShares: 1000000000n };
  const rates = new Map([[`1_${id}`, { opening: rate, closing: rate, updated: true }]]);
  const flow = {
    ...dailyFlow(),
    bucketStart: yesterday,
    firstActivityTimestamp: yesterday,
    lastActivityTimestamp: yesterday,
    closingSupplyShares: '200000000',
  };
  const build = () => buildYesterdaySupplyBoundaries(positions, [flow], rates, yesterday);
  assert.deepEqual(Object.keys(build().blocks), ['1']);
  positions[0].state.supplyShares = '201000000';
  assert.deepEqual(build().blocks, {});
  const tx = (timestamp) => ({ type: 'MarketSupply', timestamp, data: { assets: '200' } });
  const result = calculateEarningsFromSnapshot(203n, 0n, [tx(yesterday), tx(yesterday + 86400)], yesterday, yesterday + 86400, 'utc');
  assert.equal(result.totalDeposits, 200n);
  assert.equal(result.earned, 3n);
  assert.equal(result.effectiveTime, 86400);
});

function dailyHistoryProbe(t, overrides = {}) {
  const { useDailySupplyHistory, usePositionEarningsHistory } = require('../src/hooks/queries/usePositionEarningsHistory');
  const positions = marketHints.map(({ market }) => ({
    market,
    state: { supplyShares: '1', supplyAssets: '1110' },
    supplyHistory: { lastSupplyActivityTimestamp: yesterday + 100 },
  }));
  const settings = {
    user: userAddress,
    positions,
    chainIds: [1, 8453],
    range: { startTimestamp: yesterday, endTimestamp: yesterday + 86400 },
    timestampGte: yesterday,
    waiting: false,
    ...overrides,
  };
  const probe = observe(t, () => usePositionEarningsHistory({ ...settings, supply: useDailySupplyHistory(settings) }));
  probe.render();
  const active = () =>
    probe.client
      .getQueryCache()
      .findAll({ queryKey: ['user-transactions'] })
      .filter((q) => q.options.enabled !== false);
  return { ...probe, settings, active };
}

test('a same-time rebalance keeps gross amounts and makes no raw request on either chain', async (t) => {
  const { render, active } = dailyHistoryProbe(t);
  const request = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { variables } = JSON.parse(init.body);
    assert.deepEqual(variables.chainIds, [1, 8453]);
    return Response.json({
      data: {
        PositionDailyFlow: [dailyFlow({ withdrawnAssets: '1000', netSupplyAssets: '0' }), dailyFlow({ id: 'second', chainId: 8453 })],
      },
    });
  });
  assert.equal(active().length, 1);
  await active()[0].fetch();
  const result = render();
  assert.equal(active().length, 1);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(result.isLoading, false);
  assert.deepEqual(
    result.changesByMarket.get(`1:${id}`).map((t) => t.data.assets),
    ['1000', '1000'],
  );
  assert.equal(result.changesByMarket.get(`8453:${id}`).length, 1);
  assert.deepEqual(result.data.items, []);
});

test('intraday APY uses one bounded supply query and never publishes a blended timestamp as an exact rate', async (t) => {
  const { render, active, settings } = dailyHistoryProbe(t);
  let complete = true;
  const first = yesterday + 100;
  const last = yesterday + 5000;
  const event = (timestamp, assets) => ({
    id: `1_${timestamp}_1`,
    chainId: 1,
    market_id: id,
    timestamp,
    assets,
    shares: '1',
    txHash: '0xabc',
  });
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { query, variables } = JSON.parse(init.body);
    if (query.includes('PositionDailyFlow'))
      return Response.json({
        data: {
          PositionDailyFlow: [
            dailyFlow({ lastActivityTimestamp: String(last), withdrawnAssets: '250', netSupplyAssets: '750' }),
            dailyFlow({ id: 'second', chainId: 8453 }),
          ],
        },
      });
    assert.ok(!query.includes('Morpho_Borrow'));
    assert.deepEqual(variables.chainIds, [1]);
    assert.equal(variables.timestampGte, first);
    assert.equal(variables.timestampLte, last);
    return Response.json({ data: { supplies: [event(first, '1000')], withdraws: complete ? [event(last, '250')] : [] } });
  });
  await active()[0].fetch();
  const early = render();
  assert.ok(early.amountsOnly);
  const { calculateEarningsFromSnapshot } = require('../src/utils/interest');
  const calculate = (changes) => calculateEarningsFromSnapshot(860n, 100n, changes, yesterday, yesterday + 86400);
  assert.equal(calculate(early.changesByMarket.get(`1:${id}`)).earned, 10n);
  const history = active().at(-1);
  await history.fetch();
  const result = render();
  const changes = result.changesByMarket.get(`1:${id}`);
  assert.equal(result.amountsOnly, false);
  assert.deepEqual(calculate(changes), calculate(result.data.items));
  assert.notEqual(calculate(changes).apy, calculate(early.changesByMarket.get(`1:${id}`)).apy);
  settings.starts = { 1: { timestamp: first } };
  const atBoundary = render();
  assert.equal(
    calculateEarningsFromSnapshot(860n, 1100n, atBoundary.changesByMarket.get(`1:${id}`), first, yesterday + 86400).totalDeposits,
    0n,
  );
  complete = false;
  await history.fetch();
  const partial = render();
  assert.match(partial.data.error, /activity changed/);
  assert.deepEqual(partial.data.failedChainIds, [1]);
  assert.equal(partial.changesByMarket.get(`8453:${id}`).length, 1);

  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  globalThis.fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await assert.rejects(history.fetch());
  const outage = render();
  assert.deepEqual(outage.data.failedChainIds, [1]);
  assert.equal(outage.data.items.length, 0);
  assert.equal(outage.changesByMarket.get(`8453:${id}`).length, 1);
});

test('when daily rows are missing for a known active position, keep the original history path', async (t) => {
  const { render, active } = dailyHistoryProbe(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { PositionDailyFlow: [] } }));
  await active()[0].fetch();
  const result = render();
  assert.equal(result.data, undefined);
  assert.equal(active().length, 2);
  assert.deepEqual(active().at(-1).queryKey[4], [1, 8453]);
});

test('yesterday uses both UTC blocks while the balance stays live, and 24h keeps a rolling start', async (t) => {
  const now = yesterday + 86400 + 7000;
  t.mock.method(Date, 'now', () => now * 1000);
  const { usePositionsFilters } = require('../src/stores/usePositionsFilters');
  assert.equal(usePositionsFilters.getInitialState().period, 'yesterday');
  let period = 'yesterday';
  const { render, client, query } = observe(t, () =>
    useSummary(userAddress, period, [1], { marketHints: [marketHints[0]], sourceMarketKeysProvided: true }),
  );
  // Each server render remounts observers. Keep the seeded snapshots stable.
  client.setQueryDefaults(['all-position-snapshots'], { refetchOnMount: false });
  const first = render();
  assert.equal(first.periodStart, yesterday);
  assert.equal(first.periodEnd, yesterday + 86400);
  await query('positions').fetch();
  render();
  const position = {
    market: marketHints[0].market,
    supplyHistory: { lastSupplyActivityTimestamp: yesterday + 86403 },
    state: { supplyAssets: '9000', supplyShares: '1', borrowAssets: '0', borrowShares: '0', collateral: '0' },
  };
  client.setQueryData(query('enhanced-positions').queryKey, { positions: [position], incomplete: false });
  render();
  const blocks = client.getQueryCache().findAll({ queryKey: ['blocks-at-timestamps', 1] });
  assert.equal(blocks.length, 2);
  for (const block of blocks)
    client.setQueryData(block.queryKey, { chainId: 1, block: block.queryKey[2] === yesterday ? 11 : 12, timestamp: block.queryKey[2] + 3 });
  render();
  for (const q of client.getQueryCache().findAll({ queryKey: ['all-position-snapshots'] })) {
    const height = q.queryKey[1][1];
    if (height) client.setQueryData(q.queryKey, { 1: new Map([[id, { supplyAssets: height === 11 ? '100' : '1160' }]]) });
  }
  // The closing block includes the first deposit of the next UTC bucket.
  const closing = dailyFlow({
    id: 'closing',
    bucketStart: String(yesterday + 86400),
    firstActivityTimestamp: String(yesterday + 86403),
    lastActivityTimestamp: String(yesterday + 86403),
    suppliedAssets: '50',
    netSupplyAssets: '50',
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { PositionDailyFlow: [dailyFlow(), closing] } }));
  await query('user-transactions').fetch();
  const result = render();
  assert.equal(result.positions[0].earned, '10');
  assert.equal(result.positions[0].totalDeposits, '1050');
  assert.equal(result.positions[0].state.supplyAssets, '9000');
  assert.equal(result.earningsRangesByChain[1].endTimestamp, yesterday + 86403);
  assert.equal(result.isEarningsLoading, false);
  period = 'day';
  const rolling = render();
  assert.equal(rolling.periodStart, now - 86400);
  assert.equal(rolling.periodEnd, undefined);
  client.setQueryData(
    query('enhanced-positions').queryKey,
    { positions: [position], incomplete: false },
    { updatedAt: (now + 180) * 1000 },
  );
  assert.equal(render().periodStart, now + 180 - 86400);
  period = 'yesterday';
  assert.equal(render().periodEnd, yesterday + 86400);
});

test('vault returns for yesterday use closing shares and closing price in the same RPC batch', async (t) => {
  const { useVaultHistoricalApy } = require('../src/hooks/useVaultHistoricalApy');
  const { decodeFunctionData, encodeFunctionResult, multicall3Abi } = require('viem');
  const { vaultv2Abi } = require('../src/abis/vaultv2');
  const vaults = [{ networkId: 1, address: userAddress, balance: 123456789n }];
  const { client, render, query } = observe(t, () => useVaultHistoricalApy(vaults, yesterday, yesterday + 86400, userAddress));
  render();
  for (const q of client.getQueryCache().findAll({ queryKey: ['blocks-at-timestamps', 1] }))
    client.setQueryData(q.queryKey, { chainId: 1, block: q.queryKey[2] === yesterday ? 0x100000b : 0x100000c, timestamp: q.queryKey[2] });
  render();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { params, id: requestId } = JSON.parse(init.body);
    const {
      args: [batch],
    } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
    const results = batch.map(({ callData }) => {
      const { functionName } = decodeFunctionData({ abi: vaultv2Abi, data: callData });
      calls.push([params[1], functionName]);
      const result = functionName === 'balanceOf' ? 2n * 10n ** 18n : params[1] === '0x100000b' ? 1000000n : 1000100n;
      return { success: true, returnData: encodeFunctionResult({ abi: vaultv2Abi, functionName, result }) };
    });
    const result = encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results });
    return Response.json({ jsonrpc: '2.0', id: requestId, result });
  });
  const data = await query('vault-historical-apy').fetch();
  const [v] = data.values();
  assert.equal(v.periodSeconds, 86400);
  assert.equal(v.earnedAssets, 200n);
  assert.equal(v.periodEndAssets, 2000200n);
  assert.deepEqual(calls.sort(), [
    ['0x100000b', 'convertToAssets'],
    ['0x100000c', 'balanceOf'],
    ['0x100000c', 'convertToAssets'],
  ]);
});

test('a direct market link scopes the listing read to its exact chain and ID and reuses a fresh directory', async (t) => {
  const { fetchMarketListing } = require('../src/data-sources/morpho-api/market-whitelist-status');
  const { useMarketListing, MORPHO_MARKET_METADATA_QUERY_KEY } = require('../src/hooks/queries/useMorphoWhitelistStatusQuery');
  let rows = [null, { chain_id: 1, market_id: id }];
  const read = t.mock.method(globalThis, 'fetch', async (url) => {
    const { searchParams } = new URL(url);
    assert.equal(searchParams.get('chain_id'), '1');
    assert.equal(searchParams.get('market_id'), id);
    assert.equal(searchParams.get('listed'), 'true');
    return Response.json({ data: rows, cursor: null });
  });
  assert.equal(await fetchMarketListing(1, id), true);
  rows = [];
  assert.equal(await fetchMarketListing(1, id), false);
  rows = [{ chain_id: 8453, market_id: id }];
  await assert.rejects(fetchMarketListing(1, id), /Unexpected/);
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(MORPHO_MARKET_METADATA_QUERY_KEY, [{ network: 1, statuses: [{ chainId: 1, uniqueKey: id, listed: true }] }]);
  function Probe() {
    const result = useMarketListing(1, id, true);
    assert.equal(result.data, true);
    assert.equal(result.isStale, false);
    return null;
  }
  renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
  assert.equal(read.mock.callCount(), 3);
});

test('a browser reload makes only the saved quote for the reloaded market route stale', (t) => {
  const { marketQuoteStaleTime } = require('../src/utils/market-spot-rates');
  const path = '/market/8453/0xabc';
  const navigation = { type: 'reload', name: 'https://example.com/market/8453/0xABC/?a=b' };
  const page = { location: { pathname: path }, performance: { timeOrigin: 1000, getEntriesByType: () => [navigation] } };
  const original = global.window;
  global.window = page;
  t.after(() => {
    if (original === undefined) Reflect.deleteProperty(global, 'window');
    else global.window = original;
  });
  assert.equal(marketQuoteStaleTime(path, 900, 30000), 0);
  assert.equal(marketQuoteStaleTime(path, 1010, 30000), 30000);
  assert.equal(marketQuoteStaleTime('/markets', 900, 300000), 300000);
  page.location.pathname = '/markets';
  assert.equal(marketQuoteStaleTime(path, 900, 30000), 30000);
  navigation.name = 'https://example.com/markets';
  assert.equal(marketQuoteStaleTime('/markets', 900, 300000), 0);
  assert.equal(marketQuoteStaleTime('/markets', 900, 300000, true), 0);
  assert.equal(marketQuoteStaleTime('/markets', 1010, 300000, true), Number.POSITIVE_INFINITY);
  assert.equal(marketQuoteStaleTime('/markets', 1010, 300000), 300000);
  for (const type of ['navigate', 'back_forward']) {
    navigation.type = type;
    assert.equal(marketQuoteStaleTime('/markets', 900, 300000), 300000);
    // A new document can restore saved rows immediately, but must check them
    // once even within five minutes. In-app Back keeps the completed read.
    assert.equal(marketQuoteStaleTime('/markets', 900, 300000, true), 0);
    assert.equal(marketQuoteStaleTime('/markets', 1010, 300000, true), Number.POSITIVE_INFINITY);
  }
  page.location.pathname = path;
  assert.equal(marketQuoteStaleTime('/markets', 900, 300000, true), 300000);
  assert.equal(marketQuoteStaleTime(path, 900, 30000), 30000);
});

test('a reward refresh inside the cache lifetime preserves a failed campaign type and accepts a verified removal', async (t) => {
  const { useMerklCampaignsQuery } = require('../src/hooks/queries/useMerklCampaignsQuery');
  const client = new QueryClient();
  t.after(() => client.clear());
  t.mock.method(console, 'warn', () => {});
  let refresh;
  function Probe() {
    refresh = useMerklCampaignsQuery(false).refetch;
    return null;
  }
  renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
  const campaign = {
    computeChainId: 8453,
    campaignId: 'supply',
    startTimestamp: 1,
    endTimestamp: Math.floor(Date.now() / 1000) + 3600,
    apr: 2,
    params: { market: id },
    rewardToken: { symbol: 'USDC', address: userAddress },
  };
  let supply = [campaign];
  const read = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.cache, 'no-store');
    return Response.json(new URL(url, 'https://example.com').searchParams.get('type') === 'MORPHOSUPPLY' ? supply : []);
  });
  const first = await refresh({ cancelRefetch: false });
  assert.equal(first.data.campaigns[0].apr, 2);
  supply = {};
  const failed = await refresh({ cancelRefetch: false });
  assert.ok(failed.data.incomplete);
  assert.deepEqual(failed.data.campaigns, first.data.campaigns);
  supply = [];
  const removed = await refresh({ cancelRefetch: false });
  assert.deepEqual(removed.data, { campaigns: [], incomplete: false });
  assert.equal(read.mock.callCount(), 12);
});

test('a multi-source market detail refresh distinguishes Morpho absence from unavailable market metadata', async (t) => {
  const { fetchMorphoMarketMetadata } = require('../src/data-sources/morpho-api/market');
  let mainnet = { data: { marketById: null } };
  t.mock.method(globalThis, 'fetch', async (_, init) =>
    Response.json(JSON.parse(init.body).variables.chainId === 1 ? mainnet : { data: {} }),
  );
  assert.equal(await fetchMorphoMarketMetadata(id, 1), null);
  await assert.rejects(fetchMorphoMarketMetadata(id, 8453), { name: 'ZodError' });
  mainnet = { errors: [{ status: 'NOT_FOUND' }] };
  assert.equal(await fetchMorphoMarketMetadata(id, 1), null);
  mainnet.errors.push({ status: 'INTERNAL_SERVER_ERROR' });
  await assert.rejects(fetchMorphoMarketMetadata(id, 1), /INTERNAL_SERVER_ERROR/);
});

test('market balances remain visible before pricing, with a peg estimate or a missing USD value', (t) => {
  const { useUsdEnrichedMarkets } = require('../src/hooks/useUsdEnrichedMarkets');
  const { TDTotalSupplyOrBorrow } = require('../src/features/markets/components/table/market-table-utils');
  const loan = (address, symbol) => ({
    morphoBlue: { chain: { id: 1 } },
    loanAsset: { address, symbol, decimals: 6 },
    collateralAsset: { address: userAddress },
    state: { supplyAssets: '12000000', supplyAssetsUsd: 0 },
    hasUSDPrice: false,
  });
  const usdc = loan('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'USDC');
  const unpriced = loan(userAddress, 'TEST');
  const { render, client } = observe(t, () => useUsdEnrichedMarkets([usdc, unpriced]));
  const cell = (market) =>
    renderToString(
      React.createElement(TDTotalSupplyOrBorrow, {
        dataLabel: 'Total Supply',
        assetsUSD: market.state.supplyAssetsUsd,
        assets: market.state.supplyAssets,
        decimals: market.loanAsset.decimals,
        symbol: market.loanAsset.symbol,
        isEstimated: !market.hasUSDPrice,
      }),
    );
  const pending = render();
  assert.equal(pending.isCatalogLoading, true);
  assert.equal(pending.markets[0].state.supplyAssetsUsd, 12);
  assert.equal(pending.markets[0].hasUSDPrice, false);
  assert.match(cell(pending.markets[1]), />-<.*12\.00 TEST/);
  assert.match(cell({ ...unpriced, state: { supplyAssets: '0', supplyAssetsUsd: 0 } }), /\$0\.00/);
  client.setQueryData(['tokenPrices', 'catalog'], { prices: new Map([[getTokenPriceKey(userAddress, 1), 2]]), error: null });
  const quoted = render();
  assert.equal(quoted.isCatalogLoading, false);
  assert.equal(quoted.isLoading, true);
  assert.equal(quoted.markets[1].state.supplyAssetsUsd, 24);
  assert.equal(quoted.markets[1].hasUSDPrice, true);
});

test('the Markets filter indicator includes saved guards even without an explicit asset selection', (t) => {
  const { useAdvancedMarketFilters } = require('../src/features/positions/components/markets-filter-compact');
  const { useMarketPreferences } = require('../src/stores/useMarketPreferences');
  const { useAppSettings } = require('../src/stores/useAppSettings');
  const prefs = useMarketPreferences.getInitialState();
  const settings = useAppSettings.getInitialState();
  const saved = { ...prefs };
  const listed = settings.showUnwhitelistedMarkets;
  t.after(() => {
    Object.assign(prefs, saved);
    settings.showUnwhitelistedMarkets = listed;
  });

  const { render } = observe(t, () => useAdvancedMarketFilters(true));
  assert.equal(render().guardCount, 5);
  assert.equal(render().active, true);
  Object.assign(prefs, { includeUnknownTokens: true, showUnknownOracle: true, showLockedMarkets: true });
  settings.showUnwhitelistedMarkets = true;
  assert.equal(render().guardCount, 1);
  prefs.showKnownTroubledMarkets = true;
  assert.equal(render().active, false);
  Object.assign(prefs, { minSupplyEnabled: true, usdMinSupply: '12345' });
  assert.equal(render().active, true);
  prefs.usdMinSupply = '0';
  assert.equal(render().active, false);
});

test('both asset pickers rank every registered token before unknowns and count each market once', () => {
  const { getMarketAssetOptions } = require('../src/features/markets/market-asset-options');
  const { toChainAssetKey } = require('../src/utils/chain-asset-key');
  const token = (symbol, address, chainIds) => ({
    symbol,
    networks: chainIds.map((id) => ({ chain: { id }, address })),
  });
  const other = `0x${'be'.repeat(20)}`;
  const listed = `0x${'cd'.repeat(20)}`;
  const registry = [token('USDC', userAddress, [1, 8453]), token('Listed without logo', listed, [1])];
  for (const side of ['loanAsset', 'collateralAsset']) {
    let sequence = 0;
    const row = (address, symbol, id = 1) => ({
      uniqueKey: String(++sequence),
      [side]: { address, symbol },
      morphoBlue: { chain: { id } },
    });
    const rows = [
      row(listed.toUpperCase(), 'OTHER'),
      row(userAddress, 'USDC'),
      row(userAddress, 'USDC', 8453),
      ...Array.from({ length: 310 }, () => row(other, 'XYZ')),
      row(other, 'XYZ', 8453),
    ];
    const options = getMarketAssetOptions(registry, rows, side, [toChainAssetKey(other, 1)], 'all');
    assert.deepEqual(
      options.map(({ label, count, selected }) => [label, count, selected]),
      [
        ['USDC', 2, false],
        ['Listed without logo', 1, false],
        ['XYZ', 310, true],
        ['XYZ', 1, false],
      ],
    );
    assert.equal(options[2].id, toChainAssetKey(other, 1));
    assert.equal(options[3].id, toChainAssetKey(other, 8453));
    assert.equal(options[2].addressHint, '…bebe · Mainnet');
    assert.equal(options[3].addressHint, '…bebe · Base');
    assert.equal(getMarketAssetOptions(registry, rows, side, [], 'known').length, 2);
  }
});

test('USDC lookalikes stay out of the picker without removing the Polygon bridge or matching other chains', () => {
  const { getMarketAssetOptions } = require('../src/features/markets/market-asset-options');
  const { supportedTokens, blacklistTokens } = require('../src/utils/tokens');
  const { blacklistedMarketAssets } = require('../src/utils/markets');
  const { getBlacklistedAssetKeys, getAssetBlacklistKey } = require('../src/stores/useBlacklistedAssets');
  const native = '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359';
  const bridge = '0x2791bca1f2de4661ed88a30c99a7a9449aa84174';
  const imitation = '0x59d5c6f5fdf8fa53c6fe44bb053b41ab1eaaaa23';
  const blocked = getBlacklistedAssetKeys(blacklistedMarketAssets);
  assert.ok(blocked.has(getAssetBlacklistKey(1, imitation)));
  assert.ok(!blocked.has(getAssetBlacklistKey(137, bridge)));
  for (const side of ['loanAsset', 'collateralAsset']) {
    let sequence = 0;
    const row = (address, id) => ({ uniqueKey: String(++sequence), [side]: { address, symbol: 'USDC' }, morphoBlue: { chain: { id } } });
    const rows = [
      row(imitation.toUpperCase(), 1),
      row(blacklistTokens[0], 8453),
      row(native, 137),
      ...Array.from({ length: 313 }, () => row(bridge, 137)),
    ];
    const options = getMarketAssetOptions(supportedTokens, rows, side, [], 'all');
    assert.deepEqual(
      options.map(({ label, count }) => [label, count]),
      [
        ['USDC', 1],
        ['USDC.e', 313],
      ],
    );
    assert.equal(options[1].id, `${bridge}-137`);
    const other = getMarketAssetOptions([], [row(imitation, 8453)], side, [], 'all');
    assert.equal(other[0].id, `${imitation}-8453`);
  }
});

test('market filters keep registered assets usable without publishing provisional oracle counts', () => {
  const { getMarketAssetOptions } = require('../src/features/markets/market-asset-options');
  const base = `0x${'bc'.repeat(20)}`;
  const registry = [{ symbol: 'USDC', networks: [{ address: userAddress, chain: { id: 1 } }] }];
  for (const side of ['loanAsset', 'collateralAsset']) {
    const visible = { [side]: { address: userAddress, symbol: 'USDC' }, uniqueKey: id, morphoBlue: { chain: { id: 1 } } };
    const pending = Array.from({ length: 21 }, (_, i) => ({
      [side]: { address: base, symbol: 'jEUR' },
      uniqueKey: `0x${i.toString(16).padStart(64, '0')}`,
      morphoBlue: { chain: { id: 8453 } },
    }));
    const checking = getMarketAssetOptions(registry, [visible, ...pending], side, [], 'checking');
    assert.deepEqual(
      checking.map((row) => [row.label, row.count]),
      [['USDC', undefined]],
    );
    const selected = getMarketAssetOptions(registry, [visible, ...pending], side, [`${base}-8453`], 'checking');
    assert.equal(selected.find((row) => row.selected).id, `${base}-8453`);
    assert.ok(selected.every((row) => row.count === undefined));
    for (const count of [7, 21]) {
      const ready = getMarketAssetOptions(registry, [visible, ...pending.slice(0, count)], side, [], 'all');
      assert.deepEqual(
        ready.map((row) => [row.label, row.count]),
        [
          ['USDC', 1],
          ['jEUR', count],
        ],
      );
    }
  }
});

test('asset counts ignore duplicate market rows and preserve identical IDs on different chains', () => {
  const { getMarketAssetOptions } = require('../src/features/markets/market-asset-options');
  const market = (chainId, uniqueKey) => ({
    morphoBlue: { chain: { id: chainId } },
    loanAsset: { address: userAddress, symbol: 'USDC' },
    uniqueKey,
  });
  const registry = [{ symbol: 'USDC', networks: [1, 1, 8453].map((id) => ({ address: userAddress, chain: { id } })) }];
  const rows = [market(1, id), market(1, id.toUpperCase()), market(8453, id)];
  const options = getMarketAssetOptions(registry, rows, 'loanAsset', [], 'all');
  assert.deepEqual(
    options.map(({ count, id }) => [count, id]),
    [[2, `${userAddress}-1|${userAddress}-8453`]],
  );
});

test('saved repeated loan and collateral keys retain the bridge and valid registry groups without lookalikes', () => {
  const { migrateMarketAssetSelections } = require('../src/features/markets/market-filter-selection');
  const bridge = '0x2791bca1f2de4661ed88a30c99a7a9449aa84174-137';
  const blocked = '0x59d5c6f5fdf8fa53c6fe44bb053b41ab1eaaaa23-1';
  const { supportedTokens } = require('../src/utils/tokens');
  const { getMarketFilterAssetSelectionKey } = require('../src/features/markets/market-filter-selection');
  const registered = getMarketFilterAssetSelectionKey(supportedTokens.find((token) => token.symbol === 'USDC'));
  assert.ok(registered.includes('|'));
  const legacy = [blocked, ...new Array(313).fill(bridge), blocked].join('|');
  assert.deepEqual(migrateMarketAssetSelections([legacy, registered]), [bridge, registered]);
  assert.deepEqual(migrateMarketAssetSelections([blocked, legacy]), [bridge]);
});

test('distinct unregistered deployments in a saved symbol group remain individually selected', () => {
  const { migrateMarketAssetSelections } = require('../src/features/markets/market-filter-selection');
  const { getMarketAssetOptions } = require('../src/features/markets/market-asset-options');
  const keys = [`${userAddress}-1`, `${userAddress}-8453`];
  const migrated = migrateMarketAssetSelections([keys.join('|')]);
  const rows = [1, 8453].map((chainId) => ({
    uniqueKey: id,
    morphoBlue: { chain: { id: chainId } },
    loanAsset: { address: userAddress, symbol: 'XYZ' },
  }));
  const options = getMarketAssetOptions([], rows, 'loanAsset', migrated, 'all');
  assert.deepEqual(
    options.map((row) => row.id),
    keys,
  );
  assert.ok(options.every((row) => row.selected && row.count === 1));
});

test('inverting an oracle selection excludes every matching input, even on a mixed-vendor market', () => {
  const { filterMarkets } = require('../src/utils/marketFilters');
  const { marketSelection, invertSelection, toggleSelection } = require('../src/features/markets/market-filter-selection');
  const { PriceFeedVendors } = require('../src/utils/oracle');
  const feed = (provider) => ({ address: userAddress, provider, pair: ['ETH', 'USD'] });
  const rows = [1, 10, 8453, 137].map((id) => ({ oracleAddress: userAddress, morphoBlue: { chain: { id } } }));
  const api3 = { baseFeedOne: feed('API3') };
  const chainlink = { baseFeedOne: feed('Chainlink') };
  const oracleMetadataMap = {
    [`1-${userAddress}`]: { type: 'standard', chainId: 1, data: api3 },
    [`10-${userAddress}`]: { type: 'meta', chainId: 10, data: { oracleSources: { primary: chainlink, backup: api3 } } },
    [`8453-${userAddress}`]: { type: 'standard', chainId: 8453, data: chainlink },
    [`137-${userAddress}`]: { type: 'standard', chainId: 137, data: { baseFeedOne: feed(null) } },
  };
  const apply = (selectedOracles) => filterMarkets(rows, { selectedOracles, oracleMetadataMap });
  const only = marketSelection([PriceFeedVendors.API3]);
  const except = invertSelection(only);
  assert.deepEqual(apply(only), rows.slice(0, 2));
  assert.deepEqual(apply(except), rows.slice(2));
  assert.deepEqual(apply(invertSelection(except)), apply(only));
  assert.deepEqual(apply(toggleSelection(except, PriceFeedVendors.Chainlink)), [rows[3]]);
  assert.deepEqual(apply(toggleSelection(except, PriceFeedVendors.API3)), rows);
  assert.deepEqual(apply(marketSelection([PriceFeedVendors.Unknown])), [rows[3]]);
  assert.deepEqual(filterMarkets(rows, { selectedOracles: except, oracleMetadataMap, showUnknownOracle: false }), [rows[2]]);
});

test('asset exclusions match grouped deployments without overriding chain, search, token or USD filters', () => {
  const { filterMarkets } = require('../src/utils/marketFilters');
  const { marketSelection, invertSelection } = require('../src/features/markets/market-filter-selection');
  const grouped = marketSelection([`${userAddress}-1|${userAddress}-8453`]);
  const other = `0x${'be'.repeat(20)}`;
  const unknown = `0x${'bb'.repeat(20)}`;
  const sample = (chain, address, symbol = 'USD', supplyAssetsUsd = 200) => ({
    uniqueKey: id,
    morphoBlue: { chain: { id: chain } },
    loanAsset: { address, symbol },
    collateralAsset: { address: other, symbol: 'ETH' },
    state: { supplyAssetsUsd },
  });
  const rows = [
    sample(1, userAddress.toUpperCase()),
    sample(8453, userAddress),
    sample(10, userAddress),
    sample(1, other),
    sample(137, other),
    sample(8453, other, 'EUR'),
    sample(1, unknown),
    sample(8453, other, 'USD', 99),
  ];
  const settings = {
    selectedNetworks: marketSelection([1, 8453, 10]),
    showUnknownTokens: false,
    findToken: (address) => address !== unknown,
    searchQuery: 'usd',
    usdFilters: { minSupply: { enabled: true, threshold: '100' }, minBorrow: { enabled: false }, minLiquidity: { enabled: false } },
  };
  assert.deepEqual(filterMarkets(rows, { ...settings, selectedLoanAssets: grouped }), rows.slice(0, 2));
  const excluded = invertSelection(grouped);
  assert.deepEqual(filterMarkets(rows, { ...settings, selectedLoanAssets: excluded }), rows.slice(2, 4));
  assert.deepEqual(filterMarkets(rows, { ...settings, selectedLoanAssets: invertSelection(excluded) }), rows.slice(0, 2));
});

test('saved single networks migrate alongside asset selections and explicit links override referrals', () => {
  const { migrateMarketFilterPreferences } = require('../src/stores/useMarketFilterPreferences');
  const { parseMarketFilterUrlState } = require('../src/features/markets/market-filter-url-state');
  const key = `${userAddress}-8453`;
  const saved = migrateMarketFilterPreferences(
    { selectedNetwork: 8453, selectedLoanAssets: [key, key], discoveryCategories: ['popular'] },
    3,
  );
  assert.deepEqual(saved.selectedNetworks, { values: [8453], inverted: false });
  assert.deepEqual(saved.selectedLoanAssets, { values: [key], inverted: false });
  assert.deepEqual(saved.discoveryCategories, ['popular']);
  assert.deepEqual(migrateMarketFilterPreferences({ selectedNetwork: null }, 3).selectedNetworks.values, []);
  assert.deepEqual(migrateMarketFilterPreferences({ selectedNetwork: 2 }, 3).selectedNetworks.values, []);
  const network = (params) => parseMarketFilterUrlState(new URLSearchParams(params)).selectedNetwork;
  assert.equal(network('ref=etherlink'), 42793);
  assert.equal(network('chain=base&ref=etherlink'), 8453);
  assert.equal(network('network=all&ref=etherlink'), null);
});

test('inverting Discovery changes the prioritized categories and preserves the other selections', (t) => {
  const { useMarketFilterPreferences } = require('../src/stores/useMarketFilterPreferences');
  const { marketSelection } = require('../src/features/markets/market-filter-selection');
  const store = useMarketFilterPreferences.getState();
  t.after(store.reset);
  store.setSelectedNetworks(marketSelection([1, 8453]));
  store.toggleDiscoveryCategory('popular');
  const before = useMarketFilterPreferences.getState();
  store.invertDiscoveryCategories();
  assert.deepEqual(useMarketFilterPreferences.getState().discoveryCategories, ['newOpportunities', 'trending']);
  assert.deepEqual(before.discoveryCategories, ['popular']);
  assert.equal(useMarketFilterPreferences.getState().selectedNetworks, before.selectedNetworks);
  store.reset();
  assert.deepEqual(useMarketFilterPreferences.getState().selectedNetworks, marketSelection());
});

test('asset counts stay live across guarded selections while rate requests wait for the final markets', (t) => {
  const { SortColumn } = require('../src/features/markets/components/constants');
  const { useFilteredMarkets } = require('../src/hooks/useFilteredMarkets');
  const { useMarketPreferences } = require('../src/stores/useMarketPreferences');
  const { useMarketFilterPreferences } = require('../src/stores/useMarketFilterPreferences');
  const { toChainAssetKey } = require('../src/utils/chain-asset-key');
  const { marketSelection, toggleSelection, invertSelection } = require('../src/features/markets/market-filter-selection');
  const serverStore = React.useSyncExternalStore;
  t.mock.method(React, 'useSyncExternalStore', (subscribe, get, server) =>
    subscribe === useMarketPreferences.subscribe || subscribe === useMarketFilterPreferences.subscribe
      ? get()
      : serverStore(subscribe, get, server),
  );
  const preferences = useMarketPreferences.getState();
  const selections = useMarketFilterPreferences.getState();
  t.after(() => {
    preferences.setAll({
      includeUnknownTokens: preferences.includeUnknownTokens,
      showUnknownOracle: preferences.showUnknownOracle,
      sortColumn: preferences.sortColumn,
    });
    selections.reset();
  });
  preferences.setAll({ includeUnknownTokens: true, showUnknownOracle: true, sortColumn: SortColumn.DailySupplyAPY });
  const other = `0x${'be'.repeat(20)}`;
  const loan = marketSelection([toChainAssetKey(userAddress, 1)]);
  selections.setSelectedNetworks(marketSelection([1]));
  selections.setSelectedLoanAssets(loan);
  let deferPageReads = true;
  const { client, render } = observe(t, () => useFilteredMarkets({ deferPageReads }));
  const rates = () => client.getQueryCache().findAll({ queryKey: ['market-rate-enrichment'] });
  render();
  const sample = (key, address, supplyApy = 0.04, chain = 1) => ({
    ...marketHints[0].market,
    uniqueKey: `0x${key.repeat(32)}`,
    morphoBlue: { chain: { id: chain } },
    loanAsset: { address, symbol: 'TEST', decimals: 6 },
    collateralAsset: { address: other, symbol: 'COLL', decimals: 6 },
    state: { supplyAssets: '1000000', supplyApy },
  });
  const markets = [sample('13', userAddress), sample('14', other), sample('15', userAddress, 50), sample('16', userAddress, 0.04, 8453)];
  const registry = client.getQueryCache().find({ queryKey: ['markets'], exact: false });
  registry.setData({ markets, robinhoodRows: [], tokenMetadataUnavailable: false });
  const result = render();
  assert.deepEqual(result.assetCandidates.map((m) => m.uniqueKey).sort(), [markets[0].uniqueKey, markets[1].uniqueKey]);
  assert.deepEqual(
    result.markets.map((m) => m.uniqueKey),
    [markets[0].uniqueKey],
  );
  const baseCollateral = marketSelection([toChainAssetKey(other, 8453)]);
  selections.setSelectedCollaterals(baseCollateral);
  assert.equal(render().markets.length, 0);
  const mainnet = useMarketFilterPreferences.getState().selectedNetworks;
  const both = toggleSelection(mainnet, 8453);
  selections.setSelectedNetworks(both);
  assert.deepEqual(mainnet.values, [1]);
  assert.equal(render().assetCandidates.length, 3);
  selections.setSelectedLoanAssets(invertSelection(loan));
  assert.deepEqual(
    render().markets.map((m) => m.uniqueKey),
    [markets[3].uniqueKey],
  );
  selections.setSelectedCollaterals(invertSelection(baseCollateral));
  assert.deepEqual(
    render().markets.map((m) => m.uniqueKey),
    [markets[1].uniqueKey],
  );
  assert.equal(rates().length, 0);
  deferPageReads = false;
  render();
  assert.deepEqual(
    rates().map((query) => query.queryKey.slice(1, 3)),
    [[1, [getMarketRateEnrichmentKey(markets[1].uniqueKey, 1)]]],
  );
  selections.setSelectedNetworks(invertSelection(mainnet));
  assert.deepEqual(
    render().assetCandidates.map((m) => m.uniqueKey),
    [markets[3].uniqueKey],
  );
  assert.equal(render().markets.length, 0);
});

test('Markets keeps price failures out of the list banner and distinguishes a failed list refresh from a failed price refresh', async (t) => {
  const { useFilteredMarkets } = require('../src/hooks/useFilteredMarkets');
  const { client, render, query } = observe(t, useFilteredMarkets);
  render();
  const market = {
    ...marketHints[0].market,
    loanAsset: { address: userAddress, symbol: 'TEST', decimals: 6 },
    state: { supplyAssets: '1000000', supplyApy: 0.04 },
  };
  const registry = client.getQueryCache().find({ queryKey: ['markets'], exact: false });
  registry.setData({ markets: [market], robinhoodRows: [], tokenMetadataUnavailable: false });
  const updatedAt = registry.state.dataUpdatedAt;
  render();
  let listDown = true;
  let priceReads = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).includes('/markets/blue/tokens')) {
      priceReads++;
      return Response.json({
        data: [
          { chain_id: 1, address: userAddress, price: { usd: 2, timestamp: Math.floor(Date.now() / 1000) } },
          { chain_id: 8453, address: userAddress, price: { usd: 'broken' } },
        ],
      });
    }
    if (String(url).includes('/v4/campaigns')) return Response.json([]);
    if (JSON.parse(init.body).query.includes('EnvioMarketsPage')) {
      return listDown ? new Response(null, { status: 503 }) : Response.json({ data: { Market: [] } });
    }
    return Response.json({ data: { markets: { items: [], pageInfo: { countTotal: 0 } } } });
  });
  await query('tokenPrices').fetch();
  const partial = render();
  assert.deepEqual(partial.marketDataNotices, []);
  assert.deepEqual(partial.marketUpdate, { updatedAt, usingSavedData: false, priceError: true });
  assert.equal((await partial.refetch()).listUpdated, false);
  const saved = render();
  assert.deepEqual(saved.marketUpdate, { updatedAt, usingSavedData: true, priceError: true });
  assert.deepEqual(
    saved.marketDataNotices.map((notice) => notice.id),
    ['market-registry'],
  );
  listDown = false;
  assert.deepEqual(await saved.refetch(), { listUpdated: true, incomplete: [] });
  assert.equal(priceReads, 3);
  assert.equal(render().marketUpdate.usingSavedData, false);
});

test('manual Markets refresh still requests one fresh registry when an optional listing previously failed', async (t) => {
  const { useFilteredMarkets } = require('../src/hooks/useFilteredMarkets');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(() => client.clear());
  let refresh;
  function Probe() {
    refresh = useFilteredMarkets().refetch;
    return null;
  }
  const render = () =>
    renderToString(
      React.createElement(QueryClientProvider, { client }, React.createElement(CustomRpcProvider, null, React.createElement(Probe))),
    );
  render();
  let listingDown = true;
  let registryReads = 0;
  let listingReads = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).includes('/v0/blue/markets?')) {
      listingReads++;
      return listingDown ? new Response(null, { status: 503 }) : Response.json({ data: [], cursor: null });
    }
    if (String(url).includes('/v4/campaigns')) return Response.json([]);
    const query = JSON.parse(init.body).query;
    if (query.includes('EnvioMarketsPage')) {
      registryReads++;
      return Response.json({ data: { Market: [] } });
    }
    return Response.json({ data: { markets: { items: [], pageInfo: { countTotal: 0 } } } });
  });
  const listings = client.getQueryCache().find({ queryKey: ['morpho-market-metadata'], exact: false });
  await assert.rejects(listings.fetch());
  render();
  listingDown = false;
  await refresh();
  assert.equal(registryReads, 1);
  assert.equal(listingReads, 2);
});

test('detail refresh reloads only the active realized window and retains it during a provider failure', async (t) => {
  const {
    fetchRollingMarketWindowRates,
    marketWindowRatesKey,
    refreshMarketWindowRates,
    updateCachedMarketWindows,
    tableWindowSeed,
  } = require('../src/utils/market-rate-enrichment');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  const key = marketWindowRatesKey(8453, id);
  const week = 7 * 86400;
  const marketKey = `8453-${id}`;
  const otherKey = '8453-other';
  const batch = ['market-rate-enrichment', 8453, [marketKey, otherKey], null];
  const oldRates = { weeklySupplyApy: 0.0625, weeklyBorrowApy: 0.073 };
  client.setQueryData(
    batch,
    {
      enrichments: new Map([
        [marketKey, oldRates],
        [otherKey, oldRates],
      ]),
      morphoRateFailedChainIds: new Set(),
    },
    { updatedAt: 1000 },
  );
  const active = [...key, week, null];
  const inactive = [...key, 86400, null];
  const other = [...marketWindowRatesKey(1, id), week, null];
  const original = { supplyApy: 0.0625, borrowApy: 0.073 };
  assert.deepEqual(tableWindowSeed(client, 8453, id, week), { data: original, updatedAt: 1000 });
  assert.equal(tableWindowSeed(client, 1, id, week), undefined);
  assert.equal(tableWindowSeed(client, 8453, id, week, 'https://other-rpc.example'), undefined);
  for (const queryKey of [active, inactive, other]) client.setQueryData(queryKey, original);
  const market = { uniqueKey: id, morphoBlue: { chain: { id: 8453 } } };
  let failed = false;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/apy-averages')) return new Response(null, { status: 503 });
    assert.deepEqual(JSON.parse(init.body).variables.where.selector_in, [{ chainId: 8453, marketId: id }]);
    if (failed) return new Response(null, { status: 503 });
    return Response.json({
      data: {
        markets: { items: [{ uniqueKey: id, state: { weeklySupplyApy: 0.0925, weeklyBorrowApy: 0.073 } }], pageInfo: { countTotal: 1 } },
      },
    });
  });
  const unsubscribe = new QueryObserver(client, {
    queryKey: active,
    queryFn: ({ signal }) => fetchRollingMarketWindowRates(client, market, week, {}, signal),
  }).subscribe(() => {});
  t.after(() => {
    unsubscribe();
    client.clear();
  });
  await refreshMarketWindowRates(client, 8453, id.toUpperCase());
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(client.getQueryData(active).supplyApy, 0.0925);
  assert.equal(client.getQueryState(inactive).isInvalidated, true);
  assert.equal(client.getQueryState(other).isInvalidated, false);
  assert.equal(client.getQueryData(batch).enrichments.get(marketKey).weeklySupplyApy, 0.0925);
  assert.equal(client.getQueryData(batch).enrichments.get(otherKey), oldRates);
  assert.equal(client.getQueryState(batch).dataUpdatedAt, 1000);
  failed = true;
  await assert.rejects(refreshMarketWindowRates(client, 8453, id), /Historical rates unavailable/);
  assert.equal(fetch.mock.callCount(), 5);
  assert.equal(client.getQueryData(active).supplyApy, 0.0925);
  updateCachedMarketWindows(client, 8453, undefined, new Map([[marketKey, oldRates]]));
  assert.equal(client.getQueryData(active).supplyApy, 0.0625);
  assert.equal(fetch.mock.callCount(), 5);
});

test('one Monarch snapshot supplies all chains and detail, with missing markets batched and null history preserved', async (t) => {
  const { fetchRollingMarketWindowRates } = require('../src/utils/market-rate-enrichment');
  const client = new QueryClient();
  t.after(() => client.clear());
  const id = `0x${'a'.repeat(64)}`;
  const other = `0x${'b'.repeat(64)}`;
  const missing = `0x${'c'.repeat(64)}`;
  const market = (chainId, uniqueKey = id) => ({ uniqueKey, morphoBlue: { chain: { id: chainId } } });
  const rates = { '6h': 0.032, '24h': 0, '7d': 0.055, '30d': null };
  const row = (chainId, marketId = id) => ({
    chainId,
    marketId,
    updatedAt: Date.now(),
    supplyApy: rates,
    borrowApy: { ...rates, '7d': chainId === 1 ? 0.067 : 0.083 },
  });
  const fetched = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/v1/markets/apy-averages'))
      return Response.json({
        markets: [
          row(1),
          row(8453),
          { ...row(1, other), updatedAt: Date.now() - 7200000 },
          { ...row(1, missing), supplyApy: { '7d': -2 } },
        ],
      });
    const { where } = JSON.parse(init.body).variables;
    assert.deepEqual(where.selector_in, [
      { chainId: 1, marketId: other },
      { chainId: 1, marketId: missing },
    ]);
    const items = [other, missing].map((uniqueKey) => ({ uniqueKey, state: { weeklySupplyApy: 0.02 } }));
    return Response.json({ data: { markets: { items, pageInfo: { countTotal: 2 } } } });
  });
  const [table, base, detail] = await Promise.all([
    fetchMarketRateEnrichmentWithStatus([market(1), market(1, other), market(1, missing)], {}, undefined, client),
    fetchMarketRateEnrichmentWithStatus([market(8453)], {}, undefined, client),
    fetchRollingMarketWindowRates(client, market(8453), 7 * 86400, {}),
  ]);
  assert.equal(fetched.mock.callCount(), 2);
  assert.equal(table.enrichments.get(getMarketRateEnrichmentKey(other, 1)).weeklySupplyApy, 0.02);
  const first = table.enrichments.get(getMarketRateEnrichmentKey(id, 1));
  assert.equal(first.weeklyBorrowApy, 0.067);
  assert.equal(first.dailySupplyApy, 0);
  assert.equal(first.monthlySupplyApy, null);
  assert.equal(base.enrichments.get(getMarketRateEnrichmentKey(id, 8453)).weeklyBorrowApy, 0.083);
  assert.deepEqual(detail, { supplyApy: 0.055, borrowApy: 0.083 });
});

test('a single missing market falls back to the matching Morpho REST averages', async (t) => {
  const { fetchRollingMarketWindowRates } = require('../src/utils/market-rate-enrichment');
  const client = new QueryClient();
  t.after(() => client.clear());
  const marketId = `0x${'8'.repeat(64)}`;
  const market = { uniqueKey: marketId, morphoBlue: { chain: { id: 8453 } } };
  const rates = { '6h': 0.01, '24h': 0.02, '7d': 0.03, '30d': 0.04 };
  const calls = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/v1/markets/apy-averages')) return new Response(null, { status: 503 });
    assert.ok(url.endsWith(`/v0/blue/markets/8453:${marketId}/apy-averages`));
    return Response.json({ data: { chain_id: 8453, market_id: marketId, supply_apy_averages: rates, borrow_apy_averages: rates } });
  });
  assert.deepEqual(await fetchRollingMarketWindowRates(client, market, 86400, {}), { supplyApy: 0.02, borrowApy: 0.02 });
  assert.equal(calls.mock.callCount(), 2);
});

test('market pages disable background refresh for the registry, rewards, listings and token catalog only on those routes', (t) => {
  const { PathnameContext } = require('next/dist/shared/lib/hooks-client-context.shared-runtime');
  const { useMarketsQuery } = require('../src/hooks/queries/useMarketsQuery');
  const { useMerklCampaignsQuery } = require('../src/hooks/queries/useMerklCampaignsQuery');
  const { useMorphoWhitelistStatusQuery } = require('../src/hooks/queries/useMorphoWhitelistStatusQuery');
  function Probe() {
    useMarketsQuery();
    useMorphoWhitelistStatusQuery();
    useMerklCampaignsQuery();
    return null;
  }
  for (const path of ['/markets', '/market/8453/0xabc', '/positions']) {
    const client = new QueryClient();
    t.after(() => client.clear());
    renderToString(
      React.createElement(
        PathnameContext.Provider,
        { value: path },
        React.createElement(QueryClientProvider, { client }, React.createElement(CustomRpcProvider, null, React.createElement(Probe))),
      ),
    );
    for (const key of ['markets', 'morpho-market-metadata', 'tokens', 'merkl-campaigns']) {
      const query = client.getQueryCache().find({ queryKey: [key], exact: false });
      assert.ok(query, key);
      if (path === '/positions') assert.ok(query.options.refetchInterval, key);
      else {
        assert.equal(query.options.refetchInterval, false, key);
        assert.equal(query.options.refetchOnWindowFocus, false, key);
        assert.equal(query.options.refetchOnReconnect, false, key);
      }
    }
  }
});

'use strict';
// Run with: node --test scripts/test-oracle-metadata-cache.cjs
require('tsx/cjs');
for (const extension of ['.png', '.svg', '.webp']) {
  require.extensions[extension] = (module) => {
    // biome-ignore lint/suspicious/noExportsInTest: Image stub for transitive Next.js imports.
    module.exports = { src: '' };
  };
}
process.env.NEXT_PUBLIC_ORACLE_GIST_BASE_URL = 'https://metadata.example';
const assert = require('node:assert/strict');
const { test, mock, afterEach } = require('node:test');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { QueryClient, QueryClientProvider, QueryObserver } = require('@tanstack/react-query');
const { useOracleMetadata, useAllOracleMetadata } = require('../src/hooks/useOracleMetadata');

globalThis.React = React;
const { OracleTypeInfo } = require('../src/features/markets/components/oracle/MarketOracle/OracleTypeInfo');
const oracleAddress = '0x1111111111111111111111111111111111111111';
const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });

afterEach(() => {
  mock.restoreAll();
  client.clear();
});

function render(component) {
  return renderToString(React.createElement(QueryClientProvider, { client }, component));
}

async function refreshOracle() {
  let result;
  function Probe() {
    result = useOracleMetadata(1);
    return null;
  }
  render(React.createElement(Probe));
  await client
    .getQueryCache()
    .find({ queryKey: ['persisted-api-response'], exact: false })
    .fetch();
  render(React.createElement(Probe));
  await result.refetch();
  render(React.createElement(Probe));
  return result;
}

test('a failed refresh keeps the last known oracle classification', async () => {
  const request = mock.method(globalThis, 'fetch', async () =>
    Response.json({ oracles: [{ address: oracleAddress, chainId: 1, type: 'standard', data: {} }] }),
  );
  await refreshOracle();
  request.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  const result = await refreshOracle();
  assert.equal(result.isRefetchError, true);
  assert.equal(result.data[oracleAddress].type, 'standard');
});

test('oracle reads keep valid rows and preserve them if the next file has no usable rows or the wrong chain', async () => {
  const good = { address: oracleAddress, chainId: 1, type: 'standard', data: {} };
  const invalid = [null, { ...good, address: 42 }, { ...good, chainId: 8453, type: 'custom' }];
  const request = mock.method(globalThis, 'fetch', async () => Response.json({ chainId: 1, oracles: [good, ...invalid] }));
  const partial = await refreshOracle();
  assert.equal(partial.isSuccess, true);
  assert.deepEqual(Object.keys(partial.data), [oracleAddress]);
  assert.equal(partial.data[oracleAddress].type, 'standard');
  for (const payload of [{ oracles: invalid }, { chainId: 8453, oracles: [good] }, { oracles: null }]) {
    request.mock.mockImplementation(async () => Response.json(payload));
    const failed = await refreshOracle();
    assert.equal(failed.isRefetchError, true);
    assert.equal(failed.data[oracleAddress].type, 'standard');
  }
});

test('failed guard checks stay settled across row mounts and can be retried without reloading healthy chains', async () => {
  let failed = true;
  const reads = [];
  mock.method(globalThis, 'fetch', async (url) => {
    const chainId = Number(url.match(/oracles\.(\d+)\.json/)[1]);
    reads.push(chainId);
    if (failed && chainId === 1) return new Response(null, { status: 503 });
    return Response.json({ chainId, oracles: [{ address: oracleAddress, chainId, type: 'standard', data: {} }] });
  });
  let status;
  function Guards() {
    status = useAllOracleMetadata();
    return null;
  }
  const paint = () => render(React.createElement(Guards));
  paint();
  await Promise.all(
    client
      .getQueryCache()
      .findAll({ queryKey: ['persisted-api-response'] })
      .map((query) => query.fetch()),
  );
  paint();
  const chain = (id) => client.getQueryCache().find({ queryKey: ['oracle-metadata', 'https://metadata.example', id] });
  await assert.rejects(chain(1).fetch(), /503/);
  await chain(8453).fetch();
  paint();
  const observer = new QueryObserver(client, { ...chain(1).options, retryOnMount: true });
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(observer.getCurrentResult().isFetching, false);
    assert.equal(status.isError, true);
    assert.ok(status.data[`8453-${oracleAddress}`]);
    failed = false;
    await status.retryFailed();
    paint();
    assert.deepEqual(reads, [1, 8453, 1]);
    assert.ok(status.data[`1-${oracleAddress}`]);
    assert.equal(status.retryFailed, undefined);
  } finally {
    unsubscribe();
  }
});

test('market details distinguish loading and unavailable metadata from a custom oracle', async () => {
  const info = React.createElement(OracleTypeInfo, { chainId: 1, oracleAddress, showCustom: true });
  const loading = render(info);
  assert.match(loading, /Loading oracle/);
  assert.doesNotMatch(loading, /Custom Oracle|custom oracle implementation/);
  mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await refreshOracle();
  const unavailable = render(info);
  assert.match(unavailable, /Oracle metadata unavailable/);
  assert.doesNotMatch(unavailable, /Custom Oracle|custom oracle implementation/);
});

test('an expanded row keeps market state, navigation and warnings visible while the oracle loads', () => {
  const { ExpandedMarketDetail } = require('../src/features/markets/components/table/market-row-detail');
  const market = {
    uniqueKey: `0x${'ab'.repeat(32)}`,
    morphoBlue: { chain: { id: 1 } },
    loanAsset: { symbol: 'USDC' },
    collateralAsset: { symbol: 'cbBTC' },
    oracleAddress,
    warnings: [{ type: 'hardcoded_oracle_feed' }],
    state: { liquidityAssets: '0', utilization: 1.12 },
  };
  const html = render(React.createElement(ExpandedMarketDetail, { market }));
  assert.match(html, /Loading oracle/);
  const stateLink = html.match(/<h3[^>]*><a[^>]*>Market state</);
  assert.ok(stateLink?.[0].includes(`href="/market/1/${market.uniqueKey}"`));
  assert.doesNotMatch(html, />Open market</);
  // The oracle warning and utilization alert each have their own severity panel.
  assert.match(html, /<div class="[^"]*\bbg-yellow-100\b[^"]*"/);
  assert.match(html, /<div class="[^"]*\bbg-red-100\b[^"]*"/);
  assert.match(html, /borrowed assets exceed supplied assets/);
});

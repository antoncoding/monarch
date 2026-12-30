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
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { useOracleMetadata } = require('../src/hooks/useOracleMetadata');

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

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

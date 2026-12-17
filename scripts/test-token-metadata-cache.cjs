'use strict';
require('tsx/cjs');
for (const extension of ['.png', '.svg', '.webp', '.jpg']) {
  require.extensions[extension] = (module) => {
    // biome-ignore lint/suspicious/noExportsInTest: Image stub for transitive token list imports.
    module.exports = { src: '/test-image.png' };
  };
}
process.env.NEXT_PUBLIC_DATA_API_BASE_URL = 'https://data.example';
process.env.NEXT_PUBLIC_MONARCH_API_NEW = 'https://monarch.example';

const assert = require('node:assert/strict');
const { afterEach, beforeEach, mock, test } = require('node:test');
const {
  fetchMonarchMarket,
  fetchMonarchMarkets,
  fetchMonarchMarketsByIds,
  mapNewlyRecognizedMarkets,
} = require('../src/data-sources/monarch-api/markets');
const { fetchRobinhoodStockTokens } = require('../src/data-sources/robinhood-api/assets');
const { findToken } = require('../src/utils/tokens');
const { fetchMorphoMarketsByIds } = require('../src/data-sources/morpho-api/market');
const { clearPersistedApiResponses } = require('../src/utils/persistedApiResponseCache');
const { resolveTokenInfos, TokenMetadataUnavailableError } = require('../src/utils/tokenMetadata');
const { UNRECOGNIZED_COLLATERAL, UNRECOGNIZED_LOAN } = require('../src/utils/warnings');

const disk = new Map();
let storageUnavailable = false;

function request(result) {
  const pending = { result };
  queueMicrotask(() => pending.onsuccess?.());
  return pending;
}

const database = {
  close() {},
  transaction() {
    if (storageUnavailable) throw new Error('IndexedDB unavailable');

    const transaction = {
      objectStore: () => ({
        get: (key) => request(structuredClone(disk.get(key))),
        put: (entry) => request(disk.set(entry.key, structuredClone(entry))),
        clear: () => request(disk.clear()),
      }),
    };
    setImmediate(() => transaction.oncomplete?.());
    return transaction;
  },
};
global.window = { indexedDB: { open: () => request(database) } };

const address = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const mainnet = { chainId: 1, address };
const base = { chainId: 8453, address };
const tokenKey = ({ address: tokenAddress, chainId }) => `${tokenAddress}-${chainId}`;
const responseKey = ({ address: tokenAddress, chainId }) => `${chainId}:${tokenAddress}`;
const metadata = ({ address: tokenAddress, chainId }) => ({
  token: { id: tokenAddress, address: tokenAddress, name: 'Test Token', symbol: `T${chainId}`, decimals: 6 },
  isRecognized: false,
});
const tokensResponse = (tokens) =>
  Response.json({ tokens: Object.fromEntries(tokens.map((token) => [responseKey(token), metadata(token)])) });
const metadataWithoutDecimals = (token) => ({ ...metadata(token), token: { ...metadata(token).token, decimals: undefined } });

const marketRow = ({ chainId, address: collateralToken }) => ({
  chainId,
  marketId: `0x${chainId.toString(16).padStart(64, '0')}`,
  loanToken: chainId === 1 ? '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' : '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  collateralToken,
  oracle: '0x1111111111111111111111111111111111111111',
  irm: '0x2222222222222222222222222222222222222222',
  lltv: '860000000000000000',
  totalSupplyAssets: '10000',
  totalBorrowAssets: '5000',
  totalSupplyShares: '10000000',
  totalBorrowShares: '5000000',
  collateralAssets: '10000',
  lastUpdate: '1750000000',
  fee: '0',
  rateAtTarget: '0',
});

const mockMarketRegistry = (rows, getTokenResponse) =>
  mock.method(globalThis, 'fetch', (url) =>
    url === 'https://monarch.example' ? Response.json({ data: { Market: rows } }) : getTokenResponse(),
  );

beforeEach(async () => {
  storageUnavailable = false;
  await clearPersistedApiResponses();
});
afterEach(() => mock.restoreAll());

test('only fetches missing tokens and shares persisted entries across different batches', async () => {
  const requests = [];
  mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(url, 'https://data.example/v1/tokens/metadata');
    assert.equal(init.method, 'POST');
    const { tokens } = JSON.parse(init.body);
    requests.push(tokens);
    return tokensResponse(tokens);
  });

  await resolveTokenInfos([mainnet]);
  const mixed = await resolveTokenInfos([base, { ...mainnet, address: `0x${address.slice(2).toUpperCase()}` }]);
  assert.deepEqual(mixed.tokenInfos.get(tokenKey(mainnet)), metadata(mainnet));
  assert.deepEqual(mixed.tokenInfos.get(tokenKey(base)), metadata(base));
  assert.equal(mixed.unavailableTokenKeys.size, 0);
  assert.deepEqual(requests, [[mainnet], [base]]);
});

test('expired entries keep last-good data without extending TTL after unsuccessful refreshes', async () => {
  const dayMs = 24 * 60 * 60 * 1000;
  const time = mock.method(Date, 'now', () => 1);
  const fetch = mock.method(globalThis, 'fetch', () => tokensResponse([mainnet]));
  await resolveTokenInfos([mainnet]);

  time.mock.mockImplementation(() => 1 + 3 * dayMs);
  assert.deepEqual((await resolveTokenInfos([mainnet])).tokenInfos.get(tokenKey(mainnet)), metadata(mainnet));
  assert.equal(fetch.mock.callCount(), 1);

  time.mock.mockImplementation(() => 1 + 7 * dayMs);
  for (const response of [new Response(null, { status: 503 }), Response.json({ tokens: null })]) {
    fetch.mock.mockImplementation(() => response);
    const degraded = await resolveTokenInfos([mainnet]);
    assert.deepEqual(degraded.tokenInfos.get(tokenKey(mainnet)), metadata(mainnet));
    assert.deepEqual([...degraded.unavailableTokenKeys], [tokenKey(mainnet)]);
  }
  assert.equal(fetch.mock.callCount(), 3);

  const updated = { ...metadata(mainnet), token: { ...metadata(mainnet).token, symbol: 'NEW' } };
  fetch.mock.mockImplementation(() => Response.json({ tokens: { [responseKey(mainnet)]: updated } }));
  assert.deepEqual((await resolveTokenInfos([mainnet])).tokenInfos.get(tokenKey(mainnet)), updated);
  assert.deepEqual((await resolveTokenInfos([mainnet])).tokenInfos.get(tokenKey(mainnet)), updated);
  assert.equal(fetch.mock.callCount(), 4);
});

test('a raw record without decimals is unavailable while valid metadata on another chain is cached', async () => {
  const fetch = mock.method(globalThis, 'fetch', () =>
    Response.json({ tokens: { [responseKey(mainnet)]: metadata(mainnet), [responseKey(base)]: metadataWithoutDecimals(base) } }),
  );
  const partial = await resolveTokenInfos([mainnet, base]);
  assert.deepEqual([...partial.tokenInfos], [[tokenKey(mainnet), metadata(mainnet)]]);
  assert.deepEqual([...partial.unavailableTokenKeys], [tokenKey(base)]);

  fetch.mock.mockImplementation((_url, init) => {
    assert.deepEqual(JSON.parse(init.body).tokens, [base]);
    return tokensResponse([base]);
  });
  assert.deepEqual((await resolveTokenInfos([mainnet, base])).tokenInfos.get(tokenKey(base)), metadata(base));
  assert.equal(disk.size, 2);
});

test('a rejected batch reports its token keys while a successful batch on another chain is retained', async () => {
  const firstBatch = [
    mainnet,
    ...Array.from({ length: 199 }, (_, index) => ({ chainId: 1, address: `0x${(index + 256).toString(16).padStart(40, 'c')}` })),
  ];
  mock.method(globalThis, 'fetch', (_url, init) => {
    const { tokens } = JSON.parse(init.body);
    return tokens[0].chainId === 1 ? tokensResponse([mainnet]) : new Response(null, { status: 503 });
  });

  const { tokenInfos, unavailableTokenKeys } = await resolveTokenInfos([...firstBatch, base]);
  assert.deepEqual([...tokenInfos], [[tokenKey(mainnet), metadata(mainnet)]]);
  assert.deepEqual([...unavailableTokenKeys], [tokenKey(base)]);
});

test('a cold malformed response rejects at the market fetcher while a valid sparse response can be empty', async () => {
  let tokenResponse = () => Response.json({ tokens: { [responseKey(mainnet)]: metadataWithoutDecimals(mainnet) } });
  const row = marketRow(mainnet);
  mockMarketRegistry([row], () => tokenResponse());
  await assert.rejects(fetchMonarchMarkets(), TokenMetadataUnavailableError);
  await assert.rejects(fetchMonarchMarket(row.marketId, mainnet.chainId), TokenMetadataUnavailableError);
  assert.equal(disk.size, 0);

  tokenResponse = () => Response.json({ tokens: {} });
  assert.deepEqual(await fetchMonarchMarkets(), { markets: [], robinhoodRows: [], tokenMetadataUnavailable: false });
  assert.equal(await fetchMonarchMarket(row.marketId, mainnet.chainId), null);
});

test('the registry preserves valid markets and recovers a previous market when its token lookup fails', async () => {
  let tokenResponse = () => tokensResponse([mainnet, base]);
  const rows = [marketRow(mainnet), marketRow(base)];
  mockMarketRegistry(rows, () => tokenResponse());
  const complete = await fetchMonarchMarkets();
  assert.equal(complete.markets.length, 2);

  // Simulate an existing market cache with no individual token records.
  await clearPersistedApiResponses();
  tokenResponse = () => Response.json({ tokens: { [responseKey(mainnet)]: metadata(mainnet), [responseKey(base)]: null } });
  const degraded = await fetchMonarchMarkets(undefined, {}, { previousMarkets: complete.markets });
  assert.equal(degraded.tokenMetadataUnavailable, true);
  assert.equal(degraded.markets[1], complete.markets[1]);
  assert.equal(degraded.markets[0].uniqueKey, rows[0].marketId);
  assert.equal(disk.size, 1);

  const coldPartial = await fetchMonarchMarkets();
  assert.equal(coldPartial.tokenMetadataUnavailable, true);
  assert.deepEqual(
    coldPartial.markets.map((market) => market.uniqueKey),
    [rows[0].marketId],
  );

  tokenResponse = () => tokensResponse([mainnet]);
  const sparse = await fetchMonarchMarkets(undefined, {}, { previousMarkets: complete.markets });
  assert.equal(sparse.tokenMetadataUnavailable, false);
  assert.deepEqual(
    sparse.markets.map((market) => market.uniqueKey),
    [rows[0].marketId],
  );
});

test('the opt-out skips the network and the live lookup works without IndexedDB', async () => {
  const fetch = mock.method(globalThis, 'fetch', () => tokensResponse([mainnet]));
  assert.equal((await resolveTokenInfos([mainnet], {}, { resolveUnknownTokens: false })).tokenInfos.size, 0);
  assert.equal(fetch.mock.callCount(), 0);

  storageUnavailable = true;
  const results = await Promise.all(Array.from({ length: 5 }, () => resolveTokenInfos([mainnet])));
  for (const result of results) assert.deepEqual(result.tokenInfos.get(tokenKey(mainnet)), metadata(mainnet));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(disk.size, 0);
});

const stockChainId = 4663;
const stock = {
  tokenSymbol: 'NVDA',
  tokenDecimals: 18,
  logoUrl: 'https://cdn.robinhood.com/ncw_assets/logos/nvda.png',
  status: 'ASSET_STATUS_ACTIVE',
  deployments: [{ chainId: stockChainId, contractAddress: `0x${address.slice(2).toUpperCase()}` }],
};

test('Robinhood assets use the public feed and select active canonical deployments by chain and address', async () => {
  const otherAddress = '0x1111111111111111111111111111111111111111';
  mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(url, 'https://api.robinhood.com/rhj/assets');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.headers, undefined);
    return Response.json({
      assets: [
        { ...stock, deployments: [{ chainId: 1, contractAddress: otherAddress }, ...stock.deployments] },
        { ...stock, tokenSymbol: 'duplicate' },
        { ...stock, status: 'ASSET_STATUS_INACTIVE', deployments: [{ chainId: stockChainId, contractAddress: otherAddress }] },
      ],
    });
  });
  assert.deepEqual(await fetchRobinhoodStockTokens(), [{ address, symbol: 'NVDA', decimals: 18, logoUrl: stock.logoUrl }]);
});

test('Robinhood rejects empty and malformed catalogs before they can replace cached tokens', async () => {
  const fetch = mock.method(globalThis, 'fetch');
  for (const response of [
    new Response(null, { status: 429 }),
    new Response('bad json'),
    Response.json({ assets: [] }),
    Response.json({ assets: [{ ...stock, deployments: [{ chainId: 1, contractAddress: address }] }] }),
    Response.json({ assets: null }),
    Response.json({ assets: [{}] }),
    Response.json({ assets: [stock, { ...stock, tokenDecimals: undefined }] }),
  ]) {
    fetch.mock.mockImplementation(() => response);
    await assert.rejects(fetchRobinhoodStockTokens);
  }
  fetch.mock.mockImplementation(() => Promise.reject(new DOMException('Timed out', 'TimeoutError')));
  await assert.rejects(fetchRobinhoodStockTokens, { name: 'TimeoutError' });
});

test('late stock metadata adds only its recognized markets using existing registry rows', async () => {
  const standardMarket = marketRow({ chainId: 1, address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' });
  const stockMarket = {
    ...marketRow({ chainId: stockChainId, address }),
    loanToken: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
    // Identical identifiers on separate chains are distinct markets.
    marketId: standardMarket.marketId,
  };
  const sameAddressOtherChain = marketRow(base);
  const duplicateStockMarket = { ...stockMarket, marketId: stockMarket.marketId.slice(2).toUpperCase() };
  const fetch = mockMarketRegistry([standardMarket, stockMarket, duplicateStockMarket, sameAddressOtherChain], () =>
    assert.fail('Unexpected metadata request'),
  );
  const { markets, robinhoodRows } = await fetchMonarchMarkets(undefined, {}, { resolveUnknownTokens: false });
  assert.equal(markets.length, 1);
  assert.deepEqual(robinhoodRows, [stockMarket, duplicateStockMarket]);
  assert.equal(mapNewlyRecognizedMarkets(robinhoodRows, markets, findToken), markets);
  const recognized = mapNewlyRecognizedMarkets(robinhoodRows, markets, (tokenAddress, chainId) =>
    chainId === stockChainId && tokenAddress === address ? { symbol: 'NVDA', decimals: 18 } : findToken(tokenAddress, chainId),
  );
  assert.equal(recognized.length, 2);
  assert.equal(recognized[0], markets[0]);
  assert.equal(recognized[1].collateralAsset.symbol, 'NVDA');
  assert.equal(recognized[1].warnings.length, 0);
  assert.equal(mapNewlyRecognizedMarkets(robinhoodRows, recognized, findToken), recognized);
  assert.equal(fetch.mock.callCount(), 1);
});

test('late stock metadata updates an existing market and keeps its state and other warnings', async () => {
  const row = {
    ...marketRow({ chainId: stockChainId, address }),
    loanToken: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  };
  const fetch = mockMarketRegistry([row], () =>
    tokensResponse([
      { address, chainId: stockChainId },
      { address: row.loanToken, chainId: stockChainId },
    ]),
  );
  const {
    markets: [market],
    robinhoodRows,
  } = await fetchMonarchMarkets();
  assert.deepEqual(market.warnings, [UNRECOGNIZED_LOAN, UNRECOGNIZED_COLLATERAL]);
  const oracleWarning = { type: 'hardcoded_oracle', level: 'warning', __typename: 'MarketWarning_HardcodedOracle' };
  const existing = { ...market, warnings: [...market.warnings, oracleWarning] };
  const [recognized] = mapNewlyRecognizedMarkets(robinhoodRows, [existing], (tokenAddress, chainId) =>
    chainId === stockChainId && tokenAddress === address ? { symbol: 'NVDA', decimals: 18 } : undefined,
  );

  assert.deepEqual(recognized.collateralAsset, { id: address, address, name: 'NVDA', symbol: 'NVDA', decimals: 18 });
  assert.equal(recognized.loanAsset, existing.loanAsset);
  assert.equal(recognized.state, existing.state);
  assert.deepEqual(recognized.warnings, [UNRECOGNIZED_LOAN, oracleWarning]);
  assert.equal(existing.warnings.length, 3);
  assert.equal(fetch.mock.callCount(), 2);
});

test('only explicitly listed deployments extend the registry and existing metadata takes precedence', async () => {
  const { addListedTokens, fetchListedTokens } = require('../src/data-sources/monarch-api/listed-tokens');
  const raw = { chainId: 8453, address, symbol: 'NEW', decimals: 6, logoURI: null, isMorphoListed: true };
  const sameAddress = { symbol: 'LOCAL', networks: [{ chain: { id: 1 }, address }] };
  const fetch = mock.method(globalThis, 'fetch', (url) => {
    assert.equal(url, 'https://data.example/v1/tokens/listed');
    return Response.json({
      updatedAt: 123,
      tokens: [
        raw,
        { ...raw, chainId: 1 },
        { ...raw },
        { ...raw, chainId: 10, isMorphoListed: false },
        { ...raw, chainId: 424242 },
        { ...raw, address: require('../src/utils/tokens').blacklistTokens[0] },
        { ...raw, decimals: null },
      ],
    });
  });
  const catalog = await fetchListedTokens();
  const merged = addListedTokens([sameAddress], catalog);
  assert.equal(merged.length, 2);
  assert.equal(merged[0], sameAddress);
  assert.equal(merged[1].source, 'morpho');
  const { tokenInfos } = await resolveTokenInfos([base], {}, { trustedTokens: merged, resolveUnknownTokens: false });
  assert.equal(tokenInfos.get(tokenKey(base)).isRecognized, true);
  assert.equal(fetch.mock.callCount(), 1);

  fetch.mock.mockImplementation(() => Response.json({ updatedAt: 456, tokens: [] }));
  assert.deepEqual(addListedTokens([sameAddress], await fetchListedTokens()), [sameAddress]);
  fetch.mock.mockImplementation(() => Response.json({ tokens: null }));
  await assert.rejects(fetchListedTokens());
  fetch.mock.mockImplementation(() => new Response(null, { status: 503 }));
  await assert.rejects(fetchListedTokens(), /503/);
});

test('a listed catalog survives reload and upstream failure, then a successful delisting replaces it', async () => {
  const React = require('react');
  const { renderToString } = require('react-dom/server');
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
  const { useListedTokensQuery } = require('../src/hooks/queries/useListedTokensQuery');
  const catalog = { updatedAt: 100, tokens: [{ ...base, symbol: 'NEW', decimals: 6, logoURI: null, isMorphoListed: true }] };
  const fetch = mock.method(globalThis, 'fetch', () => Response.json(catalog));
  const hydrate = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const Probe = () => {
      useListedTokensQuery(false);
      return null;
    };
    const render = () => renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
    render();
    await client
      .getQueryCache()
      .find({ queryKey: ['persisted-api-response'], exact: false })
      .fetch();
    render();
    return { client, query: client.getQueryCache().find({ queryKey: ['morpho-listed-tokens', true], exact: false }) };
  };

  const initial = await hydrate();
  await initial.query.fetch();
  await new Promise((resolve) => setImmediate(resolve));
  initial.client.clear();
  const reloaded = await hydrate();
  try {
    assert.deepEqual(reloaded.query.state.data, catalog);
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.mockImplementation(() => new Response(null, { status: 503 }));
    await assert.rejects(reloaded.query.fetch());
    assert.deepEqual(reloaded.query.state.data, catalog);
    const empty = { updatedAt: 200, tokens: [] };
    fetch.mock.mockImplementation(() => Response.json(empty));
    await reloaded.query.fetch();
    assert.deepEqual(reloaded.query.state.data, empty);
  } finally {
    reloaded.client.clear();
  }
});

test('position market batches use exact chain/address IDs and resolve shared tokens together', async () => {
  const first = marketRow(mainnet);
  const second = { ...marketRow(base), marketId: first.marketId };
  let marketCalls = 0;
  let tokenCalls = 0;
  mock.method(globalThis, 'fetch', (url, init) => {
    if (url === 'https://monarch.example') {
      marketCalls++;
      const { variables } = JSON.parse(init.body);
      assert.deepEqual(variables.ids, [`1_${first.marketId}`, `8453_${first.marketId}`]);
      return Response.json({ data: { Market: [first, second] } });
    }
    tokenCalls++;
    return tokensResponse([mainnet, base]);
  });
  const markets = await fetchMonarchMarketsByIds([
    { chainId: 1, marketUniqueKey: first.marketId.toUpperCase() },
    { chainId: 8453, marketUniqueKey: second.marketId },
    { chainId: 1, marketUniqueKey: first.marketId },
  ]);
  assert.deepEqual(
    markets.map((m) => m.morphoBlue.chain.id),
    [1, 8453],
  );
  assert.equal(marketCalls, 1);
  assert.equal(tokenCalls, 1);
});

test('position market batching respects the observed indexer cap of 1000 rows', async () => {
  const sizes = [];
  mock.method(globalThis, 'fetch', (_, init) => {
    const { variables } = JSON.parse(init.body);
    sizes.push(variables.ids.length);
    assert.equal(variables.limit, 1000);
    return Response.json({ data: { Market: [] } });
  });
  const keys = Array.from({ length: 1001 }, (_, i) => ({ chainId: 1, marketUniqueKey: `0x${i.toString(16).padStart(64, '0')}` }));
  assert.deepEqual(await fetchMonarchMarketsByIds(keys), []);
  assert.deepEqual(sizes, [1000, 1]);
});

test('malformed Monarch market envelopes are unavailable rather than empty batches', async () => {
  const fetch = mock.method(globalThis, 'fetch', () => Response.json({ data: {} }));
  await assert.rejects(fetchMonarchMarketsByIds([{ chainId: 1, marketUniqueKey: '0x123' }]), /unavailable/);
  fetch.mock.mockImplementation(() => Response.json({ data: { Market: [] } }));
  assert.deepEqual(await fetchMonarchMarketsByIds([{ chainId: 1, marketUniqueKey: '0x123' }]), []);
});

test('targeted Morpho fallback distinguishes absent, malformed and mixed-error responses', async () => {
  const keys = [{ chainId: 1, marketUniqueKey: marketRow(mainnet).marketId }];
  const fetch = mock.method(globalThis, 'fetch', () => Response.json({ data: null, errors: [{ status: 'NOT_FOUND' }] }));
  assert.deepEqual(await fetchMorphoMarketsByIds(keys), []);
  fetch.mock.mockImplementation(() => Response.json({ data: { markets: { items: null } } }));
  await assert.rejects(fetchMorphoMarketsByIds(keys), /unavailable/);
  fetch.mock.mockImplementation(() =>
    Response.json({ data: { markets: { items: [] } }, errors: [{ status: 'NOT_FOUND' }, { status: 'INTERNAL_SERVER_ERROR' }] }),
  );
  await assert.rejects(fetchMorphoMarketsByIds(keys), /GraphQL/);
});

const manyTokens = Array.from({ length: 450 }, (_, i) => ({ chainId: 1, address: `0x${(i + 4096).toString(16).padStart(40, 'd')}` }));

test('a cold catalog uses cached GET rows and posts only misses in bounded, non-overlapping batches', async () => {
  const requests = [];
  let active = 0;
  let peak = 0;
  const fetch = mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://data.example/v1/tokens/metadata');
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    if (!init.body) {
      assert.equal(requests.length, 0);
      const first = manyTokens[0];
      return Response.json({
        tokens: {
          [responseKey(first)]: metadata(first),
          [responseKey(base)]: metadata(base),
          [responseKey(manyTokens[1])]: metadataWithoutDecimals(manyTokens[1]),
        },
      });
    }
    const batch = JSON.parse(init.body).tokens;
    requests.push(batch);
    return tokensResponse(batch);
  });
  const result = await resolveTokenInfos(manyTokens);
  assert.equal(result.tokenInfos.size, 450);
  assert.equal(result.unavailableTokenKeys.size, 0);
  assert.deepEqual(
    requests.map((batch) => batch.length),
    [200, 200, 49],
  );
  assert.deepEqual(requests.flat(), manyTokens.slice(1));
  assert.equal(peak, 1);
  await resolveTokenInfos(manyTokens);
  assert.equal(fetch.mock.callCount(), 4);
});

test('overlapping consumers share cache fills and sparse results expire before successful records', async () => {
  const time = mock.method(Date, 'now', () => 1000);
  const fetch = mock.method(globalThis, 'fetch', () => tokensResponse([mainnet]));
  const results = await Promise.all(Array.from({ length: 5 }, () => resolveTokenInfos([mainnet, base])));
  assert.equal(fetch.mock.callCount(), 1);
  for (const result of results) {
    assert.deepEqual([...result.tokenInfos.keys()], [tokenKey(mainnet)]);
    assert.equal(result.unavailableTokenKeys.size, 0);
  }
  time.mock.mockImplementation(() => 1000 + 6 * 60_000);
  await resolveTokenInfos([mainnet, base]);
  assert.equal(fetch.mock.callCount(), 1);
  time.mock.mockImplementation(() => 1000 + 30 * 60_000);
  fetch.mock.mockImplementation((_, init) => {
    assert.deepEqual(JSON.parse(init.body).tokens, [base]);
    return tokensResponse([base]);
  });
  assert.equal((await resolveTokenInfos([mainnet, base])).tokenInfos.size, 2);
  assert.equal(fetch.mock.callCount(), 2);
});

// biome-ignore lint/style/noDoneCallback: node:test supplies TestContext for cleanup.
test('hiding after the catalog parks the next POST, and cancellation drops obsolete batches', async (t) => {
  const original = globalThis.document;
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  globalThis.document = doc;
  t.after(() => {
    globalThis.document = original;
  });
  const controller = new AbortController();
  const first = Promise.withResolvers();
  const fetch = mock.method(globalThis, 'fetch', () => {
    doc.visibilityState = 'hidden';
    first.resolve();
    return tokensResponse([]);
  });
  const load = resolveTokenInfos(manyTokens, {}, { signal: controller.signal });
  await first.promise;
  await new Promise((resolve) => setTimeout(resolve, 275));
  assert.equal(fetch.mock.callCount(), 1);
  controller.abort();
  await assert.rejects(load, { name: 'AbortError' });
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(disk.size, 0);
});

test('a sparse refresh keeps stale metadata without replaying on every visible tick or extending its timestamp', async () => {
  const time = mock.method(Date, 'now', () => 1);
  const request = mock.method(globalThis, 'fetch', () => tokensResponse([base]));
  await resolveTokenInfos([base]);
  request.mock.mockImplementation(() => tokensResponse([]));
  for (const minutes of [0, 5, 10, 15, 20]) {
    time.mock.mockImplementation(() => 8 * 86400_000 + minutes * 60_000);
    assert.deepEqual((await resolveTokenInfos([base])).tokenInfos.get(tokenKey(base)), metadata(base));
  }
  assert.equal(request.mock.callCount(), 2);
  assert.equal([...disk.values()][0].updatedAt, 1);
  time.mock.mockImplementation(() => 8 * 86400_000 + 31 * 60_000);
  await resolveTokenInfos([base]);
  assert.equal(request.mock.callCount(), 3);
});

test('a token endpoint 429 halts the scan and honors Retry-After without caching an outage as a miss', async () => {
  const time = mock.method(Date, 'now', () => 1_000_000_000);
  const fetch = mock.method(globalThis, 'fetch', () => new Response(null, { status: 429, headers: { 'Retry-After': '600' } }));
  const { fetchListedTokens } = require('../src/data-sources/monarch-api/listed-tokens');
  const failed = await resolveTokenInfos(manyTokens);
  assert.equal(failed.unavailableTokenKeys.size, manyTokens.length);
  time.mock.mockImplementation(() => 1_000_000_000 + 599_000);
  await assert.rejects(fetchListedTokens(), /429/);
  assert.ok((await resolveTokenInfos([base])).unavailableTokenKeys.has(tokenKey(base)));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(disk.size, 0);
  time.mock.mockImplementation(() => 1_000_000_000 + 600_000);
  fetch.mock.mockImplementation(() => tokensResponse([base]));
  assert.equal((await resolveTokenInfos([base])).tokenInfos.size, 1);
  assert.equal(fetch.mock.callCount(), 2);
});

test('a sparse token API response recovers targeted markets with shared RPC reads and keeps unknown-token warnings', async () => {
  const { getClient } = require('../src/utils/rpc');
  const original = marketRow(mainnet);
  const sibling = { ...original, marketId: `0x${'a'.repeat(64)}` };
  mockMarketRegistry([original, sibling], () => tokensResponse([]));
  const reads = mock.method(getClient(1), 'multicall', async ({ contracts }) => {
    assert.equal(contracts.length, 1);
    return [{ status: 'success', result: contracts[0].functionName === 'symbol' ? 'ALT' : 6 }];
  });
  const result = await resolveTokenInfos(manyTokens);
  assert.equal(result.tokenInfos.size, 450);
  assert.equal(result.unavailableTokenKeys.size, 0);
  assert.deepEqual(
    requests.map((batch) => batch.length),
    [200, 200, 49],
  );
  assert.deepEqual(requests.flat(), manyTokens.slice(1));
  assert.equal(peak, 1);
  await resolveTokenInfos(manyTokens);
  assert.equal(fetch.mock.callCount(), 4);
});

test('overlapping consumers share cache fills and sparse results expire before successful records', async () => {
  const time = mock.method(Date, 'now', () => 1000);
  const fetch = mock.method(globalThis, 'fetch', () => tokensResponse([mainnet]));
  const results = await Promise.all(Array.from({ length: 5 }, () => resolveTokenInfos([mainnet, base])));
  assert.equal(fetch.mock.callCount(), 1);
  for (const result of results) {
    assert.deepEqual([...result.tokenInfos.keys()], [tokenKey(mainnet)]);
    assert.equal(result.unavailableTokenKeys.size, 0);
  }
  time.mock.mockImplementation(() => 1000 + 6 * 60_000);
  await resolveTokenInfos([mainnet, base]);
  assert.equal(fetch.mock.callCount(), 1);
  time.mock.mockImplementation(() => 1000 + 30 * 60_000);
  fetch.mock.mockImplementation((_, init) => {
    assert.deepEqual(JSON.parse(init.body).tokens, [base]);
    return tokensResponse([base]);
  });
  assert.equal((await resolveTokenInfos([mainnet, base])).tokenInfos.size, 2);
  assert.equal(fetch.mock.callCount(), 2);
});

// biome-ignore lint/style/noDoneCallback: node:test supplies TestContext for cleanup.
test('hiding after the catalog parks the next POST, and cancellation drops obsolete batches', async (t) => {
  const original = globalThis.document;
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  globalThis.document = doc;
  t.after(() => {
    globalThis.document = original;
  });
  const controller = new AbortController();
  const first = Promise.withResolvers();
  const fetch = mock.method(globalThis, 'fetch', () => {
    doc.visibilityState = 'hidden';
    first.resolve();
    return tokensResponse([]);
  });
  const load = resolveTokenInfos(manyTokens, {}, { signal: controller.signal });
  await first.promise;
  await new Promise((resolve) => setTimeout(resolve, 275));
  assert.equal(fetch.mock.callCount(), 1);
  controller.abort();
  await assert.rejects(load, { name: 'AbortError' });
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(disk.size, 0);
});

test('a sparse refresh retains metadata and retries missing entries after the short cache window', async () => {
  const time = mock.method(Date, 'now', () => 1);
  const request = mock.method(globalThis, 'fetch', () => tokensResponse([base]));
  await resolveTokenInfos([base]);
  request.mock.mockImplementation(() => tokensResponse([]));
  for (const minutes of [0, 5, 10, 15, 20]) {
    time.mock.mockImplementation(() => 8 * 86400_000 + minutes * 60_000);
    assert.deepEqual((await resolveTokenInfos([base])).tokenInfos.get(tokenKey(base)), metadata(base));
  }
  assert.equal(request.mock.callCount(), 2);
  time.mock.mockImplementation(() => 8 * 86400_000 + 31 * 60_000);
  await resolveTokenInfos([base]);
  assert.equal(request.mock.callCount(), 3);
});

test('a token endpoint 429 halts the scan and honors Retry-After without caching an outage as a miss', async () => {
  const time = mock.method(Date, 'now', () => 1_000_000_000);
  const fetch = mock.method(globalThis, 'fetch', () => new Response(null, { status: 429, headers: { 'Retry-After': '600' } }));
  const { fetchListedTokens } = require('../src/data-sources/monarch-api/listed-tokens');
  const failed = await resolveTokenInfos(manyTokens);
  assert.equal(failed.unavailableTokenKeys.size, manyTokens.length);
  time.mock.mockImplementation(() => 1_000_000_000 + 599_000);
  await assert.rejects(fetchListedTokens(), /429/);
  assert.ok((await resolveTokenInfos([base])).unavailableTokenKeys.has(tokenKey(base)));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(disk.size, 0);
  time.mock.mockImplementation(() => 1_000_000_000 + 600_000);
  fetch.mock.mockImplementation(() => tokensResponse([base]));
  assert.equal((await resolveTokenInfos([base])).tokenInfos.size, 1);
  assert.equal(fetch.mock.callCount(), 2);
});

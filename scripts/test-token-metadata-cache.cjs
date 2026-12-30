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
  fetchMonarchMarkets,
  fetchMonarchMarketsByIds,
  mapDeferredMarkets,
  mapNewlyRecognizedMarkets,
} = require('../src/data-sources/monarch-api/markets');
const { fetchRobinhoodStockTokens } = require('../src/data-sources/robinhood-api/assets');
const { findToken } = require('../src/utils/tokens');
const { fetchMarketDetail } = require('../src/hooks/useMarketData');
const { fetchMorphoMarketMetadata, fetchMorphoMarketsByIds } = require('../src/data-sources/morpho-api/market');
const { clearPersistedApiResponses } = require('../src/utils/persistedApiResponseCache');
const { resolveTokenInfos, TokenMetadataUnavailableError } = require('../src/utils/tokenMetadata');
const { getMarketWarningsWithDetail, UNRECOGNIZED_COLLATERAL, UNRECOGNIZED_LOAN } = require('../src/utils/warnings');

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
  accruedBadDebtAssets: '0',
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
  await assert.rejects(fetchMarketDetail(row.marketId, mainnet.chainId), TokenMetadataUnavailableError);
  assert.equal(disk.size, 0);

  tokenResponse = () => Response.json({ tokens: {} });
  assert.deepEqual(await fetchMonarchMarkets(), { markets: [], robinhoodRows: [], tokenMetadataUnavailable: false });
  assert.equal(await fetchMarketDetail(row.marketId, mainnet.chainId), null);
});

test('a browsing refresh publishes new quotes without waiting for token details, even with a saved list', async () => {
  const known = marketRow({ chainId: 1, address: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599' });
  const unknown = marketRow(base);
  const rows = [known, unknown];
  const read = mockMarketRegistry(rows, () => tokensResponse([base]));
  const cold = await fetchMonarchMarkets(undefined, {}, { deferUnknownTokens: true });
  assert.equal(read.mock.callCount(), 1);
  assert.equal(cold.markets.length, 1);
  assert.equal(cold.markets[0].collateralAsset.symbol, 'WBTC');
  assert.deepEqual(cold.deferredRows, [unknown]);
  const complete = await fetchMonarchMarkets();
  assert.equal(complete.markets.length, 2);
  await clearPersistedApiResponses();
  known.totalSupplyAssets = '24000';
  unknown.totalSupplyAssets = '26000';
  const warm = await fetchMonarchMarkets(undefined, {}, { deferUnknownTokens: true, previousMarkets: complete.markets });
  assert.equal(read.mock.callCount(), 4);
  assert.equal(warm.markets[0].state.supplyAssets, '24000');
  const pending = mapDeferredMarkets(warm.deferredRows, complete.markets);
  assert.equal(pending[0].state.supplyAssets, '26000');
  assert.equal(pending[0].collateralAsset.symbol, 'T8453');
  assert.equal(complete.markets[1].state.supplyAssets, '10000');
  assert.deepEqual(mapDeferredMarkets([{ ...unknown, chainId: 1 }], complete.markets), []);
  assert.deepEqual(mapDeferredMarkets([{ ...unknown, collateralToken: known.collateralToken }], complete.markets), []);
  const absent = { tokenInfos: new Map(), unavailableTokenKeys: new Set() };
  assert.deepEqual(mapDeferredMarkets(warm.deferredRows, complete.markets, absent), []);
});

test('a delayed directory fill does not hold a single-market token read behind it', async () => {
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  mock.method(globalThis, 'fetch', async (_, init) => {
    const { tokens } = JSON.parse(init.body);
    if (tokens[0].chainId === 1) {
      started.resolve();
      await gate.promise;
    }
    return tokensResponse(tokens);
  });
  const background = resolveTokenInfos([mainnet], {}, { background: true });
  await started.promise;
  try {
    const detail = await resolveTokenInfos([base], {}, { signal: AbortSignal.timeout(2000) });
    assert.deepEqual(detail.tokenInfos.get(tokenKey(base)), metadata(base));
  } finally {
    gate.resolve();
    await background;
  }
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

test('table projects the target APY to now without changing the stored rate or requesting historical rates', async () => {
  const { Market, MarketParams } = require('@morpho-org/blue-sdk');
  const row = marketRow({ chainId: 1, address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' });
  const params = new MarketParams({
    loanToken: row.loanToken,
    collateralToken: row.collateralToken,
    oracle: row.oracle,
    irm: row.irm,
    lltv: BigInt(row.lltv),
  });
  const now = Math.floor(Date.now() / 1000);
  mock.method(Date, 'now', () => now * 1000);
  const request = mockMarketRegistry([row], () => assert.fail('Unexpected request'));
  for (const [borrow, age, rate] of [
    ['5000', 86400, '1234567890'],
    ['9700', 86400, '1234567890'],
    ['9700', -5, '1234567890'],
    ['0', 0, '0'],
  ]) {
    Object.assign(row, { totalBorrowAssets: borrow, lastUpdate: String(now - age), rateAtTarget: rate });
    const start = new Market({
      params,
      totalSupplyAssets: BigInt(row.totalSupplyAssets),
      totalBorrowAssets: BigInt(borrow),
      totalSupplyShares: BigInt(row.totalSupplyShares),
      totalBorrowShares: BigInt(row.totalBorrowShares),
      lastUpdate: BigInt(row.lastUpdate),
      rateAtTarget: BigInt(rate),
      fee: 0n,
    });
    const {
      markets: [market],
    } = await fetchMonarchMarkets();
    const end = BigInt(Math.max(now, Number(row.lastUpdate)));
    const accrued = start.accrueInterest(end);
    assert.equal(market.state.apyAtTarget, accrued.apyAtTarget);
    assert.equal(market.state.borrowApy, accrued.getBorrowApy(end));
    assert.equal(market.state.rateAtTarget, rate);
    assert.equal(market.state.timestamp, Number(row.lastUpdate));
  }
  assert.equal(request.mock.callCount(), 4);
});

test('list, detail, portfolio and same-block RPC recovery reproduce the same Morpho spot quote', async () => {
  // Ethereum LBTC/USDC. Morpho's reference observation is months after the last onchain accrual.
  const timestamp = 1797638735;
  mock.method(Date, 'now', () => timestamp * 1000);
  const row = {
    chainId: 1,
    marketId: '0xca8d00403e4abd941d991e2410dc8b990c04ccf5d7bb20e8cd284959c851d0aa',
    loanToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    collateralToken: '0x8236a87084f8b84306f72007f36f2618a5634494',
    oracle: '0xb962ece4655cc4d9c8fc564c02f91154e0832d72',
    irm: '0x870ac11d48b15db9a138cf899d20f13f79ba00bc',
    lltv: '860000000000000000',
    totalSupplyAssets: '1014922',
    totalBorrowAssets: '924341',
    totalSupplyShares: '1001001317141',
    totalBorrowShares: '910000000000',
    lastUpdate: '1787111651',
    fee: '0',
    rateAtTarget: '1618979490',
  };
  const request = mockMarketRegistry([row], () => assert.fail('Indexed quote requested an unexpected provider'));
  const {
    markets: [list],
  } = await fetchMonarchMarkets();
  const detail = await fetchMarketDetail(row.marketId, 1);
  const [portfolio] = await fetchMonarchMarketsByIds([{ chainId: 1, marketUniqueKey: row.marketId }]);
  assert.equal(request.mock.callCount(), 3);

  // An indexer lag must not leave the transaction preview displaying
  // fresh liquidity next to an APY calculated with the older utilization.
  const changedSupply = BigInt(row.totalSupplyAssets) + 100000n;
  const head = async (offset) =>
    fetchMarketDetail(row.marketId, 1, undefined, {
      publicClient: {
        multicall: async () => [
          [row.loanToken, row.collateralToken, row.oracle, row.irm, BigInt(row.lltv)],
          [
            changedSupply,
            BigInt(row.totalSupplyShares),
            BigInt(row.totalBorrowAssets),
            BigInt(row.totalBorrowShares),
            BigInt(row.lastUpdate) + offset,
            BigInt(row.fee),
          ],
          BigInt(row.rateAtTarget),
        ],
      },
    });
  const newerHead = await head(1n);
  assert.equal(newerHead.state.liquidityAssets, String(changedSupply - BigInt(row.totalBorrowAssets)));
  assert.ok(newerHead.state.borrowApy < detail.state.borrowApy);
  assert.ok(newerHead.state.utilization < detail.state.utilization);
  assert.deepEqual((await head(-1n)).state, detail.state);

  const { decodeFunctionData, encodeFunctionResult, multicall3Abi } = require('viem');
  const morphoAbi = require('../src/abis/morpho').default;
  const { morphoIrmAbi } = require('../src/abis/morpho-irm');
  let rpcMode = 'healthy';
  let officialQuote = detail;
  const requests = [];
  request.mock.mockImplementation((url, init) => {
    if (url === 'https://monarch.example') {
      requests.push('indexer');
      return new Response(null, { status: 503 });
    }
    const body = JSON.parse(init.body);
    if (new URL(url).href === 'https://rpc.example/') {
      requests.push('rpc');
      if (rpcMode === 'offline') return new Response(null, { status: 503 });
      const {
        args: [calls],
      } = decodeFunctionData({ abi: multicall3Abi, data: body.params[0].data });
      const results = calls.map(({ callData, target }, i) => {
        const abi = i === 2 ? morphoIrmAbi : morphoAbi;
        const { functionName, args } = decodeFunctionData({ abi, data: callData });
        assert.equal(functionName, ['idToMarketParams', 'market', 'rateAtTarget'][i]);
        assert.equal(target.toLowerCase(), i === 2 ? row.irm : '0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb');
        assert.equal(args[0], row.marketId);
        const result = [
          [row.loanToken, row.collateralToken, rpcMode === 'wrong-params' ? row.loanToken : row.oracle, row.irm, BigInt(row.lltv)],
          [row.totalSupplyAssets, row.totalSupplyShares, row.totalBorrowAssets, row.totalBorrowShares, row.lastUpdate, row.fee].map(BigInt),
          BigInt(row.rateAtTarget),
        ][i];
        return { success: true, returnData: encodeFunctionResult({ abi, functionName, result }) };
      });
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results }),
      });
    }
    assert.deepEqual(body.variables.where.selector_in, [{ chainId: 1, marketId: row.marketId }]);
    requests.push('official');
    return Response.json({ data: { markets: { items: [officialQuote], pageInfo: { countTotal: 1 } } } });
  });
  const load = () => fetchMarketDetail(row.marketId, 1, undefined, { customRpcUrls: { 1: 'https://rpc.example' } });
  const recovered = await load();
  assert.deepEqual(requests, ['indexer', 'rpc']);
  assert.equal(recovered.state.timestamp, Number(row.lastUpdate));
  assert.equal(recovered.accruedBadDebtAssets, undefined);
  for (const market of [list, detail, portfolio, recovered]) {
    assert.equal(market.state.ratesAsOf, timestamp);
    assert.equal(market.state.supplyApy, 0.5204684430944329);
    assert.equal(market.state.borrowApy, 0.5799728941203934);
    assert.equal(market.state.apyAtTarget, 0.3615279344699688);
    assert.equal(market.state.utilization, 0.9160722078658504);
  }
  rpcMode = 'offline';
  assert.equal((await load()).state.borrowApy, detail.state.borrowApy);
  assert.deepEqual(requests.slice(-3), ['indexer', 'rpc', 'official']);
  rpcMode = 'wrong-params';
  officialQuote = { ...detail, uniqueKey: 'other-market' };
  await assert.rejects(load(), /parameters/);
});

test('market detail retains indexed totals and debt if only the page metadata knows a token', async () => {
  const unknown = { chainId: 1, address: '0x78bd3fa634a3e1000569ecf24b5dcfe6721bd9bf' };
  const row = { ...marketRow(unknown), accruedBadDebtAssets: '10' };
  const requests = mockMarketRegistry([row], () => Response.json({ tokens: {} }));
  const market = await fetchMarketDetail(row.marketId, 1, undefined, { fallbackTokens: async () => [metadata(unknown).token] });
  assert.equal(market.state.supplyAssets, row.totalSupplyAssets);
  assert.equal(market.accruedBadDebtAssets, '10');
  assert.equal(market.collateralAsset.symbol, 'T1');
  assert.equal(requests.mock.callCount(), 2);
});

test('optional market metadata distinguishes absence from outages and mismatched chain data', async () => {
  const id = marketRow(mainnet).marketId;
  const asset = { ...metadata(mainnet).token, price: null };
  const item = {
    marketId: id,
    morphoBlue: { chain: { id: 1 } },
    loanAsset: asset,
    collateralAsset: asset,
    warnings: [],
    supplyingVaults: [],
  };
  let body = { data: { marketById: item } };
  const request = mock.method(globalThis, 'fetch', () => Response.json(body));
  assert.equal(await fetchMorphoMarketMetadata(id, 42793), null);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await fetchMorphoMarketMetadata(id, 1), item);
  await assert.rejects(fetchMorphoMarketMetadata(id, 8453), /identity/);
  body = { data: { marketById: null } };
  assert.equal(await fetchMorphoMarketMetadata(id, 8453), null);
  body = { errors: [{ status: 'NOT_FOUND' }] };
  assert.equal(await fetchMorphoMarketMetadata(id, 1), null);
  body = { errors: [{ status: 'NOT_FOUND' }, { message: 'service unavailable' }] };
  await assert.rejects(fetchMorphoMarketMetadata(id, 1), /service unavailable/);
  body = { data: { marketById: { ...item, warnings: undefined } } };
  await assert.rejects(fetchMorphoMarketMetadata(id, 1));
  body = { data: {} };
  await assert.rejects(fetchMorphoMarketMetadata(id, 1));
});

test('indexed debt uses a strict 10 bps threshold and Morpho-only markets retain the official warning', async () => {
  const row = marketRow({ chainId: 1, address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' });
  const warnings = [{ type: 'bad_debt_realized', level: 'YELLOW', __typename: 'MarketWarning' }];
  const debtWarnings = (market) => getMarketWarningsWithDetail(market).filter((w) => w.code === 'bad_debt_realized');
  const request = mock.method(globalThis, 'fetch', (url, init) => {
    const { query } = JSON.parse(init.body);
    if (url === 'https://monarch.example') {
      assert.match(query, /\baccruedBadDebtAssets\b/);
      return Response.json({ data: { Market: [row] } });
    }
    assert.doesNotMatch(query, /\brealizedBadDebt\b/);
    const market = {
      uniqueKey: row.marketId,
      irmAddress: row.irm,
      oracle: { address: row.oracle },
      morphoBlue: { chain: { id: 1 } },
      loanAsset: { address: row.loanToken },
      collateralAsset: { address: row.collateralToken },
      state: { supplyAssets: row.totalSupplyAssets },
      warnings,
    };
    if (query.includes('getMarketMetadata')) {
      assert.doesNotMatch(query, /\bstate\b|apyAtTarget|rateAtTarget/);
      const asset = (address) => ({ ...metadata({ chainId: 1, address }).token, price: null });
      return Response.json({
        data: {
          marketById: {
            marketId: row.marketId,
            morphoBlue: market.morphoBlue,
            loanAsset: asset(row.loanToken),
            collateralAsset: asset(row.collateralToken),
            warnings,
            supplyingVaults: [],
          },
        },
      });
    }
    return Response.json({ data: { markets: { items: [market] } } });
  });
  row.totalSupplyAssets = '10000000000000000000';
  row.accruedBadDebtAssets = '10000000000000000';
  const atLimit = await fetchMarketDetail(row.marketId, 1);
  assert.equal(debtWarnings({ ...atLimit, warnings }).length, 0);
  row.accruedBadDebtAssets = '10000000000000001';
  const { markets } = await fetchMonarchMarkets();
  assert.equal(debtWarnings(markets[0]).length, 1);
  row.accruedBadDebtAssets = 'invalid';
  const invalid = await fetchMarketDetail(row.marketId, 1);
  assert.ok(getMarketWarningsWithDetail(invalid).some((warning) => warning.code === 'bad_debt_unavailable'));
  const details = await fetchMorphoMarketMetadata(row.marketId, 1);
  const fallback = { ...atLimit, accruedBadDebtAssets: undefined, warnings: details.warnings };
  assert.equal(debtWarnings(fallback).length, 1);
  assert.equal(debtWarnings({ ...fallback, warnings: [] }).length, 0);
  const [batch] = await fetchMorphoMarketsByIds([{ chainId: 1, marketUniqueKey: row.marketId }]);
  assert.equal(debtWarnings(batch).length, 1);
  assert.equal(request.mock.callCount(), 5);
});

test('position market batches use exact chain/address IDs and resolve shared tokens together', async () => {
  const first = marketRow(mainnet);
  const second = { ...marketRow(base), marketId: first.marketId, accruedBadDebtAssets: '11' };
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
  assert.deepEqual(
    markets.map((m) => m.accruedBadDebtAssets),
    ['0', '11'],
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

test('interrupting a catalog after a completed batch only requests outstanding tokens on return', async () => {
  const controller = new AbortController();
  const batches = [];
  mock.method(globalThis, 'fetch', (_, init) => {
    if (!init.body) return tokensResponse([]);
    const { tokens } = JSON.parse(init.body);
    batches.push(tokens);
    if (batches.length === 2) {
      controller.abort();
      throw controller.signal.reason;
    }
    return tokensResponse(tokens);
  });
  await assert.rejects(resolveTokenInfos(manyTokens, {}, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(disk.size, 200);
  const resumed = await resolveTokenInfos(manyTokens);
  assert.deepEqual(batches.slice(2).flat(), manyTokens.slice(200));
  assert.equal(resumed.tokenInfos.size, manyTokens.length);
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

test('a sparse token API response recovers targeted markets with shared RPC reads and keeps unknown-token warnings', async () => {
  const { getClient } = require('../src/utils/rpc');
  const original = marketRow(mainnet);
  const sibling = { ...original, marketId: `0x${'a'.repeat(64)}` };
  mockMarketRegistry([original, sibling], () => tokensResponse([]));
  const reads = mock.method(getClient(1), 'multicall', async ({ contracts }) => {
    assert.equal(contracts.length, 1);
    return [{ status: 'success', result: contracts[0].functionName === 'symbol' ? 'ALT' : 6 }];
  });
  const keys = [original, sibling].map((r) => ({ chainId: 1, marketUniqueKey: r.marketId }));
  const markets = await fetchMonarchMarketsByIds(keys);
  assert.equal(markets.length, 2);
  assert.ok(markets.every((m) => m.collateralAsset.symbol === 'ALT' && m.warnings.some((w) => w.type === UNRECOGNIZED_COLLATERAL.type)));
  assert.equal(reads.mock.callCount(), 2);
  assert.deepEqual((await fetchMonarchMarkets()).markets, []);
  assert.equal(reads.mock.callCount(), 2);
});

test('list and detail accrue Ethereum LBTC/USDC to the Morpho spot observation while keeping transaction inputs together', async () => {
  // Morpho API state at 1797638735, about 122 days after the last interest update.
  mock.method(Date, 'now', () => 1797638735000);
  const row = {
    ...marketRow(mainnet),
    totalSupplyAssets: '1014922',
    totalBorrowAssets: '924341',
    totalSupplyShares: '1001001317141',
    totalBorrowShares: '910000000000',
    lastUpdate: '1787111651',
    rateAtTarget: '1618979490',
  };
  mockMarketRegistry([row], () => tokensResponse([mainnet]));
  const { markets } = await fetchMonarchMarkets();
  const detail = await fetchMarketDetail(row.marketId, 1);
  assert.deepEqual(markets[0].state, detail.state);
  const state = detail.state;
  assert.equal(state.supplyApy, 0.5204684430944329);
  assert.equal(state.borrowApy, 0.5799728941203934);
  assert.equal(state.utilization, 0.9160722078658504);
  assert.equal(state.apyAtTarget, 0.3615279344699688);
  assert.equal(state.projectedRateAtTarget, '9785881226');
  assert.equal(state.ratesAsOf, 1797638735);
  assert.equal(state.timestamp, Number(row.lastUpdate));
  assert.equal(state.rateAtTarget, row.rateAtTarget);
  assert.equal(state.supplyAssets, row.totalSupplyAssets);
  assert.equal(state.borrowAssets, row.totalBorrowAssets);
});

test('reuses the newer same-market spot quote without moving balances, metadata, or rolling averages between views', () => {
  const { applyNewerMarketRates, applyNewerMarketRow } = require('../src/utils/market-spot-rates');
  const old = {
    uniqueKey: '0xabc',
    morphoBlue: { chain: { id: 1 } },
    state: {
      supplyApy: 0,
      borrowApy: 0,
      apyAtTarget: 0,
      utilization: 0,
      rateAtTarget: '1',
      borrowAssets: '2',
      timestamp: 10,
      dailySupplyApy: 0.1,
    },
  };
  const newer = {
    ...old,
    uniqueKey: '0xABC',
    state: {
      supplyApy: 0.02,
      borrowApy: 0.03,
      apyAtTarget: 0.025,
      utilization: 0.8,
      rateAtTarget: '3',
      borrowAssets: '4',
      timestamp: 20,
      ratesAsOf: 30,
      dailySupplyApy: 0.2,
    },
  };
  const merged = applyNewerMarketRates(old, newer);
  assert.deepEqual(merged.state, {
    ...old.state,
    supplyApy: 0.02,
    borrowApy: 0.03,
    apyAtTarget: 0.025,
    utilization: 0.8,
    projectedRateAtTarget: '3',
    ratesAsOf: 30,
  });
  assert.equal(merged.uniqueKey, old.uniqueKey);
  assert.equal(old.state.supplyApy, 0);
  assert.equal(applyNewerMarketRates(newer, old), newer);
  assert.equal(applyNewerMarketRates(old, { ...newer, morphoBlue: { chain: { id: 8453 } } }), old);
  assert.equal(applyNewerMarketRates(old, { ...newer, uniqueKey: '0xdef' }), old);
  const indexed = { ...old, state: { ...old.state, projectedRateAtTarget: '1' } };
  const lagging = { ...newer, state: { ...newer.state, timestamp: 9, projectedRateAtTarget: '3' } };
  assert.equal(applyNewerMarketRates(indexed, lagging), indexed);
  const current = { ...newer, state: { ...newer.state, projectedRateAtTarget: '3', liquidityAssets: '11' } };
  const table = applyNewerMarketRow(indexed, current);
  assert.equal(table.state.borrowAssets, '4');
  assert.equal(table.state.liquidityAssets, '11');
  assert.equal(table.state.borrowApy, 0.03);
  assert.equal(table.state.dailySupplyApy, 0.1);
  // A just-confirmed move can be observed in the same second as a projection
  // from a lagging indexer. Prefer the snapshot with the later on-chain update.
  const sameSecond = { ...indexed, state: { ...indexed.state, ratesAsOf: current.state.ratesAsOf } };
  assert.equal(applyNewerMarketRow(sameSecond, current).state.borrowAssets, '4');
  assert.equal(applyNewerMarketRow(current, sameSecond), current);
  assert.equal(applyNewerMarketRow(indexed, lagging), indexed);
  assert.equal(applyNewerMarketRow(indexed, { ...current, morphoBlue: { chain: { id: 8453 } } }), indexed);
  const morphoQuote = { ...old, state: { ...old.state, timestamp: 25, ratesAsOf: 25 } };
  assert.equal(applyNewerMarketRates(morphoQuote, lagging).state.ratesAsOf, 30);
});

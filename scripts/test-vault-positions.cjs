// biome-ignore-all lint/style/noDoneCallback: node:test passes TestContext, not a completion callback.
'use strict';
// Run with: node --test scripts/test-vault-positions.cjs
require('tsx/cjs');
process.env.NEXT_PUBLIC_DATA_API_BASE_URL = 'https://data.invalid';
process.env.NEXT_PUBLIC_MONARCH_API_NEW = 'https://monarch-test.invalid';
process.env.NEXT_PUBLIC_ETHEREUM_RPC = 'https://vault-rpc.invalid';
for (const extension of ['.png', '.svg', '.webp', '.jpg']) {
  require.extensions[extension] = (module) => {
    // biome-ignore lint/suspicious/noExportsInTest: Image stub for transitive Next.js imports.
    module.exports = { src: '/test-image.png', width: 16, height: 16 };
  };
}
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  configurable: true,
});
const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
// The Node test runner uses the classic JSX transform for the RPC provider.
globalThis.React = React;
const { renderToString } = require('react-dom/server');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = require('wagmi');
const { mainnet } = require('viem/chains');
const { fetchUserVaultV2PositionReferences, fetchMorphoVaultV2Metadata } = require('../src/data-sources/morpho-api/vaults');
const { fetchUserVaultV2DetailsAllNetworks } = require('../src/data-sources/monarch-api/vaults');
const { MORPHO_API_SUPPORTED_NETWORKS } = require('../src/config/dataSources');
const { useUserVaultsV2Query } = require('../src/hooks/queries/useUserVaultsV2Query');
const { calculateAssetBreakdown, groupAssetBreakdown } = require('../src/utils/portfolio');
const { supportedTokens } = require('../src/utils/tokens');
const { getTokenPriceKey } = require('../src/data-sources/morpho-api/prices');
const { fetchUserVaultShares, getVaultReadKey } = require('../src/utils/vaultAllocation');
const { getClient } = require('../src/utils/rpc');
const { CustomRpcProvider } = require('../src/components/providers/CustomRpcProvider');
const user = '0x0b2f3c85811018c8226033d209f8cfa0b0ae6868';
const address = '0x582cb3e2710e0975343ce8d749b46f614e94466b';
const vault = {
  id: `1_${address}`,
  vaultAddress: address,
  chainId: 1,
  asset: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  name: 'Mt Pelerin USDC',
  symbol: 'MtP-USDC',
  owner: '0xf82978ea4c78705787fcdf20abf557b65dad0d63',
  curator: user,
  adapters: [],
  allocators: [],
  sentinels: [],
  caps: [],
};
const config = createConfig({ chains: [mainnet], transports: { 1: http() }, ssr: true });
function mockGraphql(t, handler) {
  t.mock.method(globalThis, 'fetch', async (_, request) => Response.json({ data: handler(JSON.parse(request.body)) }));
}
function holdingsQuery(client) {
  function Hook() {
    useUserVaultsV2Query({ userAddress: user, includeApy: false, includePositions: true });
    return null;
  }
  renderToString(
    React.createElement(WagmiProvider, { config }, React.createElement(QueryClientProvider, { client }, React.createElement(Hook))),
  );
  return client.getQueryCache().find({ queryKey: ['user-vaults-v2'], exact: false });
}
function createClient(t) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } });
  t.after(() => client.clear());
  return client;
}

test('REST holder discovery uses one cross-chain GET, including unlisted and exited positions', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    requests.push(url);
    assert.equal(options?.method ?? 'GET', 'GET');
    assert.equal(options?.headers, undefined); // Simple GET: no CORS preflight.
    assert.ok(options?.signal instanceof AbortSignal);
    assert.equal(url.origin, 'https://api.morpho.org');
    assert.equal(url.pathname, `/v0/vaults-v2/users/${user}/positions`);
    assert.equal(url.searchParams.get('chain_ids'), MORPHO_API_SUPPORTED_NETWORKS.join(','));
    assert.equal(url.searchParams.get('active_only'), 'false');
    assert.equal(url.searchParams.get('limit'), '100');
    assert.equal(url.searchParams.has('listed'), false);
    return Response.json({
      data: [
        { vault_address: address.toUpperCase().replace('0X', '0x'), chain_id: 1, shares: '0' },
        { vault_address: address, chain_id: 8453, shares: '100' },
      ],
      cursor: null,
    });
  });
  assert.deepEqual(await fetchUserVaultV2PositionReferences(user.toUpperCase()), [
    { address, chainId: 1 },
    { address, chainId: 8453 },
  ]);
  assert.equal(requests.length, 1);
});

test('REST holder pagination preserves opaque cursors, dedupes chain/address, and isolates malformed rows', async (t) => {
  const cursors = [];
  t.mock.method(globalThis, 'fetch', async (input) => {
    const cursor = new URL(input).searchParams.get('cursor');
    cursors.push(cursor);
    return Response.json(
      cursor === null
        ? { data: [null, { vault_address: address, chain_id: 1 }], cursor: 'opaque/+=' }
        : {
            data: [
              { vault_address: address, chain_id: 1 },
              { vault_address: address, chain_id: 8453 },
              { vault_address: address, chain_id: 31337 },
            ],
            cursor: null,
          },
    );
  });
  assert.deepEqual(await fetchUserVaultV2PositionReferences(user), [
    { address, chainId: 1 },
    { address, chainId: 8453 },
  ]);
  assert.deepEqual(cursors, [null, 'opaque/+=']);
});

test('REST holder discovery stops a repeated cursor instead of recursively requesting pages', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ data: [{ vault_address: address, chain_id: 1 }], cursor: 'same' });
  });
  await assert.rejects(fetchUserVaultV2PositionReferences(user), /pagination did not advance/);
  assert.equal(calls, 2);
});

test('REST empty holdings succeed; malformed envelopes, transport and decoding failures reject', async (t) => {
  let response = Response.json({ data: [], cursor: null });
  t.mock.method(globalThis, 'fetch', async () => response.clone());
  assert.deepEqual(await fetchUserVaultV2PositionReferences(user), []);
  for (const payload of [null, {}, { data: null, cursor: null }, { data: [], cursor: 3 }, { data: [] }, { data: [null], cursor: null }]) {
    response = Response.json(payload);
    await assert.rejects(fetchUserVaultV2PositionReferences(user), /unavailable/);
  }
  response = Response.json({ error: 'unavailable' }, { status: 503 });
  await assert.rejects(fetchUserVaultV2PositionReferences(user), /503/);
  response = new Response('invalid json');
  await assert.rejects(fetchUserVaultV2PositionReferences(user), SyntaxError);
});

test('management discovery stays owner-only', async (t) => {
  mockGraphql(t, ({ variables }) => {
    assert.equal(variables.owner, user);
    assert.deepEqual(variables.positions, []);
    assert.deepEqual(variables.depositIds, []);
    return { Vault: [vault] };
  });
  assert.equal((await fetchUserVaultV2DetailsAllNetworks(user))[0].address, address);
});

test('deposit discovery uses receiver, pages by raw count, and retains deposits on chains outside Morpho', async (t) => {
  const deposited = { ...vault, chainId: 42793, id: `42793_${address}` };
  const offsets = [];
  mockGraphql(t, ({ query, variables }) => {
    if (query.includes('UserVaultDeposits')) {
      assert.ok(query.includes('onBehalf: { _eq: $user }'));
      assert.ok(!query.includes('isMonarch'));
      offsets.push(variables.offset);
      return {
        VaultV2_Deposit:
          variables.offset === 0
            ? Array.from({ length: 1000 }, (_, i) => ({ vault_id: `unsupported_${i}`, chainId: 31337 }))
            : [{ vault_id: deposited.id, chainId: 42793 }],
      };
    }
    assert.deepEqual(variables.depositIds, [deposited.id]);
    assert.deepEqual(variables.positions, [{ vaultAddress: { _eq: address }, chainId: { _eq: 1 } }]);
    return { Vault: [vault, deposited] };
  });
  const result = await fetchUserVaultV2DetailsAllNetworks(user, [{ address: address.toUpperCase(), chainId: 1 }]);
  assert.deepEqual(
    result.map((v) => v.networkId),
    [1, 42793],
  );
  assert.deepEqual(offsets, [0, 1000]);
});

test('missing indexed details for a discovered vault cannot look like an empty portfolio', async (t) => {
  mockGraphql(t, ({ query }) => (query.includes('UserVaultDeposits') ? { VaultV2_Deposit: [] } : { Vault: [] }));
  await assert.rejects(fetchUserVaultV2DetailsAllNetworks(user, [{ address, chainId: 1 }]), /details are unavailable/);
});

test('positions show non-owner holdings, confirm indexed candidates onchain, and preserve data on failed refresh', async (t) => {
  const exitedAddress = '0xce13e39534082fcf8f13f6d84e6d95414d14271e';
  const { decodeFunctionData, encodeFunctionResult, multicall3Abi } = require('viem');
  const { vaultv2Abi } = require('../src/abis/vaultv2');
  const shares = 5961491832005351266095n;
  let fail = false;
  let rpcAttempts = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!init?.body) {
      return Response.json({
        data: [
          { vault_address: address, chain_id: 1 },
          { vault_address: exitedAddress, chain_id: 1 },
        ],
        cursor: null,
      });
    }
    const { query, params, id } = JSON.parse(init.body);
    if (query) {
      const data = query.includes('UserVaultDeposits')
        ? { VaultV2_Deposit: [] }
        : { Vault: [vault, { ...vault, id: `1_${exitedAddress}`, vaultAddress: exitedAddress }] };
      return Response.json({ data });
    }
    assert.equal(new URL(url).href, 'https://vault-rpc.invalid/');
    rpcAttempts++;
    if (fail) return new Response(null, { status: 429 });
    const {
      args: [calls],
    } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
    const results = calls.map(({ target, callData }) => {
      const { functionName, args } = decodeFunctionData({ abi: vaultv2Abi, data: callData });
      const active = target.toLowerCase() === address;
      if (functionName === 'balanceOf') {
        assert.equal(args[0].toLowerCase(), user);
      } else {
        assert.equal(functionName, 'previewRedeem');
        assert.equal(active, true);
        assert.deepEqual(args, [shares]);
      }
      const result = functionName === 'balanceOf' ? (active ? shares : 0n) : 6028949143n;
      return { success: true, returnData: encodeFunctionResult({ abi: vaultv2Abi, functionName, result }) };
    });
    return Response.json({
      jsonrpc: '2.0',
      id,
      result: encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results }),
    });
  });
  const query = holdingsQuery(createClient(t));
  const data = await query.fetch();
  assert.equal(data.length, 1);
  assert.equal(data[0].address, address);
  assert.notEqual(data[0].owner, user);
  assert.equal(data[0].balance, 6028949143n);
  assert.equal(rpcAttempts, 2);
  fail = true;
  t.mock.method(console, 'error', () => {});
  await assert.rejects(query.fetch(), /429/);
  assert.equal(rpcAttempts, 3, 'a 429 must not replay the multicall inside viem');
  assert.equal(query.state.data, data);
  assert.equal(query.state.status, 'error');
});

test('a vault RPC outage uses the existing holder page for display and restores verified balances on recovery', async (t) => {
  const { encodeAbiParameters, encodeFunctionResult, multicall3Abi } = require('viem');
  let mode = 'offline';
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (!init?.body) {
      reads++;
      return Response.json({
        data: [{ vault_address: address, chain_id: 1, shares: '35', assets: '7719' }],
        cursor: null,
      });
    }
    const { query, id } = JSON.parse(init.body);
    if (query) return Response.json({ data: query.includes('UserVaultDeposits') ? { VaultV2_Deposit: [] } : { Vault: [vault] } });
    if (mode === 'offline') return new Response(null, { status: 401 });
    const returnData = encodeAbiParameters([{ type: 'uint256' }], [0n]);
    const result = encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: [{ success: true, returnData }] });
    return Response.json({ jsonrpc: '2.0', id, result });
  });
  const query = holdingsQuery(createClient(t));
  const data = await query.fetch();
  assert.equal(reads, 1);
  assert.equal(data[0].balance, 7719n);
  assert.equal(data[0].isIndexed, true);
  mode = 'exited';
  assert.deepEqual(await query.fetch(), []);
});

test('redeem failures reject and a confirmed zero skips conversion', async (t) => {
  let shares = 0n;
  const calls = t.mock.method(getClient(1), 'multicall', async ({ contracts }) => {
    if (contracts[0].functionName === 'previewRedeem') throw new Error('redeem unavailable');
    return [{ status: 'success', result: shares }];
  });
  const args = [[{ address, networkId: 1 }], user];
  assert.equal((await fetchUserVaultShares(...args)).get(getVaultReadKey(address, 1)), 0n);
  assert.equal(calls.mock.callCount(), 1);
  shares = 1n;
  await assert.rejects(fetchUserVaultShares(...args), /redeem unavailable/);
});

test('balance reads honor custom RPC and use chain-qualified keys', async (t) => {
  const { encodeFunctionResult, encodeAbiParameters, multicall3Abi } = require('viem');
  const customUrl = 'https://vault-test.invalid';
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(new URL(url).href, new URL(customUrl).href);
    return Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: encodeFunctionResult({
        abi: multicall3Abi,
        functionName: 'aggregate3',
        result: [{ success: true, returnData: encodeAbiParameters([{ type: 'uint256' }], [0n]) }],
      }),
    });
  });
  const balances = await fetchUserVaultShares([{ address, networkId: 8453 }], user, { 8453: customUrl });
  assert.equal(balances.get(getVaultReadKey(address, 8453)), 0n);
  assert.equal(balances.has(getVaultReadKey(address, 1)), false);
});

const apiMetadata = {
  address,
  chain: { id: 1 },
  asset: { address: vault.asset, symbol: 'USDC' },
  name: vault.name,
  symbol: vault.symbol,
  listed: false,
  metadata: null,
  curator: { address: user },
  curators: {
    items: [{ name: 'Curator', image: 'https://cdn.morpho.org/curator.svg', addresses: [{ address: user.toUpperCase() }] }],
  },
};

test('curator branding requires one matching address within each requested vault', async (t) => {
  const other = { name: 'Other', addresses: [{ address: user }] };
  mockGraphql(t, ({ variables }) => {
    assert.deepEqual(variables.where.chainId_in, [1, 8453]);
    assert.equal(variables.where.listed, undefined);
    return {
      vaultV2s: {
        items: [
          null,
          apiMetadata,
          { ...apiMetadata, chain: { id: 8453 }, curators: { items: [...apiMetadata.curators.items, other] } },
          { ...apiMetadata, chain: { id: 137 } },
        ],
      },
    };
  });
  const metadata = await fetchMorphoVaultV2Metadata([
    { address: address.toUpperCase(), networkId: 1 },
    { address, chainId: 8453 },
    { address, chainId: 31337 },
  ]);
  assert.equal(metadata.length, 2);
  assert.deepEqual(metadata[0].curator, { name: 'Curator', image: 'https://cdn.morpho.org/curator.svg' });
  assert.equal(metadata[0].listed, false);
  assert.equal(metadata[1].curator, undefined);
});

test('vault icons prefer curator artwork and fall back to the asset without a nested token tooltip', () => {
  const { VaultIcon } = require('../src/features/autovault/components/vault-icon');
  const client = new QueryClient();
  const icon = (props) =>
    renderToString(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(VaultIcon, { address, asset: vault.asset, chainId: 1, alt: 'Vault', size: 20, ...props }),
      ),
    );
  const imageSrc = 'https://cdn.morpho.org/vault.svg';
  const curatorImage = 'https://cdn.morpho.org/curator.svg';
  assert.match(icon({ imageSrc, curatorImage }), /src="https:\/\/cdn\.morpho\.org\/curator.svg"/);
  assert.match(
    icon({ imageSrc, curatorImage: 'https://cdn.morpho.org.example.com/unsafe' }),
    /src="https:\/\/cdn\.morpho\.org\/vault.svg"/,
  );
  const fallback = icon({ imageSrc: 'http://cdn.morpho.org/example.svg' });
  assert.match(fallback, /alt="USDC"/);
  assert.doesNotMatch(fallback, /cdn\.morpho\.org|<svg/);
  client.clear();
});

test('Trusted By follows the listed directory across pages, chains, and delistings', async (t) => {
  const { fetchListedVaultsV2 } = require('../src/data-sources/morpho-api/vaults');
  const { buildListedVaultMap, getTrustedVaultsForMarket } = require('../src/utils/vaults');
  const row = { vault_address: address, asset_address: vault.asset, name: 'Listed', symbol: 'L', curator: user };
  const cursors = [];
  const get = t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    assert.equal(url.pathname, '/v0/vaults-v2');
    const cursor = url.searchParams.get('cursor');
    cursors.push(cursor);
    return Response.json({ data: [{ ...row, chain_id: cursor ? 1 : 8453 }], cursor: cursor ? null : 'next/+' });
  });
  const catalog = await fetchListedVaultsV2();
  assert.deepEqual(cursors, [null, 'next/+']);
  const market = { uniqueKey: '0xab', morphoBlue: { chain: { id: 1 } }, supplyingVaults: [{ address: user }, { address }] };
  const supplier = { chainId: 1, marketId: '0xab', vaultAddress: address.toUpperCase() };
  const v1 = { address: user, chainId: 1, name: 'Legacy', assetAddress: vault.asset };
  const lookup = (v2, positions) => getTrustedVaultsForMarket(market, buildListedVaultMap([v1], v2), positions).map((v) => v.name);
  assert.deepEqual(lookup(catalog, [supplier, supplier]), ['Legacy', 'Listed']);
  assert.deepEqual(
    lookup(catalog, [
      { ...supplier, chainId: 8453 },
      { ...supplier, marketId: '0xff' },
    ]),
    ['Legacy'],
  );
  assert.deepEqual(lookup(catalog.slice(0, 1), [supplier]), ['Legacy']);
  get.mock.mockImplementation(async () => Response.json({ data: [], cursor: null }));
  assert.deepEqual(lookup(await fetchListedVaultsV2(), [supplier]), ['Legacy']);
  get.mock.mockImplementation(async () => Response.json({ data: [{}], cursor: null }));
  await assert.rejects(fetchListedVaultsV2());
  get.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await assert.rejects(fetchListedVaultsV2(), /503/);
});

test('large vault portfolios do not exceed the 100-address metadata filter', async (t) => {
  const vaults = Array.from({ length: 101 }, (_, index) => ({ address: `0x${index.toString(16).padStart(40, '0')}`, chainId: 1 }));
  const batches = [];
  mockGraphql(t, ({ variables }) => {
    batches.push(variables.where.address_in);
    return { vaultV2s: { items: variables.where.address_in.map((address) => ({ ...apiMetadata, address })) } };
  });
  const result = await fetchMorphoVaultV2Metadata([...vaults, vaults[0]]);
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [100, 1],
  );
  assert.deepEqual(
    result.map((vault) => vault.address),
    vaults.map((vault) => vault.address),
  );
});

test('vault metadata distinguishes confirmed absence from unavailable data through the shared fetcher', async (t) => {
  let payload;
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  for (const absent of [{ data: { vaultV2s: { items: [] } } }, { data: null, errors: [{ status: 'NOT_FOUND' }] }]) {
    payload = absent;
    assert.deepEqual(await fetchMorphoVaultV2Metadata([{ address, chainId: 1 }]), []);
  }
  for (const unavailable of [
    { data: {} },
    { data: { vaultV2s: null } },
    { data: { vaultV2s: { items: null } } },
    { data: { vaultV2s: { items: {} } } },
    { data: null, errors: [{ status: 'NOT_FOUND' }, { message: 'Rate limited' }] },
  ]) {
    payload = unavailable;
    await assert.rejects(fetchMorphoVaultV2Metadata([{ address, chainId: 1 }]));
  }
  payload = { data: { vaultV2s: { items: [apiMetadata] } }, errors: [{ status: 'NOT_FOUND' }] };
  assert.equal((await fetchMorphoVaultV2Metadata([{ address, chainId: 1 }])).length, 1);
});

const findToken = (tokenAddress, chainId) =>
  supportedTokens.find((token) =>
    token.networks.some((network) => network.chain.id === chainId && network.address.toLowerCase() === tokenAddress.toLowerCase()),
  );

test('asset summaries combine market and vault USDC across networks using each network price', () => {
  const baseUsdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
  const positions = [
    {
      state: { supplyAssets: '10000000' },
      market: { loanAsset: { address: vault.asset, symbol: 'USDC', decimals: 6 }, morphoBlue: { chain: { id: 1 } } },
    },
  ];
  const prices = new Map([
    [getTokenPriceKey(vault.asset, 1), 0.99],
    [getTokenPriceKey(baseUsdc, 8453), 1.01],
  ]);
  const items = calculateAssetBreakdown(positions, [{ asset: baseUsdc, networkId: 8453, balance: 20000000n }], prices, findToken);
  const before = structuredClone(items);
  const summary = groupAssetBreakdown(items, findToken);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].balance, 30);
  assert.ok(Math.abs(summary[0].usdValue - 30.1) < 0.000001);
  assert.equal(summary[0].supplyMarketCount, 1);
  assert.equal(summary[0].vaultCount, 1);
  assert.deepEqual(items, before);
});

test('asset summaries do not merge unrelated tokens just because their tickers match', () => {
  const item = {
    tokenAddress: vault.asset,
    chainId: 1,
    symbol: 'USDC',
    balance: 10,
    price: 1,
    usdValue: 10,
    supplyMarketCount: 1,
    vaultCount: 0,
    borrowMarketCount: 0,
  };
  const summary = groupAssetBreakdown([item, { ...item, tokenAddress: address, chainId: 8453 }], findToken);
  assert.equal(summary.length, 2);
  assert.equal(
    summary.reduce((total, asset) => total + asset.usdValue, 0),
    20,
  );
  assert.deepEqual(groupAssetBreakdown([], findToken), []);
});

function vaultCapQuery(t) {
  const { encodeAbiParameters, parseAbiParameters } = require('viem');
  const { useVaultAllocations } = require('../src/hooks/useVaultAllocations');
  const { parseCapIdParams } = require('../src/utils/morpho');
  const client = createClient(t);
  client.setDefaultOptions({ queries: { retry: 2, retryDelay: 0 } });
  const params = parseAbiParameters(
    'string, address, (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)',
  );
  const markets = Array.from({ length: 6 }, (_, i) => {
    const collateralToken = `0x${i.toString(16).padStart(40, 'c')}`;
    const idParams = encodeAbiParameters(params, [
      'this/marketParams',
      address,
      { loanToken: vault.asset, collateralToken, oracle: address, irm: user, lltv: 860000000000000000n },
    ]);
    return { idParams, marketId: parseCapIdParams(idParams).marketId, collateralToken };
  });
  client.setQueryData(['vault-v2-data', address, 1], { capsData: { marketCaps: [...markets, markets[0]] } });
  function Hook() {
    useVaultAllocations({ vaultAddress: address, chainId: 1 });
    return null;
  }
  renderToString(
    React.createElement(QueryClientProvider, { client }, React.createElement(CustomRpcProvider, null, React.createElement(Hook))),
  );
  return { query: client.getQueryCache().find({ queryKey: ['vault-cap-markets'], exact: false }), markets };
}

test('six vault caps share a single indexed batch and one token metadata request', async (t) => {
  const { query, markets } = vaultCapQuery(t);
  const requests = [];
  const rows = markets.map(({ marketId, collateralToken }) => ({
    chainId: 1,
    marketId,
    collateralToken,
    loanToken: vault.asset,
    oracle: address,
    irm: user,
    lltv: '860000000000000000',
    totalSupplyAssets: '1000',
    totalBorrowAssets: '500',
    totalSupplyShares: '1000000',
    totalBorrowShares: '500000',
    collateralAssets: '1000',
    lastUpdate: '1750000000',
    fee: '0',
    rateAtTarget: '0',
  }));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { variables, tokens } = JSON.parse(init.body);
    requests.push({ url, variables, tokens });
    if (variables) return Response.json({ data: { Market: rows } });
    return Response.json({
      tokens: Object.fromEntries(
        tokens.map(({ chainId, address: token }) => [
          `${chainId}:${token}`,
          {
            token: { id: token, address: token, name: 'Token', symbol: 'TEST', decimals: 6 },
            isRecognized: false,
          },
        ]),
      ),
    });
  });
  const result = await query.fetch();
  assert.equal(result.size, 6);
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requests[0].variables.ids,
    markets.map(({ marketId }) => `1_${marketId}`),
  );
  assert.equal(requests[1].url, 'https://data.invalid/v1/tokens/metadata');
  assert.equal(requests[1].tokens.length, 6);
});

test('vault fallback cannot substitute a different chain or replay a failed cap batch', async (t) => {
  const { query, markets } = vaultCapQuery(t);
  t.mock.method(console, 'warn', () => {});
  const requests = [];
  let wrongChain = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { variables } = JSON.parse(init.body);
    requests.push(variables);
    if (url === 'https://monarch-test.invalid') return new Response(null, { status: 503 });
    const items = markets.map(({ marketId, collateralToken }, i) => ({
      uniqueKey: marketId.toUpperCase(),
      morphoBlue: { chain: { id: wrongChain && i === 0 ? 8453 : 1 } },
      loanAsset: { address: vault.asset },
      collateralAsset: { address: collateralToken },
      irmAddress: user,
      state: { apyAtTarget: 0 },
    }));
    items.push({ ...items[0], uniqueKey: `0x${'ff'.repeat(32)}` }, { ...items[0], morphoBlue: null });
    return Response.json({ data: { markets: { items } } });
  });
  const previous = await query.fetch();
  assert.equal(previous.size, markets.length);
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requests[1].where.selector_in,
    markets.map(({ marketId }) => ({ chainId: 1, marketId })),
  );
  wrongChain = true;
  await assert.rejects(query.fetch(), /Failed to resolve vault cap markets/);
  assert.equal(requests.length, 4);
  assert.equal(query.state.data, previous);
});

test('a borrow plan uses only authorized vaults and becomes unusable after a failed refresh', async (t) => {
  const { useMarketLiquiditySourcing } = require('../src/hooks/useMarketLiquiditySourcing');
  const { PUBLIC_ALLOCATOR_ADDRESSES } = require('../src/constants/public-allocator');
  const target = `0x${'ab'.repeat(32)}`;
  const source = `0x${'cd'.repeat(32)}`;
  const market = {
    uniqueKey: target,
    supplyingVaults: [{ address: user }, { address }],
    loanAsset: { address: vault.asset },
    oracleAddress: address,
    irmAddress: user,
    lltv: '0',
  };
  const allocation = [target, source].map((uniqueKey) => ({
    market: { uniqueKey, loanAsset: market.loanAsset, irmAddress: user, lltv: '0', state: { liquidityAssets: '50' } },
    supplyAssets: '30',
    supplyCap: '100',
  }));
  const items = market.supplyingVaults.map((v) => ({ ...v, asset: market.loanAsset, state: { allocation } }));
  mockGraphql(t, () => ({ vaults: { items } }));
  const rpc = t.mock.method(getClient(1), 'multicall', async ({ contracts }) => {
    if (contracts[0].functionName === 'isAllocator') {
      assert.ok(contracts.every((c) => c.args[0] === PUBLIC_ALLOCATOR_ADDRESSES[1]));
      return [false, true];
    }
    assert.ok(contracts.every((c) => c.address === PUBLIC_ALLOCATOR_ADDRESSES[1] && c.args[0] === address));
    return contracts[0].functionName === 'fee'
      ? [7n]
      : [
          [12n, 0n],
          [0n, 17n],
        ];
  });
  const client = createClient(t);
  let liquidity;
  function Probe() {
    liquidity = useMarketLiquiditySourcing(market, 1);
    return null;
  }
  const render = () =>
    renderToString(
      React.createElement(QueryClientProvider, { client }, React.createElement(CustomRpcProvider, null, React.createElement(Probe))),
    );
  render();
  const query = client.getQueryCache().find({ queryKey: ['public-allocator-vaults'], exact: false });
  await query.fetch();
  render();
  assert.equal(liquidity.totalAvailableExtraLiquidity, 12n);
  const { computeReallocation } = liquidity;
  const plan = computeReallocation(12n);
  assert.equal(plan.vaultAddress, address);
  assert.equal(plan.fee, 7n);
  assert.equal(plan.withdrawals[0].sortKey, source);
  rpc.mock.mockImplementation(async () => {
    throw new Error('Role unavailable');
  });
  await assert.rejects(query.fetch(), /Role unavailable/);
  assert.equal(computeReallocation(12n), null);
  render();
  assert.equal(liquidity.canSourceLiquidity, false);
});

test('small token amounts keep the less-than sign and threshold together in narrow cells', () => {
  const { formatReadableTokenAmount } = require('../src/utils/balance');
  assert.equal(formatReadableTokenAmount('0.000001'), '<\u00a00.0001');
  assert.equal(formatReadableTokenAmount(0.001, { minDisplayDecimals: 2 }), '<\u00a00.01');
  assert.equal(formatReadableTokenAmount(0.0001), '0.0001');
  assert.equal(formatReadableTokenAmount(0), '0');
});

test('blacklisted positions are counted before filtering and excluded from balances and yield by default', async (t) => {
  const { default: useUserPositions, positionKeys } = require('../src/hooks/useUserPositions');
  const { blacklistedMarkets } = require('../src/utils/markets');
  const { calculatePortfolioValue, calculatePortfolioAnalytics } = require('../src/utils/portfolio');
  const { BlacklistedPositionsToggle } = require('../src/features/positions/components/blacklisted-positions-toggle');
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const client = createClient(t);
  const regular = { chainId: 1, marketUniqueKey: `0x${'cd'.repeat(32)}` };
  const blocked = { chainId: 1, marketUniqueKey: blacklistedMarkets[0].toUpperCase() };
  const marketHints = [regular, blocked, { ...blocked, marketUniqueKey: blocked.marketUniqueKey.toLowerCase() }];
  let result;
  function Probe() {
    result = useUserPositions(user, true, undefined, { marketHints, sourceMarketKeysProvided: true });
    return React.createElement(
      TooltipProvider,
      null,
      React.createElement(BlacklistedPositionsToggle, { count: result.blacklistedPositionCount }),
    );
  }
  const render = () => renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
  const request = t.mock.method(globalThis, 'fetch', () => assert.fail('Counting hidden markets must not start a provider read'));
  assert.equal(render(), '');
  const discovery = client.getQueryCache().find({ queryKey: positionKeys.initialData(user), exact: false });
  const raw = await discovery.fetch();
  assert.equal(raw.finalMarketKeys.length, 2);
  assert.match(render(), /Show 1 blacklisted position"/);

  // A previous balance snapshot may still contain the hidden market during a refresh.
  const key = [...positionKeys.enhanced(user, { finalMarketKeys: [regular] }, true), {}];
  const positions = [regular, blocked].map(({ marketUniqueKey }, i) => ({
    market: {
      uniqueKey: marketUniqueKey,
      morphoBlue: { chain: { id: 1 } },
      irmAddress: user,
      loanAsset: { address: vault.asset, decimals: 6 },
      collateralAsset: { address },
    },
    state: { supplyAssets: '1000000000', borrowAssets: i ? '300000000' : '0' },
    earned: i ? '21650000' : '134000',
    avgCapital: '1000000000',
    effectiveTime: 86400,
  }));
  client.setQueryData(key, { positions, incomplete: false });
  render();
  const prices = new Map([[getTokenPriceKey(vault.asset, 1), 1]]);
  assert.equal(result.data.length, 1);
  assert.equal(calculatePortfolioValue(result.data, [], prices).total, 1000);
  assert.equal(calculatePortfolioValue(result.data, [], prices).breakdown.nativeBorrows, 0);
  assert.ok(calculatePortfolioAnalytics(positions, [], prices).annualizedApy > 50);
  assert.equal(calculatePortfolioAnalytics(result.data, [], prices).annualizedApy.toFixed(4), '0.0501');
  assert.equal(discovery.state.data.finalMarketKeys.length, 2);
  discovery.setData({ finalMarketKeys: [blocked, { ...blocked, chainId: 8453 }] });
  assert.match(render(), /Show 2 blacklisted positions"/);
  assert.equal(result.data.length, 0);
  discovery.setData({ finalMarketKeys: [regular] });
  assert.equal(render(), '');
  assert.equal(request.mock.callCount(), 0);
});

test('legacy wUSDL position reporting uses the original scale without changing current token or visibility settings', () => {
  const { calculatePortfolioValue, calculateDebtBreakdown } = require('../src/utils/portfolio');
  const { groupPositionsByLoanAsset, buildBorrowPositionRows } = require('../src/utils/positions');
  const { getPositionLoanDecimals, blacklistedMarkets } = require('../src/utils/markets');
  const { findToken } = require('../src/utils/tokens');
  const token = '0x7751e2f4b8ae93ef6b79d86419d42fe3295a4559';
  const uniqueKey = '0x394494c539655eb489089b33eba5119ff7e322646cac3fa3e817814164bab094';
  assert.ok(blacklistedMarkets.includes(uniqueKey));
  const market = {
    uniqueKey: uniqueKey.toUpperCase(),
    loanAsset: { address: token, symbol: 'wUSDL', decimals: 6 },
    morphoBlue: { chain: { id: 1 } },
    state: { supplyApy: 0 },
    warnings: [],
  };
  const positions = [
    {
      market,
      state: {
        supplyAssets: '41000000000000000000',
        supplyShares: '2',
        borrowAssets: '1000000000000000000',
        borrowShares: '1',
        collateral: '0',
      },
      earned: 0n,
      avgCapital: 0n,
      actualApy: 0,
    },
  ];
  const prices = new Map([[getTokenPriceKey(token, 1), 1]]);
  assert.equal(calculatePortfolioValue(positions, [], prices).total, 41);
  assert.equal(calculateAssetBreakdown(positions, [], prices)[0].balance, 41);
  assert.equal(calculateDebtBreakdown(positions, prices)[0].balance, 1);
  assert.equal(buildBorrowPositionRows(positions)[0].borrowAmount, 1);
  const [group] = groupPositionsByLoanAsset(positions, {});
  assert.equal(group.totalSupply, 41);
  assert.equal(group.loanAssetDecimals, 6); // Amount entry for transfers uses current token units.
  assert.equal(getPositionLoanDecimals({ ...market, morphoBlue: { chain: { id: 8453 } } }), 6);
  assert.equal(getPositionLoanDecimals({ ...market, uniqueKey: '0x123' }), 6);
  const { getGroupedEarnings } = require('../src/utils/positions');
  const { getGroupReportingDecimals } = require('../src/utils/markets');
  const legacy = { ...positions[0], earned: String(10n ** 18n), avgCapital: String(41n * 10n ** 18n), effectiveTime: 31536000 };
  const current = {
    ...legacy,
    market: { ...market, uniqueKey: `0x${'c'.repeat(64)}` },
    state: { ...legacy.state, supplyAssets: '2000000', borrowAssets: '2000000' },
    earned: '2000000',
    avgCapital: '2000000',
  };
  for (const mixed of [
    [legacy, current],
    [current, legacy],
  ]) {
    const vaults = [{ asset: token, networkId: 1, balance: 3000000n }];
    assert.equal(calculatePortfolioValue(mixed, vaults, prices, findToken).total, 46);
    assert.equal(calculateAssetBreakdown(mixed, vaults, prices, findToken)[0].balance, 46);
    assert.equal(calculateDebtBreakdown(mixed, prices)[0].balance, 3);
    const [mixedGroup] = groupPositionsByLoanAsset(mixed, { 1: { timestamp: 1 } }, { 1: 31536001 });
    assert.equal(mixedGroup.totalSupply, 43);
    assert.equal(getGroupReportingDecimals(mixedGroup), 18);
    assert.equal(getGroupedEarnings(mixedGroup), 3n * 10n ** 18n);
    assert.ok(Math.abs(mixedGroup.actualApy - 3 / 43) < 1e-10);
  }
  assert.equal(findToken(token, 1).decimals, 6);
});

test('Blue and Midnight keep fractional LLTVs and distinct oracle links before vendor metadata arrives', (t) => {
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const { MarketIdentity, MarketIdentityFocus, MarketIdentityMode } = require('../src/features/markets/components/market-identity');
  const { VaultCollateralIdentity } = require('../src/features/vault/components/vault-position-parts');
  const client = createClient(t);
  const token = { address: vault.asset, symbol: 'USDC' };
  const blueOracle = '0x2222222222222222222222222222222222222222';
  const midnightOracle = '0x3333333333333333333333333333333333333333';
  const render = (child) =>
    renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(TooltipProvider, null, child))).replaceAll(
      '<!-- -->',
      '',
    );
  const blue = render(
    React.createElement(MarketIdentity, {
      market: { collateralAsset: { address, symbol: 'mF-ONE' }, loanAsset: token, lltv: '915000000000000000', oracleAddress: blueOracle },
      chainId: 1,
      focus: MarketIdentityFocus.Collateral,
      mode: MarketIdentityMode.Minimum,
      wide: true,
      showExplorerLink: true,
    }),
  );
  assert.ok(blue.includes('mF-ONE'));
  assert.ok(blue.includes('91.5% LLTV'));
  assert.ok(blue.includes(`href="https://etherscan.io/address/${blueOracle}"`));
  const midnight = render(
    React.createElement(VaultCollateralIdentity, { address: token.address, oracle: midnightOracle, chainId: 1, lltv: 980000000000000000n }),
  );
  assert.ok(midnight.includes('98% LLTV'));
  assert.ok(midnight.includes(`href="https://etherscan.io/address/${midnightOracle}"`));
  assert.ok(!midnight.includes('1:1'));
});

test('Positions allocation rings retain the optional cap and compact layout', () => {
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const { AllocationCell } = require('../src/features/positions/components/allocation-cell');
  const cell = renderToString(
    React.createElement(
      TooltipProvider,
      null,
      React.createElement(AllocationCell, { amount: 20, percentage: 25, capPercentage: 80, compact: true }),
    ),
  );
  assert.match(cell, /viewBox="0 0 16 16"/);
  assert.match(cell, /stroke-linecap="round"/);
  assert.deepEqual(
    [...cell.matchAll(/stroke-dashoffset="([^"]+)"/g)].map((match) => match[1]),
    ['20', '75'],
  );
});

test('vault rings compare Blue supply and Midnight net credit with the same total assets', (t) => {
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const { PositionAmount, VaultCollateralIdentity } = require('../src/features/vault/components/vault-position-parts');
  const client = createClient(t);
  const render = (child) =>
    renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(TooltipProvider, null, child)));
  const value = (kind, amount, totalAssets, estimated) =>
    render(
      React.createElement(PositionAmount, {
        chainId: 1,
        kind,
        amount,
        totalAssets,
        estimated,
        asset: { address: vault.asset, symbol: 'USDC', decimals: 6 },
      }),
    );

  const blue = value('Blue', 10000000000000n, 32000000000000n);
  const midnight = value('Midnight', 2000000000000n, 32000000000000n);
  for (const markup of [blue, midnight]) {
    assert.match(markup, /pathLength="100"/);
    assert.match(markup, /stroke-linecap="butt"/);
  }
  assert.match(blue, /stroke-dashoffset="68\.75"/);
  assert.match(midnight, /stroke-dashoffset="93\.75"/);
  assert.ok(midnight.includes('Due to vault at maturity'));
  assert.ok(!blue.includes('Due to vault at maturity'));
  assert.ok(blue.includes('31.25% of current vault assets'));
  assert.ok(midnight.includes('6.25% of current vault assets'));
  assert.ok(midnight.includes('title="2,000,000 USDC"'));
  assert.ok(midnight.includes('alt="USDC"'));
  assert.ok(!midnight.includes('>2,000,000 USDC<'));
  assert.ok(value('Blue', 1n, 4n, true).includes('≈ 25%'));
  const aboveTotal = value('Midnight', 101n, 100n);
  assert.ok(aboveTotal.includes('101% of current vault assets'));
  assert.match(aboveTotal, /stroke-dashoffset="0"/);
  assert.match(value('Blue', 0n, 100n), /stroke-dashoffset="100"/);
  for (const markup of [value('Blue', 1n, 0n), value('Midnight', 100n, undefined), value('Blue', null, 100n)]) {
    assert.doesNotMatch(markup, /stroke-dashoffset|of current vault assets|NaN|Infinity/);
  }
  const fixed = render(
    React.createElement(VaultCollateralIdentity, {
      address: vault.asset,
      oracle: address,
      chainId: 1,
      lltv: 980000000000000000n,
      fixed: true,
    }),
  );
  assert.ok(fixed.includes('View fixed-price oracle'));
  assert.match(fixed, /<a [^>]*aria-label="View fixed-price oracle[^>]*class="[^"]*text-secondary/);
  assert.ok(fixed.includes(`href="https://etherscan.io/address/${address}"`));
  assert.ok(!fixed.includes('>1:1<'));
});

test('position timestamps can omit seconds without changing the selected zone or other time displays', () => {
  const { formatTimeInTimeZone, formatDateTimeInTimeZone } = require('../src/utils/timezone');
  const opened = new Date('2026-12-21T14:08:11Z');
  assert.equal(formatTimeInTimeZone(opened, 'Asia/Taipei', 'minute'), '22:08 GMT+8');
  assert.equal(formatTimeInTimeZone(opened, 'Asia/Taipei'), '22:08:11 GMT+8');
  assert.equal(formatDateTimeInTimeZone(opened, 'Asia/Taipei'), '2026-12-21 22:08:11 GMT+8');
});

test('a timelock reduction has an accessible explanation and a permanent abdication stays labelled', () => {
  const { VaultGovernance } = require('../src/features/vault/components/vault-governance');
  const timelocks = [
    { function_name: 'decreaseTimelock', timelock_seconds: 0n, is_abdicated: false },
    { function_name: 'setAdapterRegistry', timelock_seconds: 0n, is_abdicated: true },
  ];
  const page = renderToString(React.createElement(VaultGovernance, { chainId: 1, configuration: { timelocks }, pending: [] }));
  assert.match(page, /aria-label="How timelock reductions work"/);
  assert.match(page, />Abdicated</);
  assert.doesNotMatch(page, /Target[’']s delay|Immediate/);
  assert.ok(page.indexOf('No pending changes') > page.indexOf('Abdicated'));
});

test('the address and market search fields use matching text, with a borderless address variant', () => {
  const { SearchField } = require('../src/components/ui/search-field');
  const render = (variant) => renderToString(React.createElement(SearchField, { variant, 'aria-label': 'Search' }));
  const markets = render('outlined');
  const positions = render('quiet');
  assert.match(markets, /border-border/);
  assert.doesNotMatch(positions, /border-border|inset-shadow|underline/);
  const input = (markup) => markup.match(/<input[^>]*>/)?.[0];
  assert.match(input(positions), /spellCheck="false"/i);
  assert.match(input(positions), /font-zen text-sm leading-5/);
  assert.equal(input(positions), input(markets));
});

test('Blue rows show the token pair and internal market link without a disclosure or click handler', (t) => {
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const { TableRow } = require('../src/components/ui/table');
  const { VaultPositions } = require('../src/features/vault/components/vault-positions');
  const client = createClient(t);
  const marketId = `0x${'ad'.repeat(32)}`;
  const market = { marketId, collateralAddress: address, oracleAddress: user, lltv: 860000000000000000n, supplyAssets: 1000000n };
  const element = React.createElement(VaultPositions, {
    vaultAddress: address,
    chainId: 1,
    adapters: [{ address: user, target: 'blue_market', markets: [market], realAssets: 1000000n }],
    asset: { address: vault.asset, symbol: 'USDC', decimals: 6 },
    totalAssets: 2000000n,
    loading: false,
  });
  const rows = t.mock.method(TableRow, 'render');
  const html = renderToString(
    React.createElement(
      WagmiProvider,
      { config },
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(CustomRpcProvider, null, React.createElement(TooltipProvider, null, element)),
      ),
    ),
  ).replaceAll('<!-- -->', '');
  assert.match(html, /Blue positions/);
  assert.match(html, /USDC.*86% LLTV/);
  assert.ok(html.includes(`href="/market/1/${marketId}"`));
  assert.doesNotMatch(html, /Position details for market/);
  assert.ok(rows.mock.calls.length >= 2);
  for (const {
    arguments: [props],
  } of rows.mock.calls) {
    assert.equal(props.onClick, undefined);
    assert.equal(props['aria-expanded'], undefined);
  }
});

test('Midnight rows link the short ID to that market on Morpho and only show configured gates', (t) => {
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const { MidnightPositions } = require('../src/features/vault/components/midnight-positions');
  const client = createClient(t);
  const marketId = `0x${'ad'.repeat(32)}`;
  const zero = `0x${'0'.repeat(40)}`;
  const identity = { chainId: 1, marketId, marketFamilyId: `0x${'cd'.repeat(32)}`, loanToken: vault.asset, maturity: 1801234800 };
  const prefix = ['vault-overview', 1, address, 'midnight'];
  client.setQueryData([...prefix, user, vault.asset], [{ ...identity, userAddress: user, effectiveApr: 0.05, netCredit: 1000000n }]);
  const render = (overrides) => {
    const market = { ...identity, collaterals: [], enterGate: zero, liquidatorGate: zero, ...overrides };
    client.setQueryData([...prefix, 'markets', [marketId]], new Map([[marketId, market]]));
    const element = React.createElement(MidnightPositions, {
      vaultAddress: address,
      chainId: 1,
      adapters: [user],
      asset: { address: vault.asset, symbol: 'USDC', decimals: 6 },
      totalAssets: 2000000n,
    });
    return renderToString(
      React.createElement(QueryClientProvider, { client }, React.createElement(TooltipProvider, null, element)),
    ).replaceAll('<!-- -->', '');
  };
  const { TableRow } = require('../src/components/ui/table');
  const rowRenders = t.mock.method(TableRow, 'render');
  const plain = render({});
  const summary = rowRenders.mock.calls.find(({ arguments: [props] }) => props['aria-expanded'] === false);
  assert.equal(typeof summary?.arguments[0].onClick, 'function');
  assert.match(plain, /aria-label="Position details for market /);
  const loan = {
    token: vault.asset,
    oracle: '0x8d1a84515b54c58bac3b18315b6b1f17da5cf6ca',
    lltv: 980000000000000000n,
    liquidationCursor: 300000000000000000n,
  };
  const primary = { ...loan, token: address, oracle: user, lltv: 860000000000000000n };
  const compact = render({ collaterals: [loan, primary] });
  assert.match(compact, /86% LLTV/);
  assert.doesNotMatch(compact, /98% LLTV|Also accepts|Lending trades/);
  assert.match(render({ collaterals: [{ ...loan, liquidationCursor: 1n }, primary] }), /98% LLTV/);
  assert.ok(plain.includes(`href="https://markets.morpho.org/fixed/ethereum/${marketId}"`));
  assert.ok(plain.includes('>adadad<'));
  assert.doesNotMatch(plain, /Entry Gate|Liquidator Gate|Listed on Morpho|Market ID/);
  const gated = render({ liquidatorGate: address });
  assert.ok(gated.includes('Liquidator Gate'));
  assert.ok(gated.includes(`href="https://etherscan.io/address/${address}"`));
  assert.ok(!gated.includes('Entry Gate'));
  assert.ok(render({ enterGate: user }).includes('Entry Gate'));
  assert.ok(!render({ enterGate: user, maturity: 1 }).includes('Entry Gate'));
});

test('a recognized vault oracle opens a breakdown with real contract and feed links, without live price reads', async (t) => {
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const { OracleTypeInfo } = require('../src/features/markets/components/oracle/MarketOracle/OracleTypeInfo');
  const OracleVendorBadge = require('../src/features/markets/components/oracle-vendor-badge').default;
  const client = createClient(t);
  const render = (child) =>
    renderToString(
      React.createElement(
        WagmiProvider,
        { config },
        React.createElement(QueryClientProvider, { client }, React.createElement(TooltipProvider, null, child)),
      ),
    );
  const badge = React.createElement(OracleVendorBadge, { chainId: 1, oracleAddress: address, showBreakdown: true });
  render(badge);
  await client
    .getQueryCache()
    .find({ queryKey: ['persisted-api-response'], exact: false })
    .fetch();
  render(badge);
  const query = client
    .getQueryCache()
    .findAll({ queryKey: ['oracle-metadata'] })
    .find((q) => q.queryKey.at(-1) === 1);
  const feed = (token, symbol) => ({ address: token, provider: 'Chainlink', description: symbol, pair: [symbol, 'USD'] });
  const data = { baseFeedOne: feed(user, 'LONGASSET'), quoteFeedOne: feed(vault.asset, 'USDC') };
  client.setQueryData(query.queryKey, { oracles: [{ address, chainId: 1, type: 'standard', data }] });
  const trigger = render(badge);
  assert.match(trigger, /aria-haspopup="dialog"/);
  assert.match(trigger, /View oracle details/);
  const details = render(React.createElement(OracleTypeInfo, { chainId: 1, oracleAddress: address, metadataOnly: true }));
  for (const text of ['Standard Oracle', 'Base feed', 'LONGASSET', 'Quote feed', 'USDC']) assert.ok(details.includes(text), text);
  for (const href of [`https://etherscan.io/address/${address}`, `/feed/1/${user}`, `/feed/1/${vault.asset}`]) {
    assert.ok(details.includes(`href="${href}"`), href);
  }
  const reads = client
    .getQueryCache()
    .getAll()
    .filter((q) => ['feed-snapshot', 'readContracts'].includes(q.queryKey[0]));
  assert.ok(reads.every((q) => q.options.enabled === false));
});

test('Blue IDs navigate inside Monarch without an external arrow', () => {
  const { TooltipProvider } = require('../src/components/ui/tooltip');
  const { MarketIdBadge } = require('../src/features/markets/components/market-id-badge');
  const marketId = `0x${'de'.repeat(32)}`;
  const markup = renderToString(React.createElement(TooltipProvider, null, React.createElement(MarketIdBadge, { marketId, chainId: 1 })));
  assert.ok(markup.includes(`href="/market/1/${marketId}"`));
  assert.match(markup, /View market dedede on Monarch/);
  assert.doesNotMatch(markup, /target=|<svg|Open market/);
});

const allocationLog = {
  chainId: 1,
  vault_id: vault.id,
  account: user,
  adapter: user,
  timestamp: '1234',
  txHash: `0x${'12'.repeat(32)}`,
  id: 'log-01',
  assets: '1000000',
  paramIds: JSON.stringify([`0x${'ab'.repeat(32)}`]),
};
test('allocation history pages interleaved same-block logs with a shared exclusive cursor and adapter filter', async (t) => {
  const { fetchVaultActivity } = require('../src/data-sources/monarch-api/vault-activity');
  const logs = Array.from({ length: 16 }, (_, i) => ({ ...allocationLog, id: `log-${i + 10}` }));
  let calls = 0;
  mockGraphql(t, ({ query, variables }) => {
    calls++;
    assert.match(query, /VaultV2_Allocate/);
    assert.match(query, /VaultV2_Deallocate/);
    assert.equal(variables.vaultId, vault.id);
    assert.equal(variables.adapter, user);
    assert.equal(variables.limit, 16);
    if (calls === 1) return { incoming: logs.filter((_, i) => i % 2 === 0), outgoing: logs.filter((_, i) => i % 2 !== 0) };
    assert.equal(variables.time, '1234');
    assert.equal(variables.id, 'log-11');
    return { incoming: [logs[0]], outgoing: [] };
  });
  const scope = { chainId: 1, vault: address, adapter: user, scope: 'allocations' };
  const first = await fetchVaultActivity(scope);
  assert.equal(first.rows.length, 15);
  assert.equal(first.rows[0].action, 'Deallocate');
  assert.equal(first.rows[1].action, 'Allocate');
  assert.deepEqual(first.rows[0].capIds, JSON.parse(allocationLog.paramIds));
  assert.equal(first.rows[0].assets, 1000000n);
  const second = await fetchVaultActivity(scope, first.next);
  assert.equal(second.next, undefined);
  assert.equal(calls, 2);
  assert.deepEqual(
    [...first.rows, ...second.rows].map((r) => r.id),
    logs.map((r) => r.id).reverse(),
  );
});

test('vault flows use the owner and never share the allocation adapter filter', async (t) => {
  const { fetchVaultActivity } = require('../src/data-sources/monarch-api/vault-activity');
  mockGraphql(t, ({ query, variables }) => {
    assert.match(query, /VaultV2_Deposit/);
    assert.match(query, /VaultV2_Withdraw/);
    assert.match(query, /account: onBehalf/);
    assert.equal(variables.adapter, undefined);
    return { incoming: [allocationLog], outgoing: [{ ...allocationLog, id: 'log-02', timestamp: '1233' }] };
  });
  const { rows } = await fetchVaultActivity({ chainId: 1, vault: address, adapter: user, scope: 'flows' });
  assert.deepEqual(
    rows.map((r) => [r.action, r.account, r.adapter]),
    [
      ['Deposit', user, undefined],
      ['Withdraw', user, undefined],
    ],
  );
});

test('activity rejects the wrong scope, missing data and non-advancing pages, preserving events with unknown caps', async (t) => {
  const { fetchVaultActivity } = require('../src/data-sources/monarch-api/vault-activity');
  const pages = [
    { ...allocationLog, adapter: address },
    { ...allocationLog, vault_id: `1_${user}` },
    { ...allocationLog, assets: '-1' },
    allocationLog,
    { ...allocationLog, paramIds: 'unknown' },
  ];
  mockGraphql(t, () => ({ incoming: [pages.shift()], outgoing: [] }));
  const scope = { chainId: 1, vault: address, scope: 'allocations', adapter: user };
  for (let i = 0; i < 3; i++) await assert.rejects(fetchVaultActivity(scope));
  await assert.rejects(fetchVaultActivity(scope, { timestamp: 1234, id: 'log-01' }), /did not advance/);
  assert.deepEqual((await fetchVaultActivity(scope)).rows[0].capIds, []);
});

test('a malformed allocation amount does not move the cursor past the next valid transfer', async (t) => {
  const { fetchVaultActivity } = require('../src/data-sources/monarch-api/vault-activity');
  const logs = Array.from({ length: 16 }, (_, i) => ({ ...allocationLog, id: `log-${i + 10}`, assets: i === 1 ? 'invalid' : '1' }));
  mockGraphql(t, () => ({ incoming: logs, outgoing: [] }));
  const result = await fetchVaultActivity({ chainId: 1, vault: address, scope: 'allocations' });
  assert.equal(result.rows.length, 14);
  assert.equal(result.incomplete, true);
  assert.equal(result.next.id, 'log-11');
});

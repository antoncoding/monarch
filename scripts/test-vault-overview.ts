import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test, { afterEach, mock } from 'node:test';
import { getAddress, isHex, keccak256, zeroAddress } from 'viem';

// The shared Blue cap decoder also imports the app's network icons.
const load = createRequire(import.meta.url);
for (const extension of ['.png', '.svg', '.webp', '.jpg']) {
  load.extensions[extension] = () => undefined;
}
const { fetchVaultOverviewAllocations, fetchVaultOverviewState } = load(
  '../src/data-sources/morpho-api/vault-overview',
) as typeof import('../src/data-sources/morpho-api/vault-overview');
const { getMarketCapId, parseCapIdParams } = load('../src/utils/morpho') as typeof import('../src/utils/morpho');

afterEach(() => mock.restoreAll());

const vault = getAddress('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
const blue = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const midnight = '0xcccccccccccccccccccccccccccccccccccccccc';
const collateral = '0x1111111111111111111111111111111111111111';
const oracle = '0x2222222222222222222222222222222222222222';
const cap = { allocated_assets: '100', absolute_cap: '5000', relative_cap_wad: '500000000000000000' };
const adapterCap = { ...cap, cap_type: 'adapter', real_assets: '97' };
const blueRow = { adapter_address: blue, adapter_kind: 'morpho_market_v1_v2', target: { type: 'blue_market' } };
const midnightRow = { adapter_address: midnight, adapter_kind: 'midnight', target: { type: 'midnight' }, caps: [adapterCap] };
const identity = { chain_id: 1, vault_address: vault, last_indexed_block: '123' };
const envelope = (allocations: unknown[]) => ({ data: { ...identity, allocations } });

function market(ltv: bigint, expected: string | null, recorded: string) {
  const { params } = getMarketCapId(blue, {
    loanToken: vault,
    collateralToken: collateral,
    oracle,
    irm: zeroAddress,
    lltv: ltv,
  });
  return {
    ...cap,
    cap_type: 'market_v1',
    cap_data: params,
    market_id: parseCapIdParams(params).marketId,
    expected_supply_assets: expected,
    allocated_assets: recorded,
  };
}

test('mixed adapters use accrued assets once and retain separate Blue positions and limits', async () => {
  const lltv = 860000000000000000n;
  const marketCap = market(lltv, '104', '100');
  mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, `https://api.morpho.org/v0/vaults-v2/1:${vault.toLowerCase()}/allocations`);
    return Response.json(envelope([midnightRow, { ...blueRow, caps: [marketCap, { ...adapterCap, real_assets: '104' }] }]));
  });
  const { adapters } = await fetchVaultOverviewAllocations(1, vault);
  assert.deepEqual(
    adapters.map((item) => [item.kind, item.realAssets]),
    [
      ['midnight', 97n],
      ['morpho_market_v1_v2', 104n],
    ],
  );
  assert.equal(adapters[0].allocatedAssets, 100n);
  assert.equal(adapters[0].markets.length, 0);
  const [position] = adapters[1].markets;
  assert.equal(position.supplyAssets, 104n);
  assert.equal(position.isEstimated, false);
  assert.ok(isHex(marketCap.cap_data));
  assert.equal(position.capId, keccak256(marketCap.cap_data));
  assert.equal(position.collateralAddress, collateral);
  assert.equal(position.lltv, lltv);
  assert.equal(position.oracleAddress, oracle);
  assert.equal(position.absoluteCap, 5000n);
  assert.equal(position.relativeCapWad, 500000000000000000n);
});

test('do not mix an unrelated cap’s oracle and LLTV into a Blue market', async () => {
  const unrelated = { ...market(1n, '20', '20'), market_id: market(2n, '20', '20').market_id };
  mock.method(globalThis, 'fetch', async () => Response.json(envelope([{ ...blueRow, caps: [unrelated] }])));
  const { adapters } = await fetchVaultOverviewAllocations(1, vault);
  const [position] = adapters[0].markets;
  assert.equal(position.supplyAssets, 20n);
  assert.equal(position.collateralAddress, undefined);
  assert.equal(position.oracleAddress, undefined);
  assert.equal(position.lltv, undefined);
  assert.equal(position.capId, undefined);
});

test('an additional cap type does not hide a recognized adapter or add to its balance', async () => {
  const caps = [...midnightRow.caps, { cap_type: 'collateral', allocated_assets: '5000' }];
  mock.method(globalThis, 'fetch', async () => Response.json(envelope([{ ...midnightRow, caps }])));
  const { adapters } = await fetchVaultOverviewAllocations(1, vault);
  assert.equal(adapters[0].realAssets, 97n);
  assert.deepEqual(adapters[0].markets, []);
});

test('missing accrual, verified zero and recorded estimates remain distinct', async () => {
  const caps = [market(1n, null, '0'), market(2n, '0', '0'), market(3n, '0', '80'), market(4n, null, '40')];
  const unknown = { adapter_address: collateral, adapter_kind: 'future_adapter', target: { type: 'unknown' }, caps: [] };
  mock.method(globalThis, 'fetch', async () => Response.json(envelope([unknown, { ...blueRow, caps }])));
  const { adapters } = await fetchVaultOverviewAllocations(1, vault);
  assert.equal(adapters[0].kind, 'future_adapter');
  assert.equal(adapters[0].realAssets, null);
  assert.equal(adapters[1].realAssets, null);
  assert.deepEqual(
    adapters[1].markets.map((item) => [item.supplyAssets, item.isEstimated]),
    [
      [null, false],
      [0n, false],
      [80n, true],
      [40n, true],
    ],
  );
});

test('an empty adapter list is valid, but a mismatched, incomplete or duplicated response rejects', async () => {
  let response: unknown = envelope([]);
  mock.method(globalThis, 'fetch', async () => Response.json(response));
  assert.deepEqual((await fetchVaultOverviewAllocations(1, vault)).adapters, []);
  for (response of [
    { data: { ...identity, chain_id: 8453, allocations: [] } },
    { data: { ...identity, vault_address: blue, allocations: [] } },
    { data: identity },
    envelope([midnightRow, midnightRow]),
    envelope([{ ...midnightRow, caps: [{ ...adapterCap, real_assets: '-1' }] }]),
    envelope([{ ...midnightRow, caps: [adapterCap, adapterCap] }]),
  ]) {
    await assert.rejects(fetchVaultOverviewAllocations(1, vault));
  }
});

test('state preserves full precision and is available during an allocation outage', async () => {
  const data = {
    chain_id: 1,
    address: vault,
    last_indexed_block: '123',
    total_assets: '9007199254740997',
    allocated_assets: '9007199254740993',
    idle_assets: '4',
    withdrawable_assets: '90',
    share_price_ray: null,
  };
  mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/allocations')) return new Response(null, { status: 503 });
    assert.equal(url, `https://api.morpho.org/v1/vaults-v2/1:${vault.toLowerCase()}/state`);
    return Response.json({ data });
  });
  await assert.rejects(fetchVaultOverviewAllocations(1, vault), /503/);
  const result = await fetchVaultOverviewState(1, vault);
  assert.equal(result.totalAssets, 9007199254740997n);
  assert.equal(result.idleAssets, 4n);
  assert.equal(result.withdrawableAssets, 90n);
  assert.equal(result.sharePriceRay, null);
  data.address = blue;
  await assert.rejects(fetchVaultOverviewState(1, vault), /Mismatched/);
});

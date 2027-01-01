import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { fetchPendingVaultActions, fetchVaultGovernance } from '../src/data-sources/morpho-api/vault-governance';

const vault = `0x${'Ab'.repeat(20)}` as const;
const asset = `0x${'21'.repeat(20)}` as const;
const lock = { function_name: 'addAdapter', timelock_seconds: '0', is_abdicated: false, abdicated_at_timestamp: null };
const configuration = {
  chain_id: 1,
  address: vault,
  name: null,
  symbol: 'V',
  asset: { address: asset, decimals: 6, symbol: 'USDC' },
  management_fee_wad: '63419583',
  performance_fee_wad: '50000000000000000',
  governance: { timelocks: [lock] },
};

afterEach(() => mock.restoreAll());

test('uses the selected vault, annualizes only the management fee and keeps missing fees distinct from zero', async () => {
  const responses = [configuration, { ...configuration, management_fee_wad: null, performance_fee_wad: '0' }];
  mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(new URL(url).pathname, `/v0/vaults-v2/1:${vault.toLowerCase()}`);
    return Response.json({ data: responses.shift() });
  });

  const data = await fetchVaultGovernance(1, vault);
  assert.equal(data.performanceFee, 0.05);
  assert.equal(data.annualManagementFee?.toFixed(5), '0.00200');
  assert.equal(data.timelocks[0].timelock_seconds, 0n);
  assert.deepEqual(data.asset, configuration.asset);
  const missing = await fetchVaultGovernance(1, vault);
  assert.equal(missing.annualManagementFee, null);
  assert.equal(missing.performanceFee, 0);
});

test('rejects another vault, a different chain, and a malformed timelock instead of reporting zero delay', async () => {
  const invalid = [{ address: asset }, { chain_id: 8453 }, { governance: { timelocks: [{ ...lock, timelock_seconds: null }] } }];
  const responses = invalid.map((changes) => Response.json({ data: { ...configuration, ...changes } }));
  mock.method(globalThis, 'fetch', async () => responses.shift());
  for (const _ of invalid) await assert.rejects(fetchVaultGovernance(1, vault));
});

test('pending actions follow cursors and order unknown proposals by earliest execution', async () => {
  const action = {
    action_type: 'unknown',
    parameters: null,
    submitted_transaction_hash: `0x${'11'.repeat(32)}`,
    executable_at_timestamp: 1_800_000_000,
  };
  mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(pathname, `/v0/vaults-v2/1:${vault.toLowerCase()}/pending-governance-actions`);
    if (searchParams.get('cursor') === 'next') return Response.json({ data: [action], cursor: null });
    return Response.json({ data: [{ ...action, executable_at_timestamp: 1_900_000_000 }], cursor: 'next' });
  });
  const actions = await fetchPendingVaultActions(1, vault);
  assert.equal(actions.length, 2);
  assert.deepEqual(actions[0], action);
});

test('only a terminal empty page confirms no pending changes', async () => {
  const pages = [
    Response.json({ data: [], cursor: null }),
    Response.json({ data: [], cursor: 'more' }),
    new Response(null, { status: 503 }),
  ];
  mock.method(globalThis, 'fetch', async () => pages.shift());
  assert.deepEqual(await fetchPendingVaultActions(1, vault), []);
  await assert.rejects(fetchPendingVaultActions(1, vault), /503/);
});

test('preserves active fee information without a timelock snapshot', async () => {
  mock.method(globalThis, 'fetch', async () => Response.json({ data: { ...configuration, governance: null } }));
  const data = await fetchVaultGovernance(1, vault);
  assert.deepEqual(data.timelocks, []);
  assert.equal(data.performanceFee, 0.05);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { maxUint256, zeroAddress } from 'viem';
import type { VaultGovernanceData, VaultPendingAction } from '../src/data-sources/morpho-api/vault-governance';
import { pendingBatches } from '../src/features/vault/utils/pending-changes';

const hash = `0x${'ab'.repeat(32)}`;
const deadline = 1_800_000_000;
const adapter = `0x${'11'.repeat(20)}` as const;
const account = `0x${'22'.repeat(20)}` as const;
const config: VaultGovernanceData = {
  name: null,
  symbol: null,
  asset: { address: account, symbol: 'USDC', decimals: 6 },
  annualManagementFee: 0.002,
  performanceFee: 0.05,
  timelocks: [{ function_name: 'addAdapter', timelock_seconds: 86_400n, is_abdicated: false, abdicated_at_timestamp: null }],
};

function action(actionType: string, parameters: VaultPendingAction['parameters']): VaultPendingAction {
  return { action_type: actionType, parameters, submitted_transaction_hash: hash, executable_at_timestamp: deadline };
}

const absolute = (id: string, value: bigint) => action('increase_absolute_cap', { id_data: id, new_absolute_cap: String(value) });
const relative = (id: string, value: bigint) => action('increase_relative_cap', { id_data: id, new_relative_cap_wad: String(value) });

test('one amount and percentage for the same target merge exactly once in either order', () => {
  const amount = absolute('0xAB', maxUint256);
  const share = relative('0xab', 500000000000000000n);
  for (const actions of [
    [amount, share],
    [share, amount],
  ]) {
    assert.deepEqual(pendingBatches(actions), [
      {
        hash,
        executableAt: deadline,
        changes: [{ kind: 'limit', idData: '0xab', amount: maxUint256, share: 500000000000000000n }],
        unparsed: 0,
      },
    ]);
  }
});

test('interleaved caps pair by target even with differently cased transaction hashes', () => {
  const [batch] = pendingBatches([
    absolute('0xaa', 100n),
    relative('0xbb', 0n),
    action('remove_adapter', { adapter }),
    { ...relative('0xaa', 123n), submitted_transaction_hash: `0x${'AB'.repeat(32)}` },
    absolute('0xbb', 200n),
  ]);
  assert.deepEqual(batch.changes, [
    { kind: 'limit', idData: '0xaa', amount: 100n, share: 123n },
    { kind: 'limit', idData: '0xbb', amount: 200n, share: 0n },
    { kind: 'setting', label: 'Remove an adapter', account: adapter },
  ]);
});

test('different deadlines and different submissions never pair, even on the same target', () => {
  const other = `0x${'cd'.repeat(32)}`;
  const batches = pendingBatches([
    { ...relative('0xaa', 2n), executable_at_timestamp: deadline + 1 },
    absolute('0xaa', 1n),
    { ...relative('0xaa', 3n), submitted_transaction_hash: other },
  ]);
  assert.equal(batches.length, 3);
  assert.deepEqual(
    batches.map((batch) => batch.executableAt),
    [deadline, deadline, deadline + 1],
  );
  assert.deepEqual(batches.find((batch) => batch.hash === other)?.changes, [{ kind: 'limit', idData: '0xaa', share: 3n }]);
  assert.deepEqual(
    batches.filter((batch) => batch.hash === hash).flatMap((batch) => batch.changes),
    [
      { kind: 'limit', idData: '0xaa', amount: 1n },
      { kind: 'limit', idData: '0xaa', share: 2n },
    ],
  );
});

test('competing changes to the same limit remain separate and in submission order', () => {
  const [batch] = pendingBatches([
    relative('0xaa', 2n),
    absolute('0xaa', 3n),
    absolute('0xaa', 4n),
    relative('0xbb', 5n),
    relative('0xbb', 6n),
    absolute('0xcc', 7n),
    absolute('0xcc', 8n),
  ]);
  assert.deepEqual(batch.changes, [
    { kind: 'limit', idData: '0xaa', share: 2n },
    { kind: 'limit', idData: '0xaa', amount: 3n },
    { kind: 'limit', idData: '0xaa', amount: 4n },
    { kind: 'limit', idData: '0xbb', share: 5n },
    { kind: 'limit', idData: '0xbb', share: 6n },
    { kind: 'limit', idData: '0xcc', amount: 7n },
    { kind: 'limit', idData: '0xcc', amount: 8n },
  ]);
});

test('unknown or malformed proposals are counted without obscuring a verified zero', () => {
  const malformed = [
    action('unknown', null),
    action('future_action', { adapter }),
    action('increase_absolute_cap', { id_data: '0xab' }),
    action('increase_relative_cap', { id_data: '0xab', new_relative_cap_wad: 0 }),
    absolute('0x123', 1n),
    absolute('0xaa', maxUint256 + 1n),
    action('set_performance_fee', { new_fee_wad: '-1' }),
    action('set_management_fee', { new_fee_wad: '0.1' }),
    action('set_force_deallocate_penalty', { new_penalty_wad: '0' }),
    action('set_is_allocator', { account, is_allocator: 'false' }),
    action('set_management_fee_recipient', { new_recipient: '0x1234' }),
    action('increase_timelock', { selector: '0x60d54d41' }),
    action('abdicate', { selector: '0x60d54d4100' }),
  ];
  const [batch] = pendingBatches([...malformed, absolute('0xab', 0n)]);
  assert.equal(batch.unparsed, malformed.length);
  assert.deepEqual(batch.changes, [{ kind: 'limit', idData: '0xab', amount: 0n }]);
  assert.deepEqual(pendingBatches([]), []);
  assert.equal(pendingBatches(malformed)[0].unparsed, malformed.length);
});

test('only management fees are annualized and a missing baseline stays unknown', () => {
  const fees = [
    action('set_management_fee', { new_fee_wad: '100000000' }),
    action('set_performance_fee', { new_fee_wad: '125000000000000000' }),
    action('set_force_deallocate_penalty', { adapter, new_penalty_wad: '5000000000000000' }),
  ];
  assert.deepEqual(pendingBatches(fees, config)[0].changes, [
    { kind: 'setting', label: 'Annual management fee', before: '0.2%', after: '0.3154%' },
    { kind: 'setting', label: 'Performance fee', before: '5%', after: '12.5%' },
    { kind: 'setting', label: 'Force deallocation penalty', account: adapter, after: '0.5%' },
  ]);
  const [change] = pendingBatches([action('set_performance_fee', { new_fee_wad: '0' })])[0].changes;
  assert.equal(change.kind, 'setting');
  assert.equal(change.before, undefined);
  assert.equal(change.after, '0%');
});

test('penalties below display precision stay positive and remain tied to their adapters', () => {
  const [batch] = pendingBatches([
    action('set_force_deallocate_penalty', { adapter, new_penalty_wad: '1' }),
    action('set_force_deallocate_penalty', { adapter: account, new_penalty_wad: '0' }),
  ]);
  assert.deepEqual(batch.changes, [
    { kind: 'setting', label: 'Force deallocation penalty', account: adapter, after: '<0.0001%' },
    { kind: 'setting', label: 'Force deallocation penalty', account, after: '0%' },
  ]);
});

test('timelocks show the affected function and keep disabled, blocked and immediate changes distinct', () => {
  const [batch] = pendingBatches(
    [
      action('increase_timelock', { selector: '0x60D54D41', new_duration_seconds: '176400' }),
      action('decrease_timelock', { selector: '0x60d54d41', new_duration_seconds: '0' }),
      action('increase_timelock', { selector: '0x60d54d41', new_duration_seconds: String(maxUint256) }),
      action('abdicate', { selector: '0x70897b23' }),
      action('abdicate', { selector: '0x00000000' }),
    ],
    config,
  );
  const delay = { kind: 'setting', label: 'Add an adapter · timelock', before: '1 day' };
  assert.deepEqual(batch.changes, [
    { ...delay, after: '2 days and 1 hour' },
    { ...delay, after: 'Immediate' },
    { ...delay, after: 'New submissions blocked' },
    { kind: 'setting', label: 'Permanently disable', after: 'Performance fee' },
    { kind: 'setting', label: 'Permanently disable', after: '0x00000000' },
  ]);
});

test('addresses belong to the correct recipient, allocator, gate or registry change', () => {
  const [batch] = pendingBatches([
    action('set_management_fee_recipient', { new_recipient: account }),
    action('set_performance_fee_recipient', { new_recipient: adapter }),
    action('set_is_allocator', { account, is_allocator: true }),
    action('set_is_allocator', { account: adapter, is_allocator: false }),
    action('set_adapter_registry', { new_adapter_registry: account }),
    action('set_receive_assets_gate', { new_gate: zeroAddress }),
  ]);
  assert.deepEqual(batch.changes, [
    { kind: 'setting', label: 'Management fee recipient', account },
    { kind: 'setting', label: 'Performance fee recipient', account: adapter },
    { kind: 'setting', label: 'Add allocator', account },
    { kind: 'setting', label: 'Remove allocator', account: adapter },
    { kind: 'setting', label: 'Change adapter registry', account },
    { kind: 'setting', label: 'Asset recipient gate', after: 'None' },
  ]);
});

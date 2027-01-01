import assert from 'node:assert/strict';
import test from 'node:test';
import { maxUint256 } from 'viem';
import type { VaultTimelock } from '../src/data-sources/morpho-api/vault-governance';
import { actionName, durationLabel, selectorName, timelockGroups } from '../src/features/vault/utils/timelocks';

function lock(name: string, seconds: bigint, disabled = false): VaultTimelock {
  return {
    function_name: name,
    timelock_seconds: seconds,
    is_abdicated: disabled,
    abdicated_at_timestamp: disabled ? 1_800_000_000 : null,
  };
}

test('durations preserve short, mixed and unbounded delays without rounding through Number', () => {
  assert.equal(durationLabel(0n), 'Immediate');
  assert.equal(durationLabel(1n), '1 second');
  assert.equal(durationLabel(3600n), '1 hour');
  assert.equal(durationLabel(259200n), '3 days');
  assert.equal(durationLabel(90061n), '1 day, 1 hour, 1 minute, and 1 second');
  assert.equal(durationLabel(9_007_199_254_740_993n * 86400n), '9,007,199,254,740,993 days');
  assert.equal(durationLabel(maxUint256), 'New submissions blocked');
  assert.equal(durationLabel(-1n), '-');
});

test('only exact Vault V2 function selectors resolve and pending actions share timelock labels', () => {
  assert.equal(selectorName('0xF6F98FD5'), 'increaseAbsoluteCap');
  assert.equal(selectorName('0x70897b23'), 'setPerformanceFee');
  assert.equal(selectorName('0x60d54d41'), 'addAdapter');
  for (const selector of ['0x60d54d4100', '0x60d5', '0x00000000', 'setOwner', '0xinvalid!']) {
    assert.equal(selectorName(selector), undefined);
  }
  assert.equal(actionName('setPerformanceFee'), 'Performance fee');
  assert.equal(actionName('increase_absolute_cap'), 'Raise amount limits');
  assert.equal(actionName('unknown'), 'Unknown action');
  assert.equal(actionName('set_future_rule'), 'Set future rule');
});

test('group only related functions with equal effective delays and show every function by default', () => {
  const locks = [
    lock('addAdapter', 259200n),
    lock('setPerformanceFee', 0n),
    lock('increaseRelativeCap', 259200n),
    lock('removeAdapter', 259200n),
    lock('setManagementFee', 0n),
    lock('setManagementFeeRecipient', 0n),
    lock('setPerformanceFeeRecipient', 0n),
    lock('increaseAbsoluteCap', 259200n),
    lock('setForceDeallocatePenalty', 0n),
  ];
  const rows = timelockGroups(locks);
  assert.deepEqual(rows, [
    { label: 'Increase caps', detail: 'Absolute · Relative', functions: ['increaseAbsoluteCap', 'increaseRelativeCap'], status: 259200n },
    { label: 'Add or remove adapters', functions: ['addAdapter', 'removeAdapter'], status: 259200n },
    { label: 'Set force deallocation penalty', functions: ['setForceDeallocatePenalty'], status: 0n },
    { label: 'Set fees', detail: 'Performance · Management', functions: ['setPerformanceFee', 'setManagementFee'], status: 0n },
    {
      label: 'Set fee recipients',
      detail: 'Performance · Management',
      functions: ['setPerformanceFeeRecipient', 'setManagementFeeRecipient'],
      status: 0n,
    },
  ]);
  assert.deepEqual(timelockGroups(locks.reverse()), rows);
  assert.deepEqual(timelockGroups([]), []);
});

test('different delays split paired functions and keep one-second differences', () => {
  const rows = timelockGroups([
    lock('increaseAbsoluteCap', 3600n),
    lock('increaseRelativeCap', 3601n),
    lock('addAdapter', 259200n),
    lock('removeAdapter', 604800n),
    lock('setPerformanceFee', 0n, true),
    lock('setManagementFee', 0n),
  ]);
  assert.deepEqual(
    rows.map(({ label, detail, status }) => [label, detail, status]),
    [
      ['Increase caps', 'Absolute', 3600n],
      ['Increase caps', 'Relative', 3601n],
      ['Add adapter', undefined, 259200n],
      ['Remove adapter', undefined, 604800n],
      ['Set fees', 'Management', 0n],
      ['Set fees', 'Performance', 'abdicated'],
    ],
  );
});

test('gate status overrides historic delays, with unrelated abdicated functions kept separate at the bottom', () => {
  const locks = [
    lock('setReceiveAssetsGate', 86400n, true),
    lock('setSendAssetsGate', 604800n),
    lock('setSendSharesGate', 0n, true),
    lock('setReceiveSharesGate', 604800n, true),
    lock('setAdapterRegistry', 604800n, true),
    lock('abdicate', 604800n),
  ];
  assert.deepEqual(timelockGroups(locks), [
    { label: 'Set gates', detail: 'Send assets', functions: ['setSendAssetsGate'], status: 604800n },
    { label: 'Abdicate a function', functions: ['abdicate'], status: 604800n },
    { label: 'Set adapter registry', functions: ['setAdapterRegistry'], status: 'abdicated' },
    {
      label: 'Set gates',
      detail: 'Receive assets · Send shares · Receive shares',
      functions: ['setReceiveAssetsGate', 'setSendSharesGate', 'setReceiveSharesGate'],
      status: 'abdicated',
    },
  ]);
});

test('a decrease uses the target delay, blocked submissions and new selectors stay distinct', () => {
  const locks = [lock('decreaseTimelock', 0n), lock('increaseTimelock', maxUint256), lock('setFutureRule', 0n), lock('setAnotherRule', 0n)];
  assert.deepEqual(timelockGroups(locks), [
    { label: 'Increase timelock', functions: ['increaseTimelock'], status: maxUint256 },
    { label: 'Decrease timelock', functions: ['decreaseTimelock'], status: 'target' },
    { label: 'Set future rule', functions: ['setFutureRule'], status: 0n },
    { label: 'Set another rule', functions: ['setAnotherRule'], status: 0n },
  ]);
  assert.equal(timelockGroups([lock('decreaseTimelock', 0n, true)])[0].status, 'abdicated');
});

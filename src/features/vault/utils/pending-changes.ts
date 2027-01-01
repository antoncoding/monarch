import { type Address, type Hex, isAddress, zeroAddress, maxUint256 } from 'viem';
import { feeRate, type VaultGovernanceData, type VaultPendingAction } from '@/data-sources/morpho-api/vault-governance';
import { feeLabel } from './fees';
import { actionName, durationLabel, selectorName } from './timelocks';

export type LimitChange = { kind: 'limit'; idData: Hex; amount?: bigint; share?: bigint };
type SettingChange = { kind: 'setting'; label: string; account?: Address; before?: string; after?: string };
export type PendingBatch = { hash: string; executableAt: number; changes: (LimitChange | SettingChange)[]; unparsed: number };

function amount(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,78}$/.test(value)) return undefined;
  const n = BigInt(value);
  return n <= maxUint256 ? n : undefined;
}

function account(value: unknown) {
  return typeof value === 'string' && isAddress(value, { strict: false }) ? value : undefined;
}

// The API supplies target limits, not deltas. Never turn missing amounts into 0.
function readAction(
  { action_type: type, parameters: p }: VaultPendingAction,
  config?: VaultGovernanceData,
): LimitChange | SettingChange | undefined {
  if (!p) return;
  const label = actionName(type);
  switch (type) {
    case 'increase_absolute_cap':
    case 'increase_relative_cap': {
      if (typeof p.id_data !== 'string' || !/^0x(?:[a-f0-9]{2})+$/i.test(p.id_data)) return;
      const idData = p.id_data.toLowerCase() as Hex;
      if (type === 'increase_absolute_cap') {
        const value = amount(p.new_absolute_cap);
        return value === undefined ? undefined : { kind: 'limit', idData, amount: value };
      }
      const share = amount(p.new_relative_cap_wad);
      return share === undefined ? undefined : { kind: 'limit', idData, share };
    }
    case 'set_management_fee':
    case 'set_performance_fee': {
      const fee = amount(p.new_fee_wad);
      if (fee === undefined) return;
      const annual = type === 'set_management_fee';
      const current = annual ? config?.annualManagementFee : config?.performanceFee;
      return {
        kind: 'setting',
        label: annual ? 'Annual management fee' : label,
        before: current == null ? undefined : feeLabel(current),
        after: feeLabel(feeRate(fee, annual)),
      };
    }
    case 'set_force_deallocate_penalty': {
      const value = amount(p.new_penalty_wad);
      if (value === undefined || !account(p.adapter)) return;
      return { kind: 'setting', label, account: account(p.adapter), after: feeLabel(feeRate(value, false)) };
    }
    case 'set_is_allocator': {
      const address = account(p.account);
      if (!address || typeof p.is_allocator !== 'boolean') return;
      return { kind: 'setting', label: p.is_allocator ? 'Add allocator' : 'Remove allocator', account: address };
    }
    case 'increase_timelock':
    case 'decrease_timelock':
    case 'abdicate': {
      if (typeof p.selector !== 'string' || !/^0x[a-f0-9]{8}$/i.test(p.selector)) return;
      const fn = selectorName(p.selector.toLowerCase());
      const target = fn ? actionName(fn) : p.selector;
      if (type === 'abdicate') return { kind: 'setting', label: 'Permanently disable', after: target };
      const next = amount(p.new_duration_seconds);
      if (next === undefined) return;
      const current = config?.timelocks.find((lock) => lock.function_name === fn);
      return {
        kind: 'setting',
        label: `${target} · timelock`,
        before: current ? durationLabel(current.timelock_seconds) : undefined,
        after: durationLabel(next),
      };
    }
    case 'add_adapter':
    case 'remove_adapter':
    case 'set_management_fee_recipient':
    case 'set_performance_fee_recipient':
    case 'set_adapter_registry':
    case 'set_receive_shares_gate':
    case 'set_send_shares_gate':
    case 'set_receive_assets_gate':
    case 'set_send_assets_gate': {
      const address = account(
        type.endsWith('_gate')
          ? p.new_gate
          : type.endsWith('_recipient')
            ? p.new_recipient
            : type === 'set_adapter_registry'
              ? p.new_adapter_registry
              : p.adapter,
      );
      if (!address) return;
      return address === zeroAddress ? { kind: 'setting', label, after: 'None' } : { kind: 'setting', label, account: address };
    }
    default:
      return undefined;
  }
}

/** One submission can change both limits on several distinct targets. Never
 * combine different deadlines, transactions or competing proposals for a target. */
export function pendingBatches(actions: VaultPendingAction[], config?: VaultGovernanceData) {
  const batches = new Map<string, PendingBatch>();
  for (const action of actions) {
    const { submitted_transaction_hash: hash, executable_at_timestamp: executableAt } = action;
    const key = `${hash.toLowerCase()}-${executableAt}`;
    const batch: PendingBatch = batches.get(key) ?? { hash, executableAt, changes: [], unparsed: 0 };
    batches.set(key, batch);
    const change = readAction(action, config);
    if (!change) {
      batch.unparsed++;
      continue;
    }
    batch.changes.push(change);
  }
  for (const batch of batches.values()) {
    const limits = new Map<Hex, LimitChange[]>();
    for (const change of batch.changes) {
      if (change.kind !== 'limit') continue;
      const same = limits.get(change.idData) ?? [];
      same.push(change);
      limits.set(change.idData, same);
    }
    batch.changes = batch.changes.flatMap<LimitChange | SettingChange>((change) => {
      if (change.kind !== 'limit') return [change];
      const pair = limits.get(change.idData);
      if (pair?.length !== 2 || (pair[0].amount === undefined) === (pair[1].amount === undefined)) return [change];
      return change === pair[0] ? [{ ...pair[0], ...pair[1] }] : [];
    });
  }
  return [...batches.values()].sort((a, b) => a.executableAt - b.executableAt);
}

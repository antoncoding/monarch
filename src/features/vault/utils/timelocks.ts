import { type Abi, getAbiItem, isHex, maxUint256 } from 'viem';
import { vaultv2Abi } from '@/abis/vaultv2';
import type { VaultTimelock } from '@/data-sources/morpho-api/vault-governance';

const units = [
  [86_400n, 'day'],
  [3_600n, 'hour'],
  [60n, 'minute'],
  [1n, 'second'],
] as const;
const list = new Intl.ListFormat('en-US');

export function durationLabel(seconds: bigint): string {
  if (seconds < 0n || seconds > maxUint256) return '-';
  if (seconds === 0n) return 'Immediate';
  // submit() adds the configured delay to the block timestamp. This overflows
  // for uint256.max, without invalidating proposals that were already submitted.
  if (seconds === maxUint256) return 'New submissions blocked';
  const parts: string[] = [];
  let remaining = seconds;
  for (const [size, unit] of units) {
    const count = remaining / size;
    if (count) parts.push(`${count.toLocaleString('en-US')} ${unit}${count === 1n ? '' : 's'}`);
    remaining %= size;
  }
  return list.format(parts);
}

const vaultAbi: Abi = vaultv2Abi;

export function selectorName(selector: string): string | undefined {
  if (selector.length !== 10 || !isHex(selector)) return undefined;
  const item = getAbiItem({ abi: vaultAbi, name: selector });
  return item?.type === 'function' ? item.name : undefined;
}

const names = new Map([
  ['setIsAllocator', 'Change allocator access'],
  ['setReceiveSharesGate', 'Share recipient gate'],
  ['setSendSharesGate', 'Share sender gate'],
  ['setReceiveAssetsGate', 'Asset recipient gate'],
  ['setSendAssetsGate', 'Asset sender gate'],
  ['setAdapterRegistry', 'Change adapter registry'],
  ['addAdapter', 'Add an adapter'],
  ['removeAdapter', 'Remove an adapter'],
  ['increaseTimelock', 'Lengthen a delay'],
  ['decreaseTimelock', 'Shorten a delay'],
  ['setPerformanceFee', 'Performance fee'],
  ['setManagementFee', 'Management fee'],
  ['setPerformanceFeeRecipient', 'Performance fee recipient'],
  ['setManagementFeeRecipient', 'Management fee recipient'],
  ['increaseAbsoluteCap', 'Raise amount limits'],
  ['increaseRelativeCap', 'Raise percentage limits'],
  ['setForceDeallocatePenalty', 'Force deallocation penalty'],
  ['abdicate', 'Permanently disable an action'],
  ['unknown', 'Unknown action'],
]);

export function actionName(name: string): string {
  // Pending action types use snake_case. The indexed timelocks use ABI names.
  const key = name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
  const label = names.get(key);
  if (label) return label;
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Keep related functions adjacent even when the API returns them in a different order.
type Family = { label: string; functions: Record<string, string>; useMemberLabel?: boolean };
const families: Family[] = [
  { label: 'Increase caps', functions: { increaseAbsoluteCap: 'Absolute', increaseRelativeCap: 'Relative' } },
  { label: 'Add or remove adapters', functions: { addAdapter: 'Add adapter', removeAdapter: 'Remove adapter' }, useMemberLabel: true },
  { label: 'Set adapter registry', functions: { setAdapterRegistry: '' } },
  { label: 'Set allocator access', functions: { setIsAllocator: '' } },
  { label: 'Set force deallocation penalty', functions: { setForceDeallocatePenalty: '' } },
  { label: 'Set fees', functions: { setPerformanceFee: 'Performance', setManagementFee: 'Management' } },
  { label: 'Set fee recipients', functions: { setPerformanceFeeRecipient: 'Performance', setManagementFeeRecipient: 'Management' } },
  {
    label: 'Set gates',
    functions: {
      setSendAssetsGate: 'Send assets',
      setReceiveAssetsGate: 'Receive assets',
      setSendSharesGate: 'Send shares',
      setReceiveSharesGate: 'Receive shares',
    },
  },
  { label: 'Increase timelock', functions: { increaseTimelock: '' } },
  { label: 'Decrease timelock', functions: { decreaseTimelock: '' } },
  { label: 'Abdicate a function', functions: { abdicate: '' } },
];

export type TimelockStatus = bigint | 'abdicated' | 'target';

function statusOf(lock: VaultTimelock): TimelockStatus {
  if (lock.is_abdicated) return 'abdicated';
  // Decreasing a timelock waits for the target function's existing delay.
  return lock.function_name === 'decreaseTimelock' ? 'target' : lock.timelock_seconds;
}

export function timelockGroups(locks: VaultTimelock[]) {
  const remaining = new Map(locks.map((lock) => [lock.function_name, lock]));
  const rows: { label: string; detail?: string; functions: string[]; status: TimelockStatus }[] = [];
  for (const family of families) {
    const groups = new Map<TimelockStatus, string[]>();
    for (const name of Object.keys(family.functions)) {
      const lock = remaining.get(name);
      if (!lock) continue;
      remaining.delete(name);
      const status = statusOf(lock);
      const members = groups.get(status) ?? [];
      members.push(name);
      groups.set(status, members);
    }
    for (const [status, functions] of groups) {
      const label = family.useMemberLabel && functions.length === 1 ? family.functions[functions[0]] : family.label;
      const detail = family.useMemberLabel ? '' : functions.map((name) => family.functions[name]).join(' · ');
      rows.push({ label, ...(detail && { detail }), functions, status });
    }
  }
  // New or unrecognized selectors must remain visible as independent rows.
  for (const [name, lock] of remaining) {
    rows.push({ label: actionName(name), functions: [name], status: statusOf(lock) });
  }
  return rows.sort((a, b) => Number(a.status === 'abdicated') - Number(b.status === 'abdicated'));
}

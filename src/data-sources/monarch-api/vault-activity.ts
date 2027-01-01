import type { Address, Hex } from 'viem';
import { z } from 'zod';
import { monarchGraphqlFetcher } from './fetchers';

const address = z
  .string()
  .regex(/^0x[0-9a-f]{40}$/i)
  .transform((s) => s.toLowerCase() as Address);
const id = z
  .string()
  .regex(/^0x[0-9a-f]{64}$/i)
  .transform((s) => s.toLowerCase() as Hex);
const timestamp = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative().max(8_640_000_000));
const event = z.object({
  id: z.string().min(1),
  chainId: z.number().int().positive(),
  vault_id: z.string(),
  txHash: id,
  timestamp,
  assets: z
    .string()
    .regex(/^\d{1,78}$/)
    .transform(BigInt),
  account: address,
});
const allocation = event.extend({ adapter: address, paramIds: z.string() });
const stream = z.array(z.unknown());
const activityPage = z.object({ incoming: stream, outgoing: stream });
const boundary = event.pick({ id: true, timestamp: true });
const PAGE_SIZE = 15;
export type VaultActivityScope = 'allocations' | 'flows';
export type ActivityCursor = { timestamp: number; id: string };
export type VaultEvent = z.infer<typeof event> & {
  action: 'Allocate' | 'Deallocate' | 'Deposit' | 'Withdraw';
  adapter?: Address;
  capIds?: Hex[];
};

// An allocation log contains a JSON-encoded list of cap IDs, not market IDs.
// A missing mapping should never hide the underlying transfer.
function parseCapIds(value: string) {
  try {
    return z.array(id).parse(JSON.parse(value));
  } catch {
    return [];
  }
}

// The two streams share a single (timestamp, log ID) boundary. A separate offset
// per stream would skip events whenever one side dominates the previous page.
export async function fetchVaultActivity(
  { chainId, vault, scope, adapter }: { chainId: number; vault: Address; scope: VaultActivityScope; adapter?: Address },
  before?: ActivityCursor,
  signal?: AbortSignal,
) {
  const allocations = scope === 'allocations';
  const filter = allocations && adapter ? address.parse(adapter) : undefined;
  const vaultId = `${chainId}_${address.parse(vault)}`;
  const where = `chainId: {_eq: $chainId}, vault_id: {_eq: $vaultId}
    ${filter ? 'adapter: {_eq: $adapter}' : ''}
    ${before ? '_or: [{timestamp: {_lt: $time}}, {timestamp: {_eq: $time}, id: {_lt: $id}}]' : ''}`;
  const args = `where: {${where}}, order_by: [{timestamp: desc}, {id: desc}], limit: $limit`;
  const fields = `id chainId vault_id timestamp txHash assets ${allocations ? 'adapter paramIds account: sender' : 'account: onBehalf'}`;
  const query = `query VaultActivity($chainId: Int!, $vaultId: String!, $limit: Int!${filter ? ', $adapter: String!' : ''}${before ? ', $time: numeric!, $id: String!' : ''}) {
    incoming: VaultV2_${allocations ? 'Allocate' : 'Deposit'}(${args}) { ${fields} }
    outgoing: VaultV2_${allocations ? 'Deallocate' : 'Withdraw'}(${args}) { ${fields} }
  }`;
  const response = await monarchGraphqlFetcher<{ data: unknown }>(
    query,
    {
      chainId,
      vaultId,
      limit: PAGE_SIZE + 1,
      ...(filter && { adapter: filter }),
      ...(before && { time: String(before.timestamp), id: before.id }),
    },
    { signal, timeoutMs: 15000 },
  );
  const { incoming, outgoing } = activityPage.parse(response.data);
  const page = [...incoming.map((raw) => ({ raw, incoming: true })), ...outgoing.map((raw) => ({ raw, incoming: false }))];
  // Maintain the raw page boundary even if an event's non-key fields are
  // malformed. Skipping such a row before merging could skip valid events.
  const seen = new Set<string>();
  const ordered = page
    .map(({ raw, incoming }) => {
      const key = boundary.parse(raw);
      if (seen.has(key.id) || (before && (key.timestamp > before.timestamp || (key.timestamp === before.timestamp && key.id >= before.id))))
        throw new Error('Vault activity did not advance');
      seen.add(key.id);
      return { ...key, raw, incoming };
    })
    .sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1));
  const visible = ordered.slice(0, PAGE_SIZE);
  const rows: VaultEvent[] = [];
  for (const entry of visible) {
    if (allocations) {
      const result = allocation.safeParse(entry.raw);
      if (!result.success) continue;
      const { paramIds, ...item } = result.data;
      rows.push({ ...item, action: entry.incoming ? 'Allocate' : 'Deallocate', capIds: parseCapIds(paramIds) });
    } else {
      const result = event.safeParse(entry.raw);
      if (result.success) rows.push({ ...result.data, action: entry.incoming ? 'Deposit' : 'Withdraw' });
    }
  }
  if (!rows.length && visible.length) throw new Error('Invalid vault activity');
  for (const row of rows) {
    if (row.vault_id.toLowerCase() !== vaultId || row.chainId !== chainId || (filter && row.adapter !== filter))
      throw new Error('Mismatched vault activity');
  }
  const last = visible[PAGE_SIZE - 1];
  return {
    rows,
    incomplete: rows.length !== visible.length,
    next: ordered.length > PAGE_SIZE ? { timestamp: last.timestamp, id: last.id } : undefined,
  };
}

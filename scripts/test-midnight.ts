import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import {
  fetchMatchedBorrows,
  fetchMidnightLends,
  fetchMidnightMarkets,
  fetchMidnightPositions,
} from '../src/data-sources/morpho-api/midnight';

const adapter = `0x${'Ab'.repeat(20)}`;
const token = `0x${'01'.repeat(20)}`;
const zeroAddress = `0x${'0'.repeat(40)}`;
const marketId = (index: number) => `0x${index.toString(16).padStart(64, '0')}`;
const identity = {
  chain_id: 1,
  market_id: marketId(1),
  market_family_id: marketId(90),
  loan_token: token,
  maturity: 1_700_000_000,
};
const position = {
  ...identity,
  user_address: adapter,
  created_at: 1_690_000_000,
  type: 'lend',
  credit: '10000000000000000003',
  pending_fee: '2',
  debt: '0',
  loss_factor: '11',
  effective_apr: 0.052,
  effective_rate_wad: '53700000000000000',
  collaterals: [],
};
const collateral = {
  token,
  lltv: '860000000000000000',
  oracle: `0x${'02'.repeat(20)}`,
  liquidation_cursor: '300000000000000000',
};
const market = {
  ...identity,
  listed: false,
  enter_gate: zeroAddress,
  liquidator_gate: zeroAddress,
  rcf_threshold: '2000000000',
  lend_depth: null,
  borrow_depth: '0',
  collaterals: [collateral, { ...collateral, token: `0x${'03'.repeat(20)}`, oracle: `0x${'CD'.repeat(20)}`, lltv: '980000000000000000' }],
};

afterEach(() => mock.restoreAll());

// Mock the network boundary, retaining Morpho's shared queue, cursor handling and envelope validation.
function mockPages(...pages: unknown[]) {
  const requests: URL[] = [];
  mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(new URL(url));
    const page = pages.shift();
    if (!page) throw new Error('Unexpected Morpho request');
    return page instanceof Response ? page : Response.json(page);
  });
  return requests;
}

test('reads the adapter on one chain, including matured credit, and deduplicates overlapping pages', async () => {
  const next = { ...position, market_id: marketId(2), maturity: 2_000_000_000, effective_apr: null, credit: '1', pending_fee: '1' };
  const requests = mockPages({ data: [position], cursor: 'next+page' }, { data: [position, next], cursor: null });
  const positions = await fetchMidnightPositions(adapter, 1);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.pathname, `/v0/midnight/users/${adapter.toLowerCase()}/positions`);
    assert.equal(request.searchParams.get('chain_ids'), '1');
    assert.notEqual(request.searchParams.get('active_only'), 'true');
    assert.equal(request.searchParams.get('listed'), null);
  }
  assert.equal(requests[1].searchParams.get('cursor'), 'next+page');
  assert.equal(positions.length, 2);
  assert.equal(positions[0].netCredit, 10_000_000_000_000_000_001n);
  assert.equal(positions[0].createdAt, position.created_at);
  assert.equal(positions[0].maturity, identity.maturity);
  assert.equal(positions[0].effectiveApr, 0.052);
  assert.equal(positions[1].effectiveApr, null);
  assert.equal(positions[1].netCredit, 0n);
});

test('a terminal empty list is distinct from an incomplete adapter read', async () => {
  mockPages({ data: [], cursor: null }, { data: [position], cursor: 'next' }, new Response(null, { status: 503 }), { data: [] });
  assert.deepEqual(await fetchMidnightPositions(adapter, 1), []);
  await assert.rejects(fetchMidnightPositions(adapter, 1), /503/);
  await assert.rejects(fetchMidnightPositions(adapter, 1), /Morpho list unavailable/);
});

test('open cost stays in WAD-scaled token units and absent analytics do not hide credit', async () => {
  const amount = 2_000_000n * 10n ** 6n * 10n ** 18n;
  mockPages({
    data: [
      { ...position, cost_basis: amount.toString() },
      { ...position, market_id: marketId(2), cost_basis: null },
      { ...position, market_id: marketId(3) },
    ],
    cursor: null,
  });
  const rows = await fetchMidnightPositions(adapter, 1);
  assert.deepEqual(
    rows.map((row) => row.costBasisWad),
    [amount, null, null],
  );
  assert.ok(rows.every((row) => row.netCredit === BigInt(position.credit) - BigInt(position.pending_fee)));
});

test('never combines balances from different adapters or chains, or treats missing fees as zero', async () => {
  const invalidRows = [{ user_address: token }, { chain_id: 8453 }, { pending_fee: undefined }, { credit: '1' }];
  mockPages(...invalidRows.map((row) => ({ data: [position, { ...position, ...row }], cursor: null })));
  for (const _ of invalidRows) await assert.rejects(fetchMidnightPositions(adapter, 1));
});

test('batches unique market IDs and retains every collateral tier, even for unlisted markets', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => marketId(i + 1));
  const requests = mockPages({ data: [market], cursor: null }, { data: [{ ...market, market_id: ids[100] }], cursor: null });
  const markets = await fetchMidnightMarkets([...ids, ids[0]], 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].pathname, '/v0/midnight/markets');
  assert.equal(requests[0].searchParams.get('chain_ids'), '1');
  assert.equal(requests[0].searchParams.get('market_ids'), ids.slice(0, 100).join(','));
  assert.equal(requests[1].searchParams.get('market_ids'), ids[100]);
  assert.deepEqual(
    markets.map((item) => item.marketId),
    [ids[0], ids[100]],
  );
  assert.equal(markets[0].listed, false);
  assert.equal(markets[0].lendDepth, null);
  assert.equal(markets[0].borrowDepth, 0n);
  assert.deepEqual(
    markets[0].collaterals.map(({ token, lltv, oracle }) => [token, lltv, oracle]),
    [
      [token, 860000000000000000n, collateral.oracle],
      [`0x${'03'.repeat(20)}`, 980000000000000000n, `0x${'cd'.repeat(20)}`],
    ],
  );
});

test('rejects foreign market metadata instead of attaching it to an adapter position', async () => {
  mockPages({ data: [{ ...market, chain_id: 8453 }], cursor: null }, { data: [market], cursor: null });
  await assert.rejects(fetchMidnightMarkets([marketId(1)], 1), /Mismatched/);
  await assert.rejects(fetchMidnightMarkets([marketId(2)], 1), /Mismatched/);
});

test('empty, malformed or cancelled requests never fetch an unscoped directory', async () => {
  const requests = mockPages();
  assert.deepEqual(await fetchMidnightMarkets([], 1), []);
  await assert.rejects(fetchMidnightMarkets([''], 1));
  await assert.rejects(fetchMidnightPositions('invalid', 1));
  await assert.rejects(fetchMidnightPositions(adapter, 1, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(requests.length, 0);
});

const lend = {
  ...identity,
  id: 'block-7-log-1:2',
  tx_hash: marketId(120),
  event_type: 'lend',
  created_at: position.created_at,
  data: { account: adapter, buyer: adapter, seller: token, assets: '1000000000000' },
};
const borrow = { ...lend, id: 'block-7-log-1:4', event_type: 'borrow', data: { ...lend.data, account: token } };

test('one borrow check for a visible page confirms the matching log only, even within a batch', async () => {
  const requests = mockPages(
    { data: [position], cursor: null },
    { data: [lend, { ...lend, id: 'block-7-log-2:2' }], cursor: 'next+1' },
    { data: [borrow, { ...borrow, id: 'block-7-log-2:4', tx_hash: marketId(121) }], cursor: 'unread' },
  );
  const [scope] = await fetchMidnightPositions(adapter, 1);
  const { rows, next } = await fetchMidnightLends(scope);
  assert.equal(next, 'next+1');
  assert.equal(rows[0].counterparty, token);
  assert.equal(rows[0].amount, 1_000_000_000_000n);
  assert.deepEqual(await fetchMatchedBorrows(scope, rows), [lend.id]);
  assert.deepEqual(await fetchMatchedBorrows(scope, []), []);
  assert.equal(requests.length, 3);
  assert.equal(requests[1].pathname, `/v0/midnight/users/${scope.userAddress}/transactions`);
  assert.equal(requests[1].searchParams.get('market_ids'), scope.marketId);
  assert.equal(requests[1].searchParams.get('event_types'), 'lend');
  assert.equal(requests[1].searchParams.get('created_at_gte'), String(position.created_at));
  assert.equal(requests[2].pathname, `/v0/midnight/markets/${scope.marketId}/transactions`);
  assert.equal(requests[2].searchParams.get('event_types'), 'borrow');
  for (const key of ['created_at_gte', 'created_at_lte']) assert.equal(requests[2].searchParams.get(key), String(lend.created_at));
});

test('trade pages reject stale, cross-adapter and repeated events, and preserve lender data on a borrower outage', async () => {
  const requests = mockPages(
    { data: [position], cursor: null },
    ...[
      { ...lend, created_at: lend.created_at - 1 },
      { ...lend, data: { ...lend.data, buyer: token } },
      { ...lend, market_id: marketId(12) },
    ].map((row) => ({ data: [row], cursor: null })),
    { data: [lend, lend], cursor: null },
    { data: [lend], cursor: 'repeated' },
    { data: [lend], cursor: null },
    new Response(null, { status: 503 }),
  );
  const [scope] = await fetchMidnightPositions(adapter, 1);
  for (let i = 0; i < 4; i++) await assert.rejects(fetchMidnightLends(scope), /Unexpected Midnight lending event/);
  await assert.rejects(fetchMidnightLends(scope, 'repeated'), /did not advance/);
  assert.equal(requests.at(-1)?.searchParams.get('cursor'), 'repeated');
  const { rows } = await fetchMidnightLends(scope, 'next+page');
  await assert.rejects(fetchMatchedBorrows(scope, rows), /503/);
  assert.equal(rows[0].counterparty, token);
  assert.equal(requests.length, 8);
});

test('a malformed neighboring trade cannot erase an indexed fill or its confirmed match', async () => {
  mockPages({ data: [position], cursor: null }, { data: [null, lend], cursor: 'page-two' }, { data: [borrow, {}], cursor: null });
  const [scope] = await fetchMidnightPositions(adapter, 1);
  const page = await fetchMidnightLends(scope);
  assert.equal(page.incomplete, true);
  assert.equal(page.next, 'page-two');
  assert.deepEqual(await fetchMatchedBorrows(scope, page.rows), [lend.id]);
});

test('an adapter with eight fills has six recent trades and two older ones behind an opaque cursor', async () => {
  const fills = Array.from({ length: 8 }, (_, i) => ({ ...lend, id: `trade-${8 - i}:2`, created_at: position.created_at + 7 - i }));
  const requests = mockPages(
    { data: [position], cursor: null },
    { data: fills.slice(0, 6), cursor: 'older+/=' },
    { data: fills.slice(6), cursor: null },
  );
  const [scope] = await fetchMidnightPositions(adapter, 1);
  const recent = await fetchMidnightLends(scope);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].searchParams.get('limit'), '6');
  assert.equal(recent.rows.length, 6);
  const older = await fetchMidnightLends(scope, recent.next);
  assert.equal(requests[2].searchParams.get('cursor'), 'older+/=');
  assert.equal(older.rows.length, 2);
  assert.equal(older.next, undefined);
  assert.deepEqual(
    [...recent.rows, ...older.rows].map((row) => row.id),
    fills.map((row) => row.id),
  );
});

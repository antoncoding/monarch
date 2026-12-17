// biome-ignore-all lint/style/noDoneCallback: node:test passes TestContext, not a completion callback.
'use strict';
require('tsx/cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { morphoGraphqlFetcher, morphoReadApiFetcher } = require('../src/data-sources/morpho-api/fetchers');
const storage = require('local-storage-fallback').default;

const query = 'query User { userByAddress(address: "0x0000000000000000000000000000000000123456", chainId: 1) { address } }';
function respond(t, payload, status = 200) {
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload, { status }));
}

test('only confirmed NOT_FOUND without data normalizes to null', async (t) => {
  respond(t, { data: null, errors: [{ status: 'NOT_FOUND', message: 'User not found' }] });
  assert.equal(await morphoGraphqlFetcher(query, {}), null);
});

test('explicit null entities and valid empty collections remain successful data', async (t) => {
  const payload = { data: { userByAddress: null, positions: [] } };
  respond(t, payload);
  assert.deepEqual(await morphoGraphqlFetcher(query, {}), payload);
});

test('NOT_FOUND on one field preserves partial data from other fields', async (t) => {
  const payload = { data: { missing: null, found: { address: '0x1' } }, errors: [{ status: 'NOT_FOUND', path: ['missing'] }] };
  respond(t, payload);
  assert.deepEqual(await morphoGraphqlFetcher(query, {}), payload);
});

test('a NOT_FOUND error cannot hide another GraphQL failure, with or without partial data', async (t) => {
  t.mock.method(console, 'error', () => {});
  let data = null;
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data, errors: [{ status: 'NOT_FOUND' }, { status: 'INTERNAL_SERVER_ERROR', message: 'Indexer unavailable' }] }),
  );
  await assert.rejects(morphoGraphqlFetcher(query, {}), /Indexer unavailable/);
  data = { missing: null, found: { address: '0x1' } };
  await assert.rejects(morphoGraphqlFetcher(query, {}), /Indexer unavailable/);
});

test('raw JSON null or a missing/invalid data envelope is malformed, not confirmed absence', async (t) => {
  let payload;
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  for (const value of [null, {}, { data: null }, { data: [] }, []]) {
    payload = value;
    await assert.rejects(morphoGraphqlFetcher(query, {}), /Invalid.*Morpho API/);
  }
});

test('HTTP failures reject instead of becoming an empty result', async (t) => {
  respond(t, { message: 'Service unavailable' }, 503);
  await assert.rejects(morphoGraphqlFetcher(query, {}), /503/);
});

test('network and JSON decoding failures propagate', async (t) => {
  const failure = new Error('Network unavailable');
  t.mock.method(globalThis, 'fetch', async () => {
    throw failure;
  });
  await assert.rejects(morphoGraphqlFetcher(query, {}), failure);
  t.mock.method(globalThis, 'fetch', async () => new Response('invalid JSON'));
  await assert.rejects(morphoGraphqlFetcher(query, {}), SyntaxError);
});

test('request timeout rejects instead of becoming not found', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    (_, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      }),
  );
  await assert.rejects(morphoGraphqlFetcher(query, {}, { timeoutMs: 1 }), /timeout after 1ms/);
});

test('REST and GraphQL honor a shared persisted Retry-After deadline without sending more requests', async (t) => {
  const disk = new Map();
  t.mock.method(storage, 'getItem', (key) => disk.get(key) ?? null);
  t.mock.method(storage, 'setItem', (key, value) => disk.set(key, value));
  t.mock.method(storage, 'removeItem', (key) => disk.delete(key));
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let response;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return response.clone();
  });
  for (const delay of [120, 604800, 'date', 'missing']) {
    const waitSeconds = delay === 'date' ? 180 : delay === 'missing' ? 600 : delay;
    const retryAfter = delay === 'date' ? new Date(now + waitSeconds * 1000).toUTCString() : String(delay);
    response = Response.json(
      { error: 'rate limited' },
      {
        status: 429,
        headers: delay === 'missing' ? {} : { 'Retry-After': retryAfter },
      },
    );
    const callsBefore = calls;
    await assert.rejects(morphoReadApiFetcher('/v0/vaults-v2/users/0x1/positions', new URLSearchParams()), /429/);
    await assert.rejects(morphoGraphqlFetcher(query, {}), /cooldown/);
    await assert.rejects(morphoReadApiFetcher('/v0/vaults-v2', new URLSearchParams()), /cooldown/);
    // A new module instance must reuse the persisted deadline after a reload.
    delete require.cache[require.resolve('../src/data-sources/morpho-api/fetchers')];
    const reloaded = require('../src/data-sources/morpho-api/fetchers');
    await assert.rejects(reloaded.morphoGraphqlFetcher(query, {}), /cooldown/);
    assert.equal(calls, callsBefore + 1);
    now += waitSeconds * 1000 + 1000;
    response = Response.json({ data: [], cursor: null });
    await morphoReadApiFetcher('/v0/vaults-v2', new URLSearchParams());
    await reloaded.morphoReadApiFetcher('/v0/vaults-v2', new URLSearchParams());
    assert.equal(disk.size, 0);
  }
});

test('rate-limit cooldown still works when browser storage is unavailable', async (t) => {
  for (const method of ['getItem', 'setItem', 'removeItem']) {
    t.mock.method(storage, method, () => {
      throw new Error('Storage blocked');
    });
  }
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let response = Response.json({}, { status: 429, headers: { 'Retry-After': '120' } });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return response.clone();
  });
  await assert.rejects(morphoGraphqlFetcher(query, {}), /429/);
  await assert.rejects(morphoReadApiFetcher('/v0/vaults-v2', new URLSearchParams()), /cooldown/);
  assert.equal(calls, 1);
  now += 121000;
  response = Response.json({ data: { userByAddress: null } });
  await morphoGraphqlFetcher(query, {});
  assert.equal(calls, 2);
});

test('opaque preflight errors pause queued GraphQL across tabs while REST stays available', async (t) => {
  const original = globalThis.document;
  globalThis.document = { visibilityState: 'visible' };
  t.after(() => {
    globalThis.document = original;
  });
  const disk = new Map();
  t.mock.method(storage, 'getItem', (key) => disk.get(key) ?? null);
  t.mock.method(storage, 'setItem', (key, v) => disk.set(key, v));
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const get = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  const failed = await Promise.allSettled([1, 2, 3].map((i) => morphoGraphqlFetcher(query, { i })));
  assert.ok(failed.every((r) => r.status === 'rejected' && r.reason instanceof TypeError));
  delete require.cache[require.resolve('../src/data-sources/morpho-api/fetchers')];
  const reloaded = require('../src/data-sources/morpho-api/fetchers');
  await assert.rejects(reloaded.morphoGraphqlFetcher(query, {}), /temporarily unreachable/);
  assert.equal(get.mock.callCount(), 1);
  get.mock.mockImplementation(async () => Response.json({ data: { value: 1 } }));
  await reloaded.morphoReadApiFetcher('/v0/blue/markets', new URLSearchParams());
  now += 31000;
  await reloaded.morphoGraphqlFetcher(query, {});
  assert.equal(get.mock.callCount(), 3);
});

test('the browser read budget spans tabs, both endpoints and reloads, and expires on a rolling window', async (t) => {
  const original = globalThis.document;
  globalThis.document = { visibilityState: 'visible' };
  t.after(() => {
    globalThis.document = original;
  });
  let now = Date.now() + 60000;
  t.mock.method(Date, 'now', () => now);
  const disk = new Map([['monarch_morpho_starts_v1', JSON.stringify([now - 599999, ...new Array(348).fill(now)])]]);
  t.mock.method(storage, 'getItem', (key) => disk.get(key) ?? null);
  t.mock.method(storage, 'setItem', (key, value) => disk.set(key, value));
  const get = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { value: 1 } }));
  await morphoGraphqlFetcher(query, {});
  delete require.cache[require.resolve('../src/data-sources/morpho-api/fetchers')];
  const tab = require('../src/data-sources/morpho-api/fetchers');
  await assert.rejects(tab.morphoReadApiFetcher('/v0/blue/markets', new URLSearchParams()), /browser request limit/);
  assert.equal(get.mock.callCount(), 1);
  now += 2;
  await tab.morphoReadApiFetcher('/v0/blue/markets', new URLSearchParams());
  assert.equal(get.mock.callCount(), 2);
});

function browserWithLock(t, beforeGrant) {
  const previous = globalThis.document;
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  globalThis.document = page;
  const disk = new Map();
  t.mock.method(storage, 'getItem', (key) => disk.get(key) ?? null);
  t.mock.method(storage, 'setItem', (key, value) => disk.set(key, value));
  const get = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { value: 1 } }));
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const locks = {
    async request(_, grant) {
      await beforeGrant(disk, page);
      return grant();
    },
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
  t.after(() => {
    globalThis.document = previous;
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });
  delete require.cache[require.resolve('../src/data-sources/morpho-api/fetchers')];
  const tab = require('../src/data-sources/morpho-api/fetchers');
  return { tab, get, disk, page };
}

test('a shared 429 during lock contention prevents REST dispatch and budget consumption', async (t) => {
  const { tab, get, disk } = browserWithLock(t, (store) => store.set('monarch_morpho_rate_limit_until', String(Date.now() + 30000)));
  await assert.rejects(tab.morphoReadApiFetcher('/v0/blue/markets', new URLSearchParams()), /429 rate limit cooldown/);
  assert.equal(get.mock.callCount(), 0);
  assert.ok(!disk.has('monarch_morpho_starts_v1'));
});

test('an opaque preflight failure in another tab during lock contention blocks GraphQL', async (t) => {
  const { tab, get } = browserWithLock(t, (store) => store.set('monarch_morpho_graphql_network_backoff_until', String(Date.now() + 30000)));
  await assert.rejects(tab.morphoGraphqlFetcher(query, {}), /temporarily unreachable/);
  assert.equal(get.mock.callCount(), 0);
});

test('a GraphQL read superseded while waiting for the lock never sends', async (t) => {
  const controller = new AbortController();
  const { tab, get } = browserWithLock(t, () => controller.abort());
  await assert.rejects(tab.morphoGraphqlFetcher(query, {}, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(get.mock.callCount(), 0);
});

test('a tab hidden while waiting for the lock waits for visibility and reserves once', async (t) => {
  let first = true;
  const { tab, get, disk, page } = browserWithLock(t, () => {
    if (first) page.visibilityState = 'hidden';
    first = false;
  });
  const read = tab.morphoGraphqlFetcher(query, {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(get.mock.callCount(), 0);
  assert.ok(!disk.has('monarch_morpho_starts_v1'));
  page.visibilityState = 'visible';
  page.dispatchEvent(new Event('visibilitychange'));
  await read;
  assert.equal(get.mock.callCount(), 1);
  assert.equal(JSON.parse(disk.get('monarch_morpho_starts_v1')).length, 1);
});

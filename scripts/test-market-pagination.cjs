'use strict';

require('tsx/cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { fitMarketRows } = require('../src/hooks/usePagination');
const { useMarketPreferences } = require('../src/stores/useMarketPreferences');

test('auto fits complete rows and keeps the expansion reserve below the table', () => {
  assert.deepEqual(fitMarketRows(640, 59.875), { pageSize: 8, inset: 0 });
  assert.deepEqual(fitMarketRows(639, 59.875), { pageSize: 7, inset: 29 });
  assert.deepEqual(fitMarketRows(587, 60), { pageSize: 7, inset: 3 });
  assert.deepEqual(fitMarketRows(767, 60), { pageSize: 10, inset: 3 });
  assert.deepEqual(fitMarketRows(767, 49), { pageSize: 12, inset: 9 });
  assert.deepEqual(fitMarketRows(-1, 60), { pageSize: 1, inset: 0 });
});

test('the old default migrates to Auto while custom market page sizes and filters survive', () => {
  const { migrate } = useMarketPreferences.persist.getOptions();
  assert.equal(useMarketPreferences.getInitialState().autoPageSize, true);
  assert.equal(migrate({ entriesPerPage: 8 }, 2).autoPageSize, true);
  assert.deepEqual(migrate({ entriesPerPage: 17, starredMarkets: ['abc'] }, 2), {
    entriesPerPage: 17,
    starredMarkets: ['abc'],
    autoPageSize: false,
    columnVisibility: useMarketPreferences.getInitialState().columnVisibility,
  });
  assert.equal(migrate({ entriesPerPage: 0.5 }, 2).entriesPerPage, 8);
});

test('a temporary gap between rate warnings does not start a larger page request', () => {
  const withWarning = fitMarketRows(660, 60);
  const whileLoading = fitMarketRows(720, 60, 60);
  assert.equal(whileLoading.pageSize, withWarning.pageSize);
  assert.equal(fitMarketRows(720, 60).pageSize, 9);
});

test('Trusted By starts enabled and migrates the old hidden default without resetting other columns', () => {
  const { migrate } = useMarketPreferences.persist.getOptions();
  assert.equal(useMarketPreferences.getInitialState().columnVisibility.trustedBy, true);
  const migrated = migrate({ columnVisibility: { trustedBy: false, totalSupply: false, liquidity: true } }, 3);
  assert.equal(migrated.columnVisibility.trustedBy, true);
  assert.equal(migrated.columnVisibility.totalSupply, false);
  assert.equal(migrated.columnVisibility.liquidity, true);
  assert.equal(migrate({ columnVisibility: { trustedBy: false } }, 4).columnVisibility.trustedBy, false);
});

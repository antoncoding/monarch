'use strict';

require('tsx/cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { fitMarketRows } = require('../src/hooks/usePagination');
const { useMarketPreferences } = require('../src/stores/useMarketPreferences');

test('Auto keeps at least eight rows even when there is no space for expansion', () => {
  assert.deepEqual(fitMarketRows(480, 59.875), { pageSize: 8, inset: 0 });
  assert.deepEqual(fitMarketRows(455, 60), { pageSize: 8, inset: 0 });
  assert.deepEqual(fitMarketRows(455, 60, 0, 150), { pageSize: 8, inset: 0 });
  assert.deepEqual(fitMarketRows(-1, 60), { pageSize: 8, inset: 0 });
});

test('Auto centers the collapsed table and spends its margins on actual details without repaging', () => {
  assert.deepEqual(fitMarketRows(587, 60), { pageSize: 8, inset: 53 });
  assert.deepEqual(fitMarketRows(587, 60, 0, 132), { pageSize: 8, inset: 0 });
  assert.deepEqual(fitMarketRows(767, 60), { pageSize: 10, inset: 83 });
  assert.deepEqual(fitMarketRows(767, 60, 0, 146), { pageSize: 10, inset: 10 });
  assert.deepEqual(fitMarketRows(1127, 60), { pageSize: 16, inset: 83 });
  assert.deepEqual(fitMarketRows(767, 49), { pageSize: 12, inset: 89 });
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

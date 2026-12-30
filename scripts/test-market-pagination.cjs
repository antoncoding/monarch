'use strict';

require('tsx/cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { fitMarketRows } = require('../src/hooks/usePagination');
const { useMarketPreferences } = require('../src/stores/useMarketPreferences');

test('Auto keeps at least eight rows even when there is no space for expansion', () => {
  assert.equal(fitMarketRows(480, 59.875), 8);
  assert.equal(fitMarketRows(455, 60), 8);
  assert.equal(fitMarketRows(-1, 60), 8);
});

test('Auto changes only the row count and keeps space for details at the bottom', () => {
  assert.equal(fitMarketRows(583, 60), 8);
  assert.equal(fitMarketRows(759, 60), 9);
  assert.equal(fitMarketRows(760, 60), 10);
  assert.equal(fitMarketRows(763, 60), 10);
  assert.equal(fitMarketRows(1123, 60), 16);
  assert.equal(fitMarketRows(763, 49), 12);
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
  assert.equal(whileLoading, withWarning);
  assert.equal(fitMarketRows(720, 60), 9);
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

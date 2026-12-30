'use strict';

require('tsx/cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { fitMarketRows } = require('../src/hooks/usePagination');
const { useMarketPreferences } = require('../src/stores/useMarketPreferences');

test('auto pagination fits complete rows and divides the unused space between the top and bottom', () => {
  assert.deepEqual(fitMarketRows(480, 59.875), { pageSize: 8, inset: 0 });
  assert.deepEqual(fitMarketRows(479, 59.875), { pageSize: 7, inset: 29 });
  assert.deepEqual(fitMarketRows(735, 60), { pageSize: 12, inset: 7 });
  assert.deepEqual(fitMarketRows(735, 49), { pageSize: 15, inset: 0 });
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
  });
  assert.deepEqual(migrate({ entriesPerPage: 0.5 }, 2), { entriesPerPage: 8, autoPageSize: true });
});

test('a temporary gap between rate warnings does not start a larger page request', () => {
  const withWarning = fitMarketRows(660, 60);
  const whileLoading = fitMarketRows(720, 60, 60);
  assert.equal(whileLoading.pageSize, withWarning.pageSize);
  assert.equal(fitMarketRows(720, 60).pageSize, 12);
});

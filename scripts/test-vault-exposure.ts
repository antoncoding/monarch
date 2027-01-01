import assert from 'node:assert/strict';
import test from 'node:test';
import type { Address } from 'viem';
import type { MidnightMarket, MidnightPosition } from '../src/data-sources/morpho-api/midnight';
import type { VaultOverviewAdapter } from '../src/data-sources/morpho-api/vault-overview';
import {
  activeVaultCredit,
  adapterKind,
  allocationMix,
  formatAssets,
  formatAssetValue,
  percentOfAssets,
  matchesMarket,
  isFixedLoanCollateral,
  midnightCollateralDisplay,
  percentage,
  resolveVaultDisplayAsset,
} from '../src/features/vault/utils/exposure';

const address: Address = '0x1111111111111111111111111111111111111111';
const asset = { address, symbol: 'USDC', decimals: 6 };
const adapter: VaultOverviewAdapter = {
  address,
  kind: 'midnight',
  target: 'midnight',
  realAssets: 300n,
  allocatedAssets: 360n,
  absoluteCap: null,
  relativeCapWad: null,
  markets: [],
};

test('either verified source can unblock the vault display while the other one is pending', () => {
  const ready = { asset, loading: false };
  assert.deepEqual(resolveVaultDisplayAsset({ pending: true }), { asset: undefined, loading: true });
  assert.deepEqual(resolveVaultDisplayAsset({ morphoAsset: asset, pending: true }), ready);
  assert.deepEqual(resolveVaultDisplayAsset({ assetAddress: address, token: asset, pending: true }), ready);
  assert.deepEqual(resolveVaultDisplayAsset({ morphoAsset: asset, pending: false }), ready);
});

test('the vault display rejects Morpho metadata for a different asset', () => {
  const other: Address = '0x2222222222222222222222222222222222222222';
  assert.deepEqual(resolveVaultDisplayAsset({ assetAddress: other, morphoAsset: asset, pending: false }), {
    asset: undefined,
    loading: false,
  });
});

test('use real assets once for each linked adapter, and the vault’s explicit idle value', () => {
  const blue = { ...adapter, kind: 'morpho_market_v1_v2', target: 'blue_market', realAssets: 550n };
  const other = { ...adapter, kind: 'unknown', target: 'unknown', realAssets: 50n };
  const mix = allocationMix([adapter, blue, other, { ...adapter, realAssets: 90n }], 10n);
  assert.deepEqual(mix, [
    { kind: 'Blue', value: 550n },
    { kind: 'Midnight', value: 390n },
    { kind: 'Other adapters', value: 50n },
    { kind: 'Idle', value: 10n },
  ]);
  assert.equal(adapterKind({ ...adapter, kind: 'custom' }), 'Other adapters');
  assert.equal(adapterKind({ ...adapter, target: 'unknown' }), 'Other adapters');
});

test('missing values never become zero or idle and small amounts remain visible', () => {
  assert.deepEqual(allocationMix([adapter, { ...adapter, realAssets: null }], undefined), [
    { kind: 'Midnight', value: null },
    { kind: 'Idle', value: null },
  ]);
  assert.equal(formatAssets(null, asset), '-');
  assert.equal(formatAssets(0n, asset), '0 USDC');
  assert.equal(formatAssets(1n, asset), '<0.01 USDC');
  assert.equal(percentage(1n, 1000000n), '<0.01%');
  assert.equal(percentage(10n, undefined), '-');
  assert.equal(percentage(0n, 100n), '0%');
});

const base = { chainId: 1, marketId: '0x01', marketFamilyId: '0xf1', loanToken: address, maturity: 1_700_000_000 } as const;
const position: MidnightPosition = {
  ...base,
  userAddress: address,
  type: 'lend',
  credit: 123n,
  costBasisWad: null,
  debt: 0n,
  pendingFee: 3n,
  netCredit: 120n,
  lossFactor: 0n,
  createdAt: 1_600_000_000,
  effectiveApr: null,
  collaterals: [],
};
test('keep matured positive positions, sort chronologically and drop fully redeemed credit', () => {
  const later = { ...position, maturity: 2_000_000_000 };
  assert.deepEqual(activeVaultCredit([later, position, { ...position, credit: 0n, netCredit: 0n, pendingFee: 0n }], address), [
    position,
    later,
  ]);
  assert.throws(() => activeVaultCredit([position], '0x2222222222222222222222222222222222222222'));
  assert.throws(() => activeVaultCredit([{ ...position, type: 'borrow', debt: 1n }], address));
});

test('only show matching collateral and gates for the exact position', () => {
  const market: MidnightMarket = {
    ...base,
    listed: false,
    enterGate: address,
    liquidatorGate: address,
    rcfThreshold: 10n,
    lendDepth: null,
    borrowDepth: null,
    collaterals: [],
  };
  assert.ok(matchesMarket(position, market));
  assert.equal(matchesMarket(position, { ...market, chainId: 8453 }), false);
  assert.equal(matchesMarket(position, { ...market, marketFamilyId: '0xf2' }), false);
  assert.equal(matchesMarket(position, { ...market, maturity: position.maturity + 1 }), false);
});

test('only label the matching loan token and verified chain-specific Midnight oracle as fixed', () => {
  const collateral = {
    token: address,
    oracle: '0x8d1A84515B54C58bAc3b18315B6b1f17dA5cf6ca',
    lltv: 980000000000000000n,
    liquidationCursor: 300000000000000000n,
  } as const;
  assert.ok(isFixedLoanCollateral(base, collateral));
  assert.equal(isFixedLoanCollateral({ ...base, chainId: 8453 }, collateral), false);
  assert.equal(isFixedLoanCollateral(base, { ...collateral, oracle: address }), false);
  assert.equal(isFixedLoanCollateral(base, { ...collateral, token: '0x2222222222222222222222222222222222222222' }), false);
  assert.equal(isFixedLoanCollateral(base, { ...collateral, lltv: 860000000000000000n }), false);
});

test('compare unrounded vault shares, including tiny positions and credit above current value', () => {
  const total = 30_890_000_000_000n;
  const primeDue = 2_011_405_878_174n;
  const mfOne = 10_193_576_050_000n;
  assert.equal(percentage(primeDue, total), '6.51%');
  assert.equal(percentage(mfOne, total), '33%');
  const primeShare = percentOfAssets(primeDue, total);
  const mfShare = percentOfAssets(mfOne, total);
  assert.ok(primeShare && mfShare);
  assert.ok(Math.abs(primeShare / mfShare - Number(primeDue) / Number(mfOne)) < 1e-14);
  assert.equal(percentOfAssets(0n, total), 0);
  assert.equal(percentOfAssets(null, total), null);
  assert.equal(percentOfAssets(primeDue, 0n), null);
  assert.equal(percentOfAssets(primeDue, undefined), null);
  assert.ok((percentOfAssets(1n, total) ?? 0) > 0);
  assert.equal(percentage(1n, total), '<0.01%');
  assert.equal(percentage(1_002n, 1_000n), '100.2%');
  assert.equal(formatAssetValue(3_797_669_400_000n, 6, 'column'), '3,797,669.40');
  assert.equal(formatAssetValue(1n, 6, 'column'), '<0.01');
});

test('collapse the standard loan token only for a two-collateral market, regardless of token order', () => {
  const loan = {
    token: address,
    oracle: '0x8d1A84515B54C58bAc3b18315B6b1f17dA5cf6ca',
    lltv: 980000000000000000n,
    liquidationCursor: 300000000000000000n,
  } as const;
  const primary = { ...loan, token: '0x2222222222222222222222222222222222222222', lltv: 860000000000000000n } as const;
  const market: MidnightMarket = {
    ...base,
    listed: true,
    enterGate: address,
    liquidatorGate: address,
    rcfThreshold: 10n,
    lendDepth: null,
    borrowDepth: null,
    collaterals: [loan, primary],
  };
  for (const collaterals of [
    [loan, primary],
    [primary, loan],
  ]) {
    assert.deepEqual(midnightCollateralDisplay({ ...market, collaterals }), { summary: [primary], auxiliary: loan });
  }
  const custom: MidnightMarket[] = [
    { ...market, chainId: 8453 },
    { ...market, collaterals: [loan] },
    { ...market, collaterals: [{ ...loan, oracle: address }, primary] },
    { ...market, collaterals: [{ ...loan, lltv: 990000000000000000n }, primary] },
    { ...market, collaterals: [{ ...loan, liquidationCursor: 0n }, primary] },
    { ...market, collaterals: [loan, primary, { ...primary, token: '0x3333333333333333333333333333333333333333' }] },
  ];
  for (const m of custom) assert.deepEqual(midnightCollateralDisplay(m), { summary: m.collaterals, auxiliary: undefined });
});

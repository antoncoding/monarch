import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { encodeAbiParameters, keccak256, parseAbiParameters, zeroAddress } from 'viem';

// The shared Blue decoder imports network icons through the app's network configuration.
const load = createRequire(import.meta.url);
for (const extension of ['.png', '.svg', '.webp', '.jpg']) load.extensions[extension] = () => undefined;
const { decodeVaultCapTarget } = load('../src/features/vault/utils/cap-target') as typeof import('../src/features/vault/utils/cap-target');
const { getAdapterCapId, getCollateralCapId, getMarketCapId } = load('../src/utils/morpho') as typeof import('../src/utils/morpho');

const adapter = `0x${'11'.repeat(20)}` as const;
const token = `0x${'22'.repeat(20)}` as const;
const loan = `0x${'33'.repeat(20)}` as const;
const oracle = `0x${'44'.repeat(20)}` as const;
const gate = `0x${'55'.repeat(20)}` as const;
const lltv = 860000000000000000n;
const blue = { loanToken: loan, collateralToken: token, oracle, irm: zeroAddress, lltv };
const duration = (seconds: bigint) =>
  encodeAbiParameters(parseAbiParameters('string,address,uint256'), ['this/duration', adapter, seconds]);

function family(cursor: bigint) {
  return encodeAbiParameters(parseAbiParameters('string,(address,uint256,uint256,address)[],uint256,address,address'), [
    'collateralParams/rcfThreshold/liquidatorGate/enterGate',
    [
      [token, lltv, cursor, oracle],
      [loan, 980000000000000000n, 300000000000000000n, oracle],
    ],
    300000000000n,
    zeroAddress,
    gate,
  ]);
}

test('distinguishes adapter, shared collateral and adapter-specific Blue market caps', () => {
  assert.deepEqual(decodeVaultCapTarget(getAdapterCapId(adapter).params), { type: 'adapter', adapterAddress: adapter });
  assert.deepEqual(decodeVaultCapTarget(getCollateralCapId(token).params), { type: 'collateral', collateralToken: token });
  const marketId = keccak256(
    encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [loan, token, oracle, zeroAddress, lltv]),
  );
  assert.deepEqual(decodeVaultCapTarget(getMarketCapId(adapter, blue).params), {
    type: 'market',
    adapterAddress: adapter,
    marketId,
    marketParams: blue,
  });
});

test('Midnight family caps cover every collateral, liquidation cursor and both gates', () => {
  const data = family(300000000000000000n);
  const target = decodeVaultCapTarget(`0x${data.slice(2).toUpperCase()}`);
  assert.deepEqual(target, {
    type: 'midnight-family',
    familyId: keccak256(data),
    collaterals: [
      { token, lltv, oracle },
      { token: loan, lltv: 980000000000000000n, oracle },
    ],
    rcfThreshold: 300000000000n,
    liquidatorGate: zeroAddress,
    enterGate: gate,
  });
  assert.notDeepEqual(decodeVaultCapTarget(family(200000000000000000n)), target);
});

test('duration caps carry a positive uint32 threshold in seconds for the specified adapter', () => {
  assert.deepEqual(decodeVaultCapTarget(duration(2592000n)), { type: 'duration', adapterAddress: adapter, seconds: 2592000n });
  assert.deepEqual(decodeVaultCapTarget(duration(0n)), { type: 'unknown' });
  assert.deepEqual(decodeVaultCapTarget(duration(1n << 32n)), { type: 'unknown' });
});

test('unrecognized, truncated, padded or extended cap data does not acquire a known target', () => {
  const data = getAdapterCapId(adapter).params;
  const future = encodeAbiParameters(parseAbiParameters('string,address'), ['future', adapter]);
  const padded = `${data.slice(0, -2)}ff`;
  const extraWord = '00'.repeat(32);
  const extraField = encodeAbiParameters(parseAbiParameters('string,address,uint256'), ['this', adapter, 1n]);
  const malformed = ['', '0x', '0xgg', future, padded, extraField, family(1n).slice(0, -64), duration(1n).slice(0, -1)];
  for (const valid of [data, getCollateralCapId(token).params, getMarketCapId(adapter, blue).params, family(1n), duration(1n)]) {
    malformed.push(valid + extraWord);
  }
  for (const encoding of malformed) assert.deepEqual(decodeVaultCapTarget(encoding), { type: 'unknown' });
});

import { type Address, decodeAbiParameters, encodeAbiParameters, type Hex, isHex, keccak256, parseAbiParameters } from 'viem';
import { getAdapterCapId, getCollateralCapId, getMarketCapId, parseCapIdParams } from '@/utils/morpho';
import type { MarketParams } from '@/utils/types';

export type VaultCapTarget =
  | { type: 'collateral'; collateralToken: Address }
  | { type: 'market'; adapterAddress: Address; marketId: string; marketParams: MarketParams }
  | { type: 'adapter'; adapterAddress: Address }
  | {
      type: 'midnight-family';
      /** Vault cap ID, shared across maturities and adapters. */
      familyId: Hex;
      collaterals: { token: Address; lltv: bigint; oracle: Address }[];
      rcfThreshold: bigint;
      liquidatorGate: Address;
      enterGate: Address;
    }
  | { type: 'duration'; adapterAddress: Address; seconds: bigint }
  | { type: 'unknown' };

// https://docs.morpho.org/curate/tutorials-v2/deploy-midnight-adapter/#cap-ids
const familyTag = 'collateralParams/rcfThreshold/liquidatorGate/enterGate';
const familyAbi = parseAbiParameters(
  'string, (address token, uint256 lltv, uint256 liquidationCursor, address oracle)[], uint256, address, address',
);
const durationAbi = parseAbiParameters('string, address, uint256');

/** The entire byte string determines the cap. Reject noncanonical offsets, padding and trailing bytes even if the ABI decoder accepts them. */
export function decodeVaultCapTarget(idData: string): VaultCapTarget {
  if (!isHex(idData) || (idData.length - 2) % 64 !== 0) return { type: 'unknown' };
  try {
    const canonical = idData.toLowerCase();
    const [tag] = decodeAbiParameters([{ type: 'string' }], idData);
    if (tag === familyTag) {
      const decoded = decodeAbiParameters(familyAbi, idData);
      const [, params, rcfThreshold, liquidatorGate, enterGate] = decoded;
      if (!params.length || params.length > 128 || encodeAbiParameters(familyAbi, decoded) !== canonical) return { type: 'unknown' };
      return {
        type: 'midnight-family',
        familyId: keccak256(idData),
        collaterals: params.map(({ token, lltv, oracle }) => ({ token, lltv, oracle })),
        rcfThreshold,
        liquidatorGate,
        enterGate,
      };
    }
    if (tag === 'this/duration') {
      const decoded = decodeAbiParameters(durationAbi, idData);
      const [, adapterAddress, seconds] = decoded;
      // The adapter stores positive uint32 thresholds, encoded as uint256 in the cap.
      if (seconds === 0n || seconds > 0xffffffffn || encodeAbiParameters(durationAbi, decoded) !== canonical) return { type: 'unknown' };
      return { type: 'duration', adapterAddress, seconds };
    }

    const { type, adapterAddress, collateralToken, marketId, marketParams } = parseCapIdParams(idData);
    if (type === 'adapter' && adapterAddress && getAdapterCapId(adapterAddress).params === canonical) {
      return { type, adapterAddress };
    }
    if (type === 'collateral' && collateralToken && getCollateralCapId(collateralToken).params === canonical) {
      return { type, collateralToken };
    }
    if (
      type === 'market' &&
      adapterAddress &&
      marketId &&
      marketParams &&
      getMarketCapId(adapterAddress, marketParams).params === canonical
    ) {
      return { type, adapterAddress, marketId, marketParams };
    }
  } catch {
    // A vault can submit arbitrary idData, including incomplete ABI payloads.
  }
  return { type: 'unknown' };
}

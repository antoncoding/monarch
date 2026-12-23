import { Market as BlueMarket, MarketParams as BlueMarketParams, MarketUtils } from '@morpho-org/blue-sdk';
import { type Address, decodeAbiParameters, encodeAbiParameters, keccak256, parseAbiParameters, zeroAddress } from 'viem';
import { SupportedNetworks } from './networks';
import { type Market, type MarketParams, UserTxTypes } from './types';
// appended to the end of datahash to identify a monarch tx
export const MONARCH_TX_IDENTIFIER = 'beef';

export const getMorphoAddress = (chain: SupportedNetworks) => {
  switch (chain) {
    case SupportedNetworks.Mainnet:
      return '0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb';
    case SupportedNetworks.Optimism:
      return '0xce95AfbB8EA029495c66020883F87aaE8864AF92';
    case SupportedNetworks.Base:
      return '0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb';
    case SupportedNetworks.Polygon:
      return '0x1bf0c2541f820e775182832f06c0b7fc27a25f67';
    case SupportedNetworks.Unichain:
      return '0x8f5ae9cddb9f68de460c77730b018ae7e04a140a';
    case SupportedNetworks.Arbitrum:
      return '0x6c247b1F6182318877311737BaC0844bAa518F5e';
    case SupportedNetworks.Etherlink:
      return '0xbCE7364E63C3B13C73E9977a83c9704E2aCa876e';
    case SupportedNetworks.HyperEVM:
      return '0x68e37dE8d93d3496ae143F2E900490f6280C57cD';
    case SupportedNetworks.Monad:
      return '0xD5D960E8C380B724a48AC59E2DfF1b2CB4a1eAee';
    case SupportedNetworks.Robinhood:
      return '0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010';
    case SupportedNetworks.Katana:
      return '0xD50F2DffFd62f94Ee4AEd9ca05C61d0753268aBc';
    default:
      return zeroAddress;
  }
};

export const getBundlerV2 = (chain: SupportedNetworks) => {
  switch (chain) {
    case SupportedNetworks.Mainnet:
      return '0x4095F064B8d3c3548A3bebfd0Bbfd04750E30077';
    case SupportedNetworks.Optimism:
      return '0x5738366B9348f22607294007e75114922dF2a16A'; // ChainAgnosticBundlerV2 we deployed
    case SupportedNetworks.Base:
      // ChainAgnosticBundlerV2
      return '0x23055618898e202386e6c13955a58D3C68200BFB';
    case SupportedNetworks.Polygon:
      return '0x5738366B9348f22607294007e75114922dF2a16A'; // ChainAgnosticBundlerV2 we deployed
    case SupportedNetworks.Unichain:
      return '0x5738366B9348f22607294007e75114922dF2a16A'; // ChainAgnosticBundlerV2 we deployed
    case SupportedNetworks.Arbitrum:
      return '0x5738366B9348f22607294007e75114922dF2a16A'; // ChainAgnosticBundlerV2 we deployed
    case SupportedNetworks.Etherlink:
      return '0x5738366B9348f22607294007e75114922dF2a16A';
    case SupportedNetworks.HyperEVM:
      return '0x5738366B9348f22607294007e75114922dF2a16A'; // ChainAgnosticBundlerV2 we deployed
    case SupportedNetworks.Monad:
      return '0x5738366B9348f22607294007e75114922dF2a16A';
    case SupportedNetworks.Robinhood:
      return '0x5B0b35c12aAC51Fb6A9034559710f27811677953';
    case SupportedNetworks.Katana:
      return '0x5738366B9348f22607294007e75114922dF2a16A';
    default:
      return zeroAddress;
  }
};

export const getIRMTitle = (address: string) => {
  switch (address.toLowerCase()) {
    case '0x870ac11d48b15db9a138cf899d20f13f79ba00bc':
      return 'Adaptive Curve';
    case '0x8cd70a8f399428456b29546bc5dbe10ab6a06ef6': // on optimism
      return 'Adaptive Curve';
    case '0x46415998764c29ab2a25cbea6254146d50d22687': // on base
      return 'Adaptive Curve';
    case '0xe675a2161d4a6e2de2eed70ac98eebf257fbf0b0': // on polygon
      return 'Adaptive Curve';
    case '0x9a6061d51743b31d2c3be75d83781fa423f53f0e': // on unichain
      return 'Adaptive Curve';
    case '0x66f30587fb8d4206918deb78eca7d5ebbafd06da': // on arbitrum
      return 'Adaptive Curve';
    case '0xc1523be776e66ba07b609b1914d0925278f21fe5': // on etherlink
      return 'Adaptive Curve';
    case '0xd4a426f010986dcad727e8dd6eed44ca4a9b7483': // on hyperevm
      return 'Adaptive Curve';
    case '0x09475a3d6ea8c314c592b1a3799bde044e2f400f': // on monad
      return 'Adaptive Curve';
    case '0x2bd3d5965b26b51814ac95127b2b80dd6ccc0fa1': // on robinhood
      return 'Adaptive Curve';
    case '0x4f708c0ae7ded3d74736594c2109c2e3c065b428': // on katana
      return 'Adaptive Curve';
    default:
      return 'Unknown IRM';
  }
};

export const actionTypeToText = (type: UserTxTypes) => {
  switch (type) {
    case UserTxTypes.MarketBorrow:
      return 'Borrow';
    case UserTxTypes.MarketSupply:
      return 'Supply';
    case UserTxTypes.MarketWithdraw:
      return 'Withdraw';
    case UserTxTypes.MarketSupplyCollateral:
      return 'Supply collateral';
    case UserTxTypes.MarketWithdrawCollateral:
      return 'Withdraw collateral';
    default:
      return type;
  }
};

const MAINNET_GENESIS_DATE = new Date('2023-12-28T09:09:23.000Z');

export function getMorphoGenesisDate(chainId: number): Date {
  switch (chainId) {
    case SupportedNetworks.Mainnet:
      return new Date('2023-12-28T09:09:23.000Z');
    case SupportedNetworks.Base:
      return new Date('2024-05-03T13:40:43.000Z');
    case SupportedNetworks.Optimism:
      return new Date('2026-01-17T06:39:15.000Z');
    case SupportedNetworks.Polygon:
      return new Date('2025-01-20T14:03:12.000Z');
    case SupportedNetworks.Unichain:
      return new Date('2025-02-18T14:03:06.000Z');
    case SupportedNetworks.Arbitrum:
      return new Date('2025-01-17T18:04:51.000Z');
    case SupportedNetworks.Etherlink:
      return new Date('2025-07-14T20:41:53.000Z');
    case SupportedNetworks.HyperEVM:
      return new Date('2025-04-03T16:52:00.000Z');
    case SupportedNetworks.Monad:
      return new Date('2025-10-28T10:40:00.000Z');
    case SupportedNetworks.Robinhood:
      return new Date('2026-05-11T08:55:04.000Z');
    case SupportedNetworks.Katana:
      return new Date('2026-01-03T22:37:06.000Z');
    default:
      return MAINNET_GENESIS_DATE; // default to mainnet
  }
}

// ============================================================================
// Cap ID Utilities for Morpho Market Adapters
// ============================================================================

export function getAdapterCapId(adapterAddress: Address): {
  params: string;
  id: string;
} {
  // Solidity
  // adapterId = keccak256(abi.encode("this", address(this)));
  const params = encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['this', adapterAddress]);

  return { params, id: keccak256(params) };
}

export function getCollateralCapId(collateralToken: Address): {
  params: string;
  id: string;
} {
  // Solidity
  // id = keccak256(abi.encode("collateralToken", marketParams.collateralToken));
  const params = encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['collateralToken', collateralToken]);

  return { params, id: keccak256(params) };
}

export function getMarketCapId(adopterAddress: Address, marketParams: MarketParams): { params: string; id: string } {
  // Solidity
  // id = keccak256(abi.encode("this/marketParams", address(this), marketParams));
  const encoded = encodeAbiParameters(
    [
      { type: 'string' },
      { type: 'address' },
      {
        type: 'tuple',
        components: [
          { type: 'address', name: 'loanToken' },
          { type: 'address', name: 'collateralToken' },
          { type: 'address', name: 'oracle' },
          { type: 'address', name: 'irm' },
          { type: 'uint256', name: 'lltv' },
        ],
      },
    ],
    [
      'this/marketParams',
      adopterAddress,
      {
        loanToken: marketParams.loanToken,
        collateralToken: marketParams.collateralToken,
        oracle: marketParams.oracle,
        irm: marketParams.irm,
        lltv: marketParams.lltv,
      },
    ],
  );
  const id = keccak256(encoded);

  return { params: encoded, id };
}

/**
 * Parses the encoded idParams to determine the cap type and extract relevant data.
 *
 * @param idParams - The encoded ABI parameters (hex string starting with 0x)
 * @returns Object containing the cap type and extracted addresses/marketId
 */
export function parseCapIdParams(idParams: string): {
  type: 'adapter' | 'collateral' | 'market' | 'unknown';
  adapterAddress?: Address;
  collateralToken?: Address;
  marketParams?: MarketParams;
  marketId?: string;
} {
  try {
    // First, try to decode as adapter cap: (string, address)
    // Pattern: ("this", adapterAddress)
    try {
      const decoded = decodeAbiParameters([{ type: 'string' }, { type: 'address' }], idParams as `0x${string}`);

      if (decoded[0] === 'this') {
        return {
          type: 'adapter',
          adapterAddress: decoded[1] as Address,
        };
      }

      if (decoded[0] === 'collateralToken') {
        return {
          type: 'collateral',
          collateralToken: decoded[1] as Address,
        };
      }
    } catch {
      // Not a simple (string, address) pattern, try market pattern
    }

    // Try to decode as market cap: (string, address, marketParams)
    // Pattern: ("this/marketParams", adapterAddress, marketParams)
    try {
      const marketParamsType = parseAbiParameters(
        '(address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)',
      );
      const marketParamsComponents = parseAbiParameters(
        '(address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)',
      );

      const decoded = decodeAbiParameters(
        [{ type: 'string' }, { type: 'address' }, { type: 'tuple', components: marketParamsComponents }],
        idParams as `0x${string}`,
      );

      if (decoded[0] === 'this/marketParams') {
        const marketParamsBlock = decoded[2] as [any];

        const marketParams = marketParamsBlock[0] as any as MarketParams;

        // Create a market ID hash from the market params
        const marketId = keccak256(encodeAbiParameters(marketParamsType, [marketParams]));

        return {
          type: 'market',
          adapterAddress: decoded[1] as Address,
          marketParams,
          marketId,
        };
      }
    } catch {
      // Not a market pattern
    }

    // Fallback: could not decode
    return { type: 'unknown' };
  } catch (error) {
    console.error('Error parsing idParams:', error);
    return { type: 'unknown' };
  }
}

export function encodeMarketParams(marketParams: Market): `0x${string}` {
  return encodeAbiParameters(
    [
      {
        type: 'tuple',
        components: [
          { type: 'address', name: 'loanToken' },
          { type: 'address', name: 'collateralToken' },
          { type: 'address', name: 'oracle' },
          { type: 'address', name: 'irm' },
          { type: 'uint256', name: 'lltv' },
        ],
      },
    ],
    [
      {
        loanToken: marketParams.loanAsset.address as Address,
        collateralToken: marketParams.collateralAsset.address as Address,
        oracle: marketParams.oracleAddress as Address,
        irm: marketParams.irmAddress as Address,
        lltv: BigInt(marketParams.lltv),
      },
    ],
  );
}

// ============================================================================
// Supply Preview Utilities
// ============================================================================

type MarketStatePreview = {
  supplyApy: number;
  borrowApy: number;
  utilization: number; // scaled down WAD
  totalSupplyAssets: bigint;
  totalBorrowAssets: bigint;
  liquidityAssets: bigint;
};

type EstimateLiquidationRepaidAmountParams = {
  seizedAssets: bigint;
  repaidShares: bigint;
  oraclePrice: bigint;
  totalBorrowAssets: bigint;
  totalBorrowShares: bigint;
  lltv: bigint;
};

export function estimateLiquidationRepaidAmount({
  seizedAssets,
  repaidShares,
  oraclePrice,
  totalBorrowAssets,
  totalBorrowShares,
  lltv,
}: EstimateLiquidationRepaidAmountParams): bigint {
  const marketState = {
    totalBorrowAssets,
    totalBorrowShares,
    price: oraclePrice,
  };

  if (repaidShares > 0n) {
    return MarketUtils.toBorrowAssets(repaidShares, marketState, 'Up');
  }

  if (seizedAssets > 0n && oraclePrice > 0n) {
    const derivedRepaidShares =
      MarketUtils.getLiquidationRepaidShares(seizedAssets, marketState, {
        lltv,
      }) ?? 0n;
    return MarketUtils.toBorrowAssets(derivedRepaidShares, marketState, 'Up');
  }

  return 0n;
}

export function getBlueMarketParams(market: Market) {
  return new BlueMarketParams({
    loanToken: market.loanAsset.address as Address,
    collateralToken: market.collateralAsset.address as Address,
    oracle: market.oracleAddress as Address,
    irm: market.irmAddress as Address,
    lltv: BigInt(market.lltv),
  });
}

/**
 * Simulates market state changes based on supply and borrow deltas.
 *
 * @param market - The market configuration and state
 * @param supplyDelta - Supply delta (positive: supply(), negative: withdraw())
 * @param borrowDelta - Borrow delta (positive: borrow(), negative: repay())
 * @returns The estimated market state after the action, or null if simulation fails
 */
export function previewMarketState(market: Market, supplyDelta?: bigint, borrowDelta?: bigint): MarketStatePreview | null {
  try {
    const blueMarket = new BlueMarket({
      params: getBlueMarketParams(market),
      totalSupplyAssets: BigInt(market.state.supplyAssets),
      totalBorrowAssets: BigInt(market.state.borrowAssets),
      totalSupplyShares: BigInt(market.state.supplyShares),
      totalBorrowShares: BigInt(market.state.borrowShares),
      lastUpdate: BigInt(market.state.timestamp),
      rateAtTarget: BigInt(market.state.rateAtTarget),
      fee: BigInt(Math.floor(market.state.fee * 1e18)),
    });

    // Accrue at the original utilization before applying the user's changes.
    const timestamp = BigInt(Math.max(market.state.timestamp, market.state.ratesAsOf ?? Math.floor(Date.now() / 1000)));
    let updated = blueMarket.accrueInterest(timestamp);

    // Apply supply delta
    if (supplyDelta && supplyDelta !== 0n) {
      if (supplyDelta > 0n) {
        // Positive delta: supply
        const result = updated.supply(supplyDelta, 0n);
        updated = result.market;
      } else {
        // Negative delta: withdraw (pass positive amount)
        const result = updated.withdraw(-supplyDelta, 0n);
        updated = result.market;
      }
    }

    // Apply borrow delta
    if (borrowDelta && borrowDelta !== 0n) {
      if (borrowDelta > 0n) {
        // Positive delta: borrow
        const result = updated.borrow(borrowDelta, 0n);
        updated = result.market;
      } else {
        // Negative delta: repay (pass positive amount)
        const result = updated.repay(-borrowDelta, 0n);
        updated = result.market;
      }
    }

    return {
      supplyApy: updated.getSupplyApy(timestamp),
      borrowApy: updated.getBorrowApy(timestamp),
      utilization: Number(updated.utilization) / 1e18,
      totalSupplyAssets: updated.totalSupplyAssets,
      totalBorrowAssets: updated.totalBorrowAssets,
      liquidityAssets: updated.liquidity,
    };
  } catch (error) {
    console.error('Error previewing market state:', error);
    return null;
  }
}

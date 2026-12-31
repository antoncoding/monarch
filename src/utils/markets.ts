import { isAddress, zeroAddress } from 'viem';
import { UNLISTED_USDC_LOOKALIKES } from '@/constants/markets';
import { blacklistTokens } from '@/utils/tokens';
import type { Market, MarketPosition } from '@/utils/types';

const ZERO_ADDRESS = zeroAddress.toLowerCase();

/**
 * Parse and normalize a numeric threshold value from user input.
 * - Empty string or "0" → 0 (no threshold)
 * - Invalid values → 0
 * - Valid positive numbers → parsed value
 */
export const parseNumericThreshold = (rawValue: string | undefined | null): number => {
  if (rawValue === undefined || rawValue === null || rawValue === '' || rawValue === '0') {
    return 0;
  }

  const parsed = Number(rawValue);
  if (Number.isNaN(parsed)) {
    return 0;
  }

  return Math.max(parsed, 0);
};

export const isMarketVisibleWithWhitelistGuard = (market: Market, availableWhitelistChainIds: ReadonlySet<number>): boolean =>
  !availableWhitelistChainIds.has(market.morphoBlue.chain.id) || market.whitelisted;

const normalizeAddress = (value: string | undefined | null): string => value?.toLowerCase() ?? '';
const isValidRegistryAddress = (value: string): boolean => value.length > 0 && isAddress(value);

export const normalizeMarketUniqueKey = (value: string | undefined | null): string | undefined => {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;
  return normalized.startsWith('0x') ? normalized : `0x${normalized}`;
};

export const isBlockedMarketToken = (address: string | undefined | null): boolean => {
  const normalized = normalizeAddress(address);
  return normalized.length > 0 && blacklistTokens.includes(normalized);
};

export const isMarketRegistryEntryAllowed = ({
  loanAssetAddress,
  collateralAssetAddress,
  irmAddress,
}: {
  loanAssetAddress: string | undefined | null;
  collateralAssetAddress: string | undefined | null;
  irmAddress: string | undefined | null;
}): boolean => {
  const normalizedLoanAsset = normalizeAddress(loanAssetAddress);
  const normalizedCollateralAsset = normalizeAddress(collateralAssetAddress);
  const normalizedIrm = normalizeAddress(irmAddress);

  if (
    !isValidRegistryAddress(normalizedLoanAsset) ||
    !isValidRegistryAddress(normalizedCollateralAsset) ||
    !isValidRegistryAddress(normalizedIrm)
  ) {
    return false;
  }

  if (normalizedCollateralAsset === ZERO_ADDRESS || normalizedIrm === ZERO_ADDRESS) {
    return false;
  }

  if (isBlockedMarketToken(normalizedLoanAsset) || isBlockedMarketToken(normalizedCollateralAsset)) {
    return false;
  }

  return true;
};

const revertingWusdlLoanMarketIds = [
  '0x8d18658cd2688b702222c11467133c1c2237bd058ba2467e47bc360067ebe038', // cbBTC
  '0xa9d6a0caea685bb0099ba2d52a58fb7ed33a6447616c25df93bdb8330337a9c3', // csUSDC
  '0x394494c539655eb489089b33eba5119ff7e322646cac3fa3e817814164bab094', // PAXG
];

const mispricedWusdlLoanMarketIds = [
  '0xfd3e5c20340aeba93f78f7dc4657dc1e11b553c68c545acc836321a14b47e457', // wstETH
  '0x50e26162f35945381884ea34bf5c1d5d9f15c9305febbc1f890c916963ba0f2b', // WBTC
];

const legacyWusdlLoanMarketIds = [...revertingWusdlLoanMarketIds, ...mispricedWusdlLoanMarketIds];

const legacyWusdlCollateralMarketIds = [
  '0x0bdde77fdaeaea9bd6e2a91021bf26c2b97a1c25d2070caaa10504698ab9159e', // PYUSD
  '0x3593fc5578aef832953314d7a54ded669e614ccdf2a586954e7de61d2b29a42d', // USDC
];

// At Ethereum block 24042677 Paxos switched the underlying to USDG. decimals()
// changed from 18 to 6 without rescaling balances. 10^18 shares still redeem
// for ~1.044 USDG. Keep the historical units confined to reports and charts.
function legacyWusdlSide(market: Pick<Market, 'uniqueKey' | 'morphoBlue'>) {
  if (market.morphoBlue.chain.id !== 1) return;
  const id = market.uniqueKey?.toLowerCase();
  if (legacyWusdlLoanMarketIds.includes(id)) return 'loanAsset';
  if (legacyWusdlCollateralMarketIds.includes(id)) return 'collateralAsset';
}

export function getPositionLoanDecimals(market: Pick<Market, 'uniqueKey' | 'morphoBlue' | 'loanAsset'>): number {
  return legacyWusdlSide(market) === 'loanAsset' ? 18 : market.loanAsset.decimals;
}

// Never pass this view to wallet reads, transaction modals or the shared cache.
export function getMarketReportingView(market: Market): Market {
  const side = legacyWusdlSide(market);
  if (!side || market[side].decimals === 18) return market;
  return { ...market, [side]: { ...market[side], decimals: 18 } };
}

// Different generations of a market may use different scales for the same
// asset. Sum in the highest precision present, independent of row order.
export function getGroupReportingDecimals({ markets }: { markets: readonly Pick<MarketPosition, 'market'>[] }): number {
  return markets.reduce((max, { market }) => Math.max(max, getPositionLoanDecimals(market)), 0);
}

export function scaleReportingAmount(amount: bigint, decimals: number, groupDecimals: number): bigint {
  return decimals === groupDecimals ? amount : amount * 10n ** BigInt(groupDecimals - decimals);
}

// Confirmed incidents drive Known Troubled Markets, discovery and the shared
// oracle risk indicator even when the metadata service is unavailable.
const wusdlUnits = 'Paxos changed wUSDL from 18 to 6 decimals. This page reports the original 18-decimal units.';
const confirmedOracleIssues = [
  {
    // https://forum.morpho.org/t/retrospective-paxg-usdc-market-oracle-configuration/891
    chainId: 1,
    marketIds: ['0x8eaf7b29f02ba8d8c1d7aeb587403dcb16e2e943e4e2f5f94b0963c2386406c9'],
    oracleStatus: 'Mispriced',
    description: 'This oracle has priced PAXG one trillion times too high since launch. This allowed loans worth more than the collateral.',
  },
  {
    // https://medium.com/mamori-finance/kinto-is-shutting-down-fca59862f0e7
    chainId: 42161,
    marketIds: ['0xfdb8221edcae73f73485d55c30e706906114bc2ff4634870c5c57e8fb83eae6a'],
    oracleStatus: 'Stale',
    description:
      'The K price feed has been stale since September 2025. Kinto shut down after the K token exploit on Arbitrum. This market has realized bad debt.',
  },
  {
    chainId: 1,
    marketIds: revertingWusdlLoanMarketIds,
    oracleStatus: 'Unavailable',
    description: `The oracle divides by zero when pricing the collateral. ${wusdlUnits}`,
  },
  {
    chainId: 1,
    marketIds: mispricedWusdlLoanMarketIds,
    oracleStatus: 'Mispriced',
    description: `The oracle values the collateral at about one trillion times its worth. ${wusdlUnits}`,
  },
  {
    chainId: 1,
    marketIds: legacyWusdlCollateralMarketIds,
    oracleStatus: 'Mispriced',
    description: `The oracle values wUSDL collateral at about one trillionth of its redemption value. ${wusdlUnits}`,
  },
  {
    chainId: 1,
    marketIds: ['0x0f9563442d64ab3bd3bcb27058db0b0d4046a4c46f0acd811dacae9551d2b129'],
    oracleStatus: 'Unavailable',
    description:
      'Elixir discontinued deUSD. The sdeUSD oracle cannot return a price. Supply and borrow totals include unpaid interest. Only available liquidity can be withdrawn.',
  },
];

export function getConfirmedOracleIssue(chainId: number, marketId: string | undefined) {
  if (!marketId) return;
  const id = marketId.toLowerCase();
  return confirmedOracleIssues.find((issue) => issue.chainId === chainId && issue.marketIds.includes(id));
}

const explicitlyBlacklistedMarkets = [
  ...confirmedOracleIssues.flatMap((issue) => issue.marketIds),
  '0x7e79c25831c97175922df132d09b02f93103a2306b1d71e57a7714ddd4c15d13', // Relend USDC / USDC: Should be considered unrecoverable
  '0x1dca6989b0d2b0a546530b3a739e91402eee2e1536a2d3ded4f5ce589a9cd1c2', //
  '0xb74aae3bada73b0bd1087bd110d35afaa390de0451e5745091fbb5d296684e1c',

  // Base markets reported as scams
  '0x2f8575b969c805ddf210592d3c0feaa59bd97b89facdd8afc72608d9bf5bf373',
  '0x691dc50def3c6c6c02b702f5026f85b0172c742260b10a2400f1e44158f1baba',
  '0xac26ed5ff27f09a4e1ee83a7ea74caffc81a04824926b0154289b5eec624b535',
  '0xc7acdf59c86d1a2499d9bd32cdb0ff364fc550c980b7d09a9744799bb436bca1',

  // Additional markets reported as scams
  '0x4c8e1349aa58fb02b17347d2e2916ae84a2930744b0a062413d7851aa73cec35', // Base USDC / sUSDX
  '0xe34f81ce7689b2586bc181acadea54d491ea8b2683ebc5e5f5ca9bd054510160', // Base USDC / PROOF
  '0x6bf5f3fcd34f77763a6ae3273cac41fad37d12b0d51d09ab68c127230e6b1bc4', // Base USDC / sUSDX
  '0x7dc2510de8db5d9d00fcc524fdee24cef59046f85778073a16527717635f382e', // Base cbBTC / sUSDX
  '0x5d46483aa8dda7876be78f42f1fe2c93856918e26ed027ad4bb551cb74a68366', // Base USDC / eUSD
  '0x9e90aec7d768403dacc9dd0d8320307fda3f980eed4df43e3e52168a1c667709', // Arbitrum USDC / xUSD
  '0x9cc1248e9e14dc880a7787801084eb3dfc6378f59163ccb475cf64cab09d73bc', // Base WETH / sUSDX

  // Ethereum market reported as troubled
  '0xe1b65304edd8ceaea9b629df4c3c926a37d1216e27900505c04f14b2ed279f33',
];

export const blacklistedMarketAssets = [
  ...UNLISTED_USDC_LOOKALIKES,
  // Contracts reused by the reported Base markets above, on either side of a pair.
  { chainId: 8453, address: '0xeb6d2c72422e17517d483097a2df29b753a5856c' }, // sUSDX
  { chainId: 8453, address: '0x78d1ec04bae839bb0d2f7653ecf32b1578558b07' }, // COPS
  { chainId: 8453, address: '0x8976b35b26c14feae130dbc0d601f3adf4e10b07' }, // REMIT
  { chainId: 8453, address: '0x3e6b87b64469a59a93432dda3c44523c472a1b07' }, // GUARD
  { chainId: 8453, address: '0x87b43b8deb11505adc6898899961d6d419cabb07' }, // PROOF
  { chainId: 8453, address: '0xe8aad0dddb2e856183c8417654bfbf9e507caf8a' }, // eUSD
  // GVLT (Trinity Gold Vault Token) on Arbitrum
  { chainId: 42161, address: '0xf24e1f3a17200a7c8ff8f61bd7a65745ad42d8dd' },
];

export function hasBlacklistedMarketAsset(market: Market) {
  const loan = market.loanAsset?.address?.toLowerCase();
  const collateral = market.collateralAsset?.address?.toLowerCase();
  return blacklistedMarketAssets.some(
    ({ chainId, address }) => chainId === market.morphoBlue.chain.id && (address === loan || address === collateral),
  );
}

// Market specially whitelisted by Monarch, lowercase
type WhitelistMarketData = {
  id: string;

  // warning code to offset
  offsetWarnings: string[];
};

export const monarchWhitelistedMarkets: WhitelistMarketData[] = [
  {
    id: '0x74918a8744b4a48d233e66d0f6a318ef847cc4da2910357897f94a33c3481280', // sPinto/USDC by Pinto
    offsetWarnings: ['unrecognized_collateral_asset'],
  },
];

// Market override rules - group multiple markets under the same rule
export type MarketOverrideWarning = {
  code: string;
  level: 'warning' | 'alert';
  description: string;
  category: 'asset' | 'oracle' | 'debt' | 'general';
};

export type MarketOverrideRule = {
  // Markets this rule applies to (uniqueKey, lowercase)
  marketIds: string[];

  // Force these markets to appear as unwhitelisted
  forceUnwhitelisted?: boolean;

  // Exclude from market discovery unless the user opts in
  hideByDefault?: boolean;

  // Custom warnings to attach
  warnings?: MarketOverrideWarning[];
};

export const marketOverrideRules: MarketOverrideRule[] = [
  {
    marketIds: [
      '0xdb2cf3ad3ef91c9bb673bf35744e7141bc2950b27a75c8d11b0ead9f6742d927',
      '0xe0ede98b4425285a9c93d51f8ba27d9a09bc0033874e4a883d3f29d41f9f2e4a',
      '0x2b62c4153d81d5b5a233d1d2b7ef899d3fca4076d458e215ff3a00176b415b0d',
      '0x216bd19960f140177a4a3fb9cf258edcbadb1f5d54740fc944503bff4a00e65e',
      '0xf474c9a0cbd8f2b65d9480d94b56880ca13f10fc3b3c717d47bdf3ac9c4417b7',
    ],
    forceUnwhitelisted: true,
    warnings: [
      {
        code: 'deprecated',
        level: 'alert',
        description: 'The loan asset (rUSDC) of this market is deprecating.',
        category: 'general',
      },
    ],
  },
  {
    marketIds: ['0xd9e34b1eed46d123ac1b69b224de1881dbc88798bc7b70f504920f62f58f28cc'],
    hideByDefault: true,
    warnings: [
      {
        code: 'wstusr_usr_exploit',
        level: 'alert',
        description:
          'wstUSR was affected by the recent USR exploit, and this market relies on a hardcoded oracle. Supplying to this market carries elevated risk and may result in losses.',
        category: 'general',
      },
    ],
  },
  {
    marketIds: [
      '0x23a7d0ff682b323363fb8ba58327ed87001f6306e09b7fd7413bbe4698e749c8',
      '0xb317d11c2bc2c0c8e6ea3c6517731cf667c86f2c716624be50319a6d32a97e8d',
    ],
    hideByDefault: true,
    warnings: [
      {
        code: 'msy_depeg',
        level: 'alert',
        description: 'msY is experiencing a depeg. This market carries elevated risk and may result in losses.',
        category: 'general',
      },
    ],
  },
];

export const blacklistedMarkets = [
  ...explicitlyBlacklistedMarkets,
  ...marketOverrideRules.flatMap((rule) => (rule.forceUnwhitelisted || rule.hideByDefault ? rule.marketIds : [])),
];

// Helper functions to query the override rules
export const isForceUnwhitelisted = (marketId: string): boolean => {
  const normalizedId = marketId.toLowerCase();
  return marketOverrideRules.some((rule) => rule.forceUnwhitelisted && rule.marketIds.includes(normalizedId));
};

export const getMarketOverrideWarnings = (marketId: string): MarketOverrideWarning[] => {
  const normalizedId = marketId.toLowerCase();
  return marketOverrideRules
    .filter((rule) => rule.marketIds.includes(normalizedId) && rule.warnings)
    .flatMap((rule) => rule.warnings ?? []);
};

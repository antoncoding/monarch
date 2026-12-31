import {
  getMetaOracleDataFromMetadata,
  getOracleMetadataKey,
  getStandardOracleDataFromMetadata,
  type OracleMetadataRecord,
} from '@/hooks/useOracleMetadata';
import type { Market } from '@/utils/types';
import { getMarketOverrideWarnings, hasBlacklistedMarketAsset, monarchWhitelistedMarkets, ORACLE_RISK_WARNING_CODE } from './markets';
import {
  getOracleType,
  getOracleVendorInfo,
  OracleType,
  parsePriceFeedVendors,
  parseMetaOracleVendors,
  checkFeedsPath,
  checkEnrichedFeedsPath,
} from './oracle';
import { WarningCategory, type WarningWithDetail } from './types';

export const UNRECOGNIZED_LOAN = {
  type: 'unrecognized_loan_asset',
  level: 'alert',
  __typename: 'MarketWarning_UnrecognizedLoanAsset',
};

export const UNRECOGNIZED_COLLATERAL = {
  type: 'unrecognized_collateral_asset',
  level: 'alert',
  __typename: 'MarketWarning_UnrecognizedCollateralAsset',
};

// Morpho Official Warnings

const morphoOfficialWarnings: WarningWithDetail[] = [
  {
    code: 'oracle_price_derivation',
    level: 'alert',
    description: 'Morpho reports a discrepancy between the oracle price and the market price.',
    category: WarningCategory.oracle,
  },
  {
    code: 'sustained_low_liquidity',
    level: 'alert',
    description: 'Morpho reports prolonged low liquidity. Lenders may be unable to withdraw their funds.',
    category: WarningCategory.general,
  },
  {
    code: 'hardcoded_oracle',
    level: 'warning',
    description: 'This market uses a hardcoded oracle value (or missing one or more feed routes)',
    category: WarningCategory.oracle,
  },
  {
    code: 'hardcoded_oracle_feed',
    level: 'warning',
    description: 'This market is using a hardcoded value in one or more of its feed routes',
    category: WarningCategory.oracle,
  },
  // asset types
  {
    code: 'unrecognized_collateral_asset',
    level: 'alert',
    description: 'The collateral asset is not recognized',
    category: WarningCategory.asset,
  },
  {
    code: 'unrecognized_loan_asset',
    level: 'alert',
    description: 'The loan asset is not recognized',
    category: WarningCategory.asset,
  },
  // debt types: might have losses
  {
    code: 'bad_debt_unrealized',
    level: 'warning',
    description: 'This market has some unrealized bad debt',
    category: WarningCategory.debt,
  },

  {
    code: 'not_whitelisted',
    level: 'alert',
    description: 'This market is not whitelisted by Morpho team',
    category: WarningCategory.general,
  },
  {
    code: 'low_liquidity',
    level: 'warning',
    description: 'This market has low liquidity.',
    category: WarningCategory.general,
  },
  {
    code: 'unsafe_vault_as_collateral_asset',
    level: 'alert',
    description: 'Market is using a MetaMorpho vault as collateral asset which has at least one minor warning',
    category: WarningCategory.asset,
  },
];

const BAD_DEBT: WarningWithDetail = {
  code: 'bad_debt_realized',
  level: 'warning',
  description: 'This market has some realized bad debt (>10 BPS of total supply)',
  category: WarningCategory.debt,
};

const OVER_UTILIZATION_ALERT_THRESHOLD = 1.01;

export { ORACLE_RISK_WARNING_CODE } from './markets';

const oracleRiskFlags: Partial<Record<string, string>> = {
  // Runtime bytecode: https://eth.blockscout.com/address/0x70E0B687b85A79Aa8d936AFFc8BA6F9a1Fb7beFE?tab=contract
  [getOracleMetadataKey(1, '0x70E0B687b85A79Aa8d936AFFc8BA6F9a1Fb7beFE')]: 'Spam oracle, the deployer can set the price directly.',
};

const UNRECOGNIZED_ORACLE: WarningWithDetail = {
  code: 'unrecognized_oracle',
  level: 'alert',
  description: 'This market is using a custom oracle contract that is not recognized.',
  category: WarningCategory.oracle,
};

const INCOMPATIBLE_ORACLE_FEEDS: WarningWithDetail = {
  code: 'incompatible_oracle_feeds',
  level: 'warning',
  description: 'The oracle feeds cannot produce a valid price path for this market.',
  category: WarningCategory.oracle,
};

const UNKNOWN_FEED_FOR_PAIR_MATCHING: WarningWithDetail = {
  code: 'unknown_oracle_feeds',
  level: 'warning',
  description: 'The oracle contains feeds with unknown asset pairs.',
  category: WarningCategory.oracle,
};

// not on any list: Danger (alert level)
const UNRECOGNIZED_FEEDS: WarningWithDetail = {
  code: 'unknown feeds',
  level: 'alert',
  description: 'This market oracle has feed(s) that are not part of any recognized feeds list.',
  category: WarningCategory.oracle,
};

type MarketWarningsOptions = {
  considerWhitelist?: boolean;
  oracleMetadataMap?: OracleMetadataRecord;
};

export const getMarketWarningsWithDetail = (market: Market, optionsOrWhitelist?: boolean | MarketWarningsOptions) => {
  // Handle legacy boolean parameter for backward compatibility
  const options: MarketWarningsOptions =
    typeof optionsOrWhitelist === 'boolean' ? { considerWhitelist: optionsOrWhitelist } : (optionsOrWhitelist ?? {});
  const { considerWhitelist = false, oracleMetadataMap } = options;
  const result: WarningWithDetail[] = [];

  // Inject custom market warnings from override rules
  const overrideWarnings = getMarketOverrideWarnings(market.uniqueKey);
  const blockedAsset = hasBlacklistedMarketAsset(market);
  for (const warning of overrideWarnings) {
    if (blockedAsset && warning.code === 'known_troubled_market') continue;
    result.push({ ...warning, category: warning.category as WarningCategory });
  }

  if (blockedAsset) {
    result.push({
      code: 'blacklisted_market_asset',
      category: WarningCategory.asset,
      level: 'alert',
      description: 'This market uses a token contract on Monarch’s blacklist. Verify both token addresses before interacting.',
    });
  }

  const chainId = market.morphoBlue.chain.id;
  const oracleRiskWarning = oracleRiskFlags[getOracleMetadataKey(chainId, market.oracleAddress)];
  if (oracleRiskWarning) {
    result.push({
      code: ORACLE_RISK_WARNING_CODE,
      level: 'alert',
      description: oracleRiskWarning,
      category: WarningCategory.oracle,
    });
  }

  const allDetails = [...morphoOfficialWarnings];

  const whitelistedMarketData = considerWhitelist
    ? monarchWhitelistedMarkets.find((m) => m.id === market.uniqueKey.toLowerCase())
    : undefined;

  // process official warnings
  for (const warning of market.warnings) {
    if (warning.type === 'oracle_price_derivation' && overrideWarnings.some((w) => w.code === ORACLE_RISK_WARNING_CODE)) continue;
    const foundWarning = allDetails.find((w) => w.code === warning.type);

    // if this market is whitelisted, there might be warnings we want to "offset"
    const isOffset = whitelistedMarketData?.offsetWarnings.includes(warning.type);

    if (foundWarning && !isOffset) {
      result.push(foundWarning);
    }
  }

  const debt = market.accruedBadDebtAssets;
  if (debt != null) {
    // Compare raw loan units at the exact 10 bps boundary.
    if (BigInt(debt) * 1000n > BigInt(market.state.supplyAssets)) result.push(BAD_DEBT);
  } else if (market.warnings.some((warning) => warning.type === BAD_DEBT.code)) {
    result.push({ ...BAD_DEBT, description: 'Morpho reports realized bad debt for this market.' });
  } else if (debt === null) {
    result.push({ ...BAD_DEBT, code: 'bad_debt_unavailable', description: 'Realized bad debt could not be verified.' });
  }

  const utilization = market.state.utilization;
  if (Number.isFinite(utilization) && utilization > OVER_UTILIZATION_ALERT_THRESHOLD) {
    result.push({
      code: 'over_utilized_market',
      level: 'alert',
      description: `Market utilization is ${(utilization * 100).toFixed(2)}%, which means borrowed assets exceed supplied assets.`,
      category: WarningCategory.debt,
    });
  }

  // Append our own oracle warnings
  const oracleType = getOracleType(market.oracleAddress, chainId, oracleMetadataMap);
  if (oracleType === OracleType.Custom) {
    const vendorInfo = getOracleVendorInfo(market.oracleAddress, chainId, oracleMetadataMap);
    if (!vendorInfo.isMonarchVerifiedOracle) result.push(UNRECOGNIZED_ORACLE);
    if (vendorInfo.hasCompletelyUnknown) result.push(UNRECOGNIZED_FEEDS);
  }

  // if any of the feeds are not null but also not recognized, return appropriate feed warning
  const standardOracleData = getStandardOracleDataFromMetadata(oracleMetadataMap, market.oracleAddress, chainId);
  if (oracleType === OracleType.Standard && standardOracleData) {
    const vendorInfo = parsePriceFeedVendors(standardOracleData);

    // Completely unknown feeds get the stronger warning
    if (vendorInfo.hasCompletelyUnknown) {
      result.push(UNRECOGNIZED_FEEDS);
    }

    // Check if oracle feeds can produce a valid price path
    if (market.collateralAsset?.symbol && market.loanAsset?.symbol) {
      const feedsPathResult = checkFeedsPath(standardOracleData, market.collateralAsset.symbol, market.loanAsset.symbol);

      if (feedsPathResult.hasUnknownFeed) {
        // only append this error if it doesn't already have "UNRECOGNIZED_FEEDS"
        if (!result.includes(UNRECOGNIZED_FEEDS)) {
          result.push(UNKNOWN_FEED_FOR_PAIR_MATCHING);
        }
      } else if (!feedsPathResult.isValid) {
        result.push({
          ...INCOMPATIBLE_ORACLE_FEEDS,
          description: feedsPathResult.missingPath ?? INCOMPATIBLE_ORACLE_FEEDS.description,
        });
      }
    }
  }

  // Meta oracles: run vendor + feed path checks on both primary and backup oracle feeds
  if (oracleType === OracleType.Meta && oracleMetadataMap) {
    const metadata = getMetaOracleDataFromMetadata(oracleMetadataMap, market.oracleAddress, chainId);
    if (metadata) {
      const vendorInfo = parseMetaOracleVendors(metadata);
      if (vendorInfo.hasCompletelyUnknown) result.push(UNRECOGNIZED_FEEDS);

      if (market.collateralAsset?.symbol && market.loanAsset?.symbol) {
        const primaryResult = metadata.oracleSources.primary
          ? checkEnrichedFeedsPath(metadata.oracleSources.primary, market.collateralAsset.symbol, market.loanAsset.symbol)
          : { isValid: true };
        const backupResult = metadata.oracleSources.backup
          ? checkEnrichedFeedsPath(metadata.oracleSources.backup, market.collateralAsset.symbol, market.loanAsset.symbol)
          : { isValid: true };

        const hasUnknown = primaryResult.hasUnknownFeed || backupResult.hasUnknownFeed;

        if (hasUnknown) {
          if (!result.includes(UNRECOGNIZED_FEEDS)) {
            result.push(UNKNOWN_FEED_FOR_PAIR_MATCHING);
          }
        } else if (!backupResult.isValid) {
          const backupPath = backupResult.missingPath ?? 'Backup oracle does not produce a valid price path for this pair.';
          result.push({
            ...INCOMPATIBLE_ORACLE_FEEDS,
            description: `Backup oracle: ${backupPath}`,
          });
        }
      }
    }
  }

  return result;
};

// Risk level type for UI components
export type RiskLevel = 'green' | 'yellow' | 'red';

/**
 * Determine risk level for a set of warnings
 * - green: no warnings
 * - yellow: has warnings but no alerts
 * - red: has at least one alert-level warning
 */
export const getRiskLevel = (warnings: WarningWithDetail[]): RiskLevel => {
  if (warnings.length === 0) return 'green';
  if (warnings.some((w) => w.level === 'alert')) return 'red';
  return 'yellow';
};

/**
 * Count warnings by level
 */
export const countWarningsByLevel = (warnings: WarningWithDetail[]) => {
  const alertCount = warnings.filter((w) => w.level === 'alert').length;
  const warningCount = warnings.filter((w) => w.level === 'warning').length;
  return { alertCount, warningCount };
};

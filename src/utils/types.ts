import type { Address } from 'viem';
import type { SupportedNetworks } from './networks';

export type MarketParams = {
  loanToken: Address;
  collateralToken: Address;
  oracle: Address;
  irm: Address;
  lltv: bigint;
};

export type SupplyPositionHistory = {
  indexedSupplyShares?: string;
  firstSupplyTimestamp: number;
  lastSupplyActivityTimestamp: number;
  lastSupplyActivityBlockNumber?: number;
  lastSupplyActivityLogIndex?: number;
  supplyAssetsPrincipal: string;
  totalSuppliedAssets: string;
  totalWithdrawnAssets: string;
  supplyWeightedAssetsSeconds: string;
  supplyActiveSeconds: number;
};

export type MarketPosition = {
  /** An indexed estimate for display only. Never use as an action balance. */
  isIndexed?: boolean;
  state: {
    supplyShares: string;
    supplyAssets: string;
    borrowShares: string;
    borrowAssets: string;
    collateral: string;
  };
  oraclePrice?: string | null;
  hasSupplyHistory?: boolean;
  supplyHistory?: SupplyPositionHistory;
  market: Market; // Now using the full Market type
};

export type MarketPositionWithEarnings = MarketPosition & {
  awaitingFirstDay?: boolean;
  earned: string;
  actualApy: number; // Historical APY for the period
  avgCapital: string; // Time-weighted average capital
  effectiveTime: number; // Seconds held in period
  totalDeposits: string;
  totalWithdraws: string;
  hasSupplyHistory: boolean;
};

export enum UserTxTypes {
  MarketBorrow = 'MarketBorrow',
  MarketLiquidation = 'MarketLiquidation',
  MarketRepay = 'MarketRepay',
  MarketSupply = 'MarketSupply',
  MarketSupplyCollateral = 'MarketSupplyCollateral',
  MarketWithdraw = 'MarketWithdraw',
  MarketWithdrawCollateral = 'MarketWithdrawCollateral',
}

export type UserTransaction = {
  id?: string;
  chainId?: number;
  blockNumber?: number;
  logIndex?: number;
  hash: string;
  timestamp: number;
  type: UserTxTypes;
  data: {
    __typename: UserTxTypes;
    shares: string;
    assets: string;
    market: {
      uniqueKey: string;
    };
  };
};

export type WhitelistMarketResponse = {
  mainnet: {
    markets: {
      label: string;
      id: string;
      loanToken: string;
      collateralToken: string;
      oracle: string;
      irm: string;
      lltv: string;
    }[];
  };
};

export type MarketWarning = {
  type: string;
  level: string;
  __typename: string;
};

export type WarningWithDetail = {
  code: string;
  description: string;
  category: WarningCategory;
  level: string;
};

export enum WarningCategory {
  asset = 'asset',
  oracle = 'oracle',
  debt = 'debt',
  general = 'general',
}

export type TokenInfo = {
  id: string;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
};

type AssetType = {
  id: string;
  address: string;
  chain_id: number;
};

export type RewardAmount = {
  total: string;
  claimable_now: string;
  claimable_next: string;
  claimed: string;
};

export type UniformRewardType = {
  // shared
  type: 'uniform-reward';
  asset: AssetType;
  user: string;
  // specific
  amount: RewardAmount;
  program_id: string;
};

export type RewardResponseType = UniformRewardType;

export type RewardSource = 'merkl';

export type AggregatedRewardType = {
  asset: AssetType;
  total: {
    claimable: bigint;
    pendingAmount: bigint;
    claimed: bigint;
  };
  source: RewardSource;
};

export type RebalanceAction = {
  fromMarket: {
    loanToken: string;
    collateralToken: string;
    oracle: string;
    irm: string;
    lltv: string;
    uniqueKey: string;
  };
  toMarket: {
    loanToken: string;
    collateralToken: string;
    oracle: string;
    irm: string;
    lltv: string;
    uniqueKey: string;
  };
  amount: bigint;
  isMax: boolean;
  shares?: bigint;
};

export type PositionEarnings = {
  lifetimeEarned: string;
  last24hEarned: string | null;
  last7dEarned: string | null;
  last30dEarned: string | null;
};

export type GroupedPosition = {
  loanAsset: string;
  loanAssetAddress: string;
  loanAssetDecimals: number;
  chainId: number;
  loanAssetSymbol: string;
  totalSupply: number;
  totalWeightedApy: number;
  actualApy: number; // Grouped historical APY across all markets

  earned?: PositionEarnings;

  collaterals: {
    address: string;
    symbol: string;
    amount: number;
  }[];
  markets: MarketPositionWithEarnings[];
  processedCollaterals: {
    address: string;
    symbol: string;
    amount: number;
    percentage: number;
  }[];
  allWarnings: WarningWithDetail[];
};

export type Market = {
  id: string;
  lltv: string;
  uniqueKey: string;
  irmAddress: string;
  oracleAddress: Address;
  whitelisted: boolean;
  morphoBlue: {
    address: string;
    chain: {
      id: SupportedNetworks;
    };
  };
  loanAsset: TokenInfo;
  collateralAsset: TokenInfo;
  state: {
    borrowAssets: string;
    supplyAssets: string;
    borrowAssetsUsd: number;
    supplyAssetsUsd: number;
    borrowShares: string;
    supplyShares: string;
    liquidityAssets: string;
    liquidityAssetsUsd: number;
    collateralAssets?: string;
    collateralAssetsUsd: number | null;
    utilization: number;
    supplyApy: number;
    borrowApy: number;
    fee: number;
    timestamp: number;

    apyAtTarget: number;
    rateAtTarget: string;
    // Current IRM target used for display. Simulations pair the stored target with timestamp.
    projectedRateAtTarget?: string;
    ratesAsOf?: number;

    // Daily, weekly and monthly APY averages (may be null for new markets)
    dailySupplyApy: number | null;
    dailyBorrowApy: number | null;
    weeklySupplyApy: number | null;
    weeklyBorrowApy: number | null;
    monthlySupplyApy: number | null;
    monthlyBorrowApy: number | null;
  };
  // Raw loan units. Morpho-only markets omit the amount. Null means an invalid indexer value.
  accruedBadDebtAssets?: string | null;
  supplyingVaults?: {
    address: string;
  }[];
  hasUSDPrice: boolean;
  warnings: MarketWarning[];
};

export type TimeseriesDataPoint<T = number | null> = {
  x: number;
  y: T;
};

export type NumericTimeseriesDataPoint = TimeseriesDataPoint<number | null>;
export type AssetTimeseriesDataPoint = TimeseriesDataPoint<bigint | null>;

export type TimeseriesOptions = {
  startTimestamp: number;
  endTimestamp: number;
  interval: 'HOUR' | 'DAY' | 'WEEK' | 'MONTH';
};

export type MarketRates = {
  supplyApy: NumericTimeseriesDataPoint[];
  borrowApy: NumericTimeseriesDataPoint[];
  apyAtTarget: NumericTimeseriesDataPoint[];
  utilization: NumericTimeseriesDataPoint[];
};

export type MarketVolumes = {
  supplyAssetsUsd: NumericTimeseriesDataPoint[];
  borrowAssetsUsd: NumericTimeseriesDataPoint[];
  liquidityAssetsUsd: NumericTimeseriesDataPoint[];
  supplyAssets: AssetTimeseriesDataPoint[];
  borrowAssets: AssetTimeseriesDataPoint[];
  liquidityAssets: AssetTimeseriesDataPoint[];
};

export type HistoricalData = {
  historicalState: MarketRates & MarketVolumes;
};

export type MarketHistoricalData = {
  rates: MarketRates;
  volumes: MarketVolumes;
};

export type MarketCap = {
  marketId: string;
  cap: string;
};

export type UserRebalancerInfo = {
  rebalancer: Address;
  marketCaps: MarketCap[];
  transactions: {
    transactionHash: string;
  }[];
  network: SupportedNetworks;
};

export type AgentMetadata = {
  address: Address;
  name: string;
  strategyDescription: string;
  image: string;
  /** Performance fee in WAD (1e18 = 100%). e.g., 0.1e18 = 10% */
  performanceFee?: bigint;
  /** Address that receives the performance fee */
  performanceFeeRecipient?: Address;
};

export type MarketActivityTransaction = {
  type: 'MarketSupply' | 'MarketWithdraw' | 'MarketBorrow' | 'MarketRepay';
  hash: string;
  timestamp: number;
  amount: string; // Unified field for assets/amount
  userAddress: string; // Unified field for user address
};

export type PaginatedMarketActivityTransactions = {
  items: MarketActivityTransaction[];
  totalCount: number;
  hasNextPage?: boolean;
};

export type MarketLiquidationTransaction = {
  type: 'MarketLiquidation';
  hash: string;
  timestamp: number;
  liquidator: string;
  borrower: string;
  repaidAssets: string;
  seizedAssets: string;
  badDebtAssets: string;
};

export type PaginatedMarketLiquidations = {
  items: MarketLiquidationTransaction[];
  totalCount: number;
  hasNextPage?: boolean;
};

export type MarketSupplier = {
  userAddress: string;
  supplyShares: string;
};

export type PaginatedMarketSuppliers = {
  items: MarketSupplier[];
  totalCount: number;
};

export type MarketBorrower = {
  userAddress: string;
  borrowAssets: string;
  collateral: string;
};

export type PaginatedMarketBorrowers = {
  items: MarketBorrower[];
  totalCount: number;
};

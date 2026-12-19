export const envioSuppliersPageQuery = `
  query EnvioSuppliersPage($chainId: Int!, $marketId: String!, $minShares: numeric!, $limit: Int!, $offset: Int!) {
    Position(
      where: {
        chainId: { _eq: $chainId }
        marketId: { _eq: $marketId }
        supplyShares: { _gt: $minShares }
      }
      limit: $limit
      offset: $offset
      order_by: [{ supplyShares: desc }, { user: asc }]
    ) {
      user
      supplyShares
    }
  }
`;

export const envioBorrowersPageQuery = `
  query EnvioBorrowersPage($chainId: Int!, $marketId: String!, $minShares: numeric!, $limit: Int!, $offset: Int!) {
    Position(
      where: {
        chainId: { _eq: $chainId }
        marketId: { _eq: $marketId }
        borrowShares: { _gt: $minShares }
      }
      limit: $limit
      offset: $offset
      order_by: [{ borrowShares: desc }, { user: asc }]
    ) {
      user
      borrowShares
      collateral
    }
  }
`;

const envioUserPositionSelection = `
  marketId
  chainId
  supplyShares
  borrowShares
  collateral
  firstSupplyTimestamp
  lastSupplyActivityTimestamp
  lastSupplyActivityBlockNumber
  lastSupplyActivityLogIndex
  supplyAssetsPrincipal
  totalSuppliedAssets
  totalWithdrawnAssets
  supplyWeightedAssetsSeconds
  supplyActiveSeconds
`;

export const envioUserPositionsPageQuery = `
  query EnvioUserPositionsPage($user: String!, $chainIds: [Int!], $limit: Int!, $offset: Int!) {
    Position(
      where: {
        user: { _eq: $user }
        chainId: { _in: $chainIds }
      }
      limit: $limit
      offset: $offset
      order_by: [{ chainId: asc }, { marketId: asc }]
    ) {
      ${envioUserPositionSelection}
    }
  }
`;

export const envioPortfolioPositionsPageQuery = `
  query EnvioPortfolioPositionsPage($users: [String!]!, $chainIds: [Int!], $limit: Int!, $offset: Int!) {
    Position(
      where: {
        user: { _in: $users }
        chainId: { _in: $chainIds }
      }
      limit: $limit
      offset: $offset
      order_by: [{ user: asc }, { chainId: asc }, { marketId: asc }]
    ) {
      user
      ${envioUserPositionSelection}
    }
  }
`;

export const envioUserPositionForMarketQuery = `
  query EnvioUserPositionForMarket($user: String!, $chainId: Int!, $marketId: String!) {
    Position(
      where: {
        user: { _eq: $user }
        chainId: { _eq: $chainId }
        marketId: { _eq: $marketId }
      }
      limit: 1
    ) {
      ${envioUserPositionSelection}
    }
  }
`;

const dailySupplyFields = 'market_id bucketStart lastUpdate totalSupplyAssets totalSupplyShares totalBorrowAssets fee rateAtTarget';

const dailySupplyStates = `
    opening: MarketDailySnapshot(
      where: {market_id: {_in: $ids}, bucketStart: {_lt: $startBucket}}
      distinct_on: [market_id]
      order_by: [{market_id: asc}, {bucketStart: desc}]
      limit: $limit
    ) { ${dailySupplyFields} }
    closing: MarketDailySnapshot(
      where: {market_id: {_in: $ids}, bucketStart: {_eq: $startBucket}}
      limit: $limit
    ) { ${dailySupplyFields} }
`;

export const buildEnvioPositionDailyFlowsPageQuery = (afterCursor: boolean, includeRates = false): string => `
  query EnvioPositionDailyFlowsPage(
    ${includeRates ? '$ids: [String!]!' : ''}
    $user: String!
    $chainIds: [Int!]!
    $marketIds: [String!]!
    $startBucket: numeric!
    $endBucket: numeric!
    $limit: Int!
    ${afterCursor ? '$cursorBucket: numeric! $cursorId: String!' : ''}
  ) {
    ${includeRates ? dailySupplyStates : ''}
    PositionDailyFlow(
      where: {
        user: { _eq: $user }
        chainId: { _in: $chainIds }
        marketId: { _in: $marketIds }
        bucketStart: { _gte: $startBucket, _lt: $endBucket }
        ${
          afterCursor
            ? `_or: [
          { bucketStart: { _gt: $cursorBucket } }
          { _and: [{ bucketStart: { _eq: $cursorBucket } }, { id: { _gt: $cursorId } }] }
        ]`
            : ''
        }
      }
      limit: $limit
      order_by: [{ bucketStart: asc }, { id: asc }]
    ) {
      id
      marketId
      chainId
      bucketStart
      firstActivityTimestamp
      lastActivityTimestamp
      openingSupplyShares
      closingSupplyShares
      suppliedAssets
      withdrawnAssets
      netSupplyAssets
    }
  }
`;

const envioMarketSelection = `
  chainId
  marketId
  loanToken
  collateralToken
  oracle
  irm
  lltv
  totalSupplyAssets
  totalBorrowAssets
  totalSupplyShares
  totalBorrowShares
  accruedBadDebtAssets
  collateralAssets
  lastUpdate
  fee
  rateAtTarget
`;

const buildEnvioMarketSnapshotsQuery = ({
  operationName,
  rootField,
}: {
  operationName: 'EnvioMarketHourlySnapshots' | 'EnvioMarketDailySnapshots';
  rootField: 'MarketHourlySnapshot' | 'MarketDailySnapshot';
}) => `
  query ${operationName}($chainId: Int!, $marketId: String!, $startTimestamp: numeric!, $endTimestamp: numeric!, $limit: Int!) {
    ${rootField}(
      where: {
        chainId: { _eq: $chainId }
        marketId: { _eq: $marketId }
        timestamp: { _gte: $startTimestamp, _lte: $endTimestamp }
      }
      order_by: [{ timestamp: asc }]
      limit: $limit
    ) {
      timestamp
      totalSupplyAssets
      totalBorrowAssets
      supplyRateApr
      borrowRateApr
      rateAtTargetApr
      utilization
    }
  }
`;

export const envioMarketHourlySnapshotsQuery = buildEnvioMarketSnapshotsQuery({
  operationName: 'EnvioMarketHourlySnapshots',
  rootField: 'MarketHourlySnapshot',
});

export const envioMarketDailySnapshotsQuery = buildEnvioMarketSnapshotsQuery({
  operationName: 'EnvioMarketDailySnapshots',
  rootField: 'MarketDailySnapshot',
});

const envioMarketBoundarySnapshotSelection = `
  timestamp
  blockNumber
  totalSupplyAssets
  totalSupplyShares
  totalBorrowAssets
  totalBorrowShares
`;

export const envioMarketBoundarySnapshotQuery = `
  query EnvioMarketBoundarySnapshot($chainId: Int!, $marketId: String!, $timestamp: numeric!) {
    hourly: MarketHourlySnapshot(
      where: {
        chainId: { _eq: $chainId }
        marketId: { _eq: $marketId }
        timestamp: { _lte: $timestamp }
      }
      order_by: [{ timestamp: desc }]
      limit: 1
    ) {
      ${envioMarketBoundarySnapshotSelection}
    }
    daily: MarketDailySnapshot(
      where: {
        chainId: { _eq: $chainId }
        marketId: { _eq: $marketId }
        timestamp: { _lte: $timestamp }
      }
      order_by: [{ timestamp: desc }]
      limit: 1
    ) {
      ${envioMarketBoundarySnapshotSelection}
    }
  }
`;

export const buildEnvioMarketsPageQuery = ({ useChainIdFilter }: { useChainIdFilter: boolean }): string => {
  const variableDeclarations = ['$limit: Int!', '$offset: Int!', '$zeroAddress: String!'];
  const whereClauses = ['collateralToken: { _neq: $zeroAddress }', 'irm: { _neq: $zeroAddress }'];

  if (useChainIdFilter) {
    variableDeclarations.push('$chainId: Int!');
    whereClauses.push('chainId: { _eq: $chainId }');
  }

  return `
    query EnvioMarketsPage(${variableDeclarations.join(', ')}) {
      Market(
        where: { ${whereClauses.join(' ')} }
        limit: $limit
        offset: $offset
        order_by: [{ chainId: asc }, { marketId: asc }]
      ) {
        ${envioMarketSelection}
      }
    }
  `;
};

export const envioMarketsByIdsQuery = `
  query EnvioMarketsByIds($ids: [String!]!, $limit: Int!, $zeroAddress: String!) {
    Market(
      where: {
        id: { _in: $ids }
        collateralToken: { _neq: $zeroAddress }
        irm: { _neq: $zeroAddress }
      }
      limit: $limit
    ) {
      ${envioMarketSelection}
    }
  }
`;

export const envioMarketByIdQuery = `
  query EnvioMarketById($chainId: Int!, $marketId: String!, $zeroAddress: String!) {
    Market(
      where: {
        chainId: { _eq: $chainId }
        marketId: { _eq: $marketId }
        collateralToken: { _neq: $zeroAddress }
        irm: { _neq: $zeroAddress }
      }
      limit: 1
    ) {
      ${envioMarketSelection}
    }
  }
`;

export const buildEnvioUserTransactionsPageQuery = ({
  useHashFilter,
  useMarketFilter,
  useTimestampGte,
  useTimestampLte,
  supplyOnly = false,
}: {
  useHashFilter: boolean;
  useMarketFilter: boolean;
  useTimestampGte: boolean;
  useTimestampLte: boolean;
  supplyOnly?: boolean;
}): string => {
  const variableDeclarations = ['$chainIds: [Int!]!', '$userAddresses: [String!]!', '$limit: Int!', '$offset: Int!'];

  if (useMarketFilter) {
    variableDeclarations.push('$marketIds: [String!]!');
  }

  if (useTimestampGte) {
    variableDeclarations.push('$timestampGte: numeric!');
  }

  if (useTimestampLte) {
    variableDeclarations.push('$timestampLte: numeric!');
  }

  if (useHashFilter) {
    variableDeclarations.push('$hash: String!');
  }

  const buildWhere = (userField: 'onBehalf' | 'borrower'): string => {
    const whereClauses = ['chainId: { _in: $chainIds }', `${userField}: { _in: $userAddresses }`];

    if (useMarketFilter) {
      whereClauses.push('market_id: { _in: $marketIds }');
    }

    if (useTimestampGte || useTimestampLte) {
      const timestampFilters: string[] = [];

      if (useTimestampGte) {
        timestampFilters.push('_gte: $timestampGte');
      }

      if (useTimestampLte) {
        timestampFilters.push('_lte: $timestampLte');
      }

      whereClauses.push(`timestamp: { ${timestampFilters.join(' ')} }`);
    }

    if (useHashFilter) {
      whereClauses.push('txHash: { _eq: $hash }');
    }

    return whereClauses.join(' ');
  };

  return `
    query EnvioUserTransactionsPage(${variableDeclarations.join(', ')}) {
      supplies: Morpho_Supply(
        where: { ${buildWhere('onBehalf')} }
        limit: $limit
        offset: $offset
        order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
      ) {
        id
        chainId
        txHash
        timestamp
        market_id
        assets
        shares
      }
      withdraws: Morpho_Withdraw(
        where: { ${buildWhere('onBehalf')} }
        limit: $limit
        offset: $offset
        order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
      ) {
        id
        chainId
        txHash
        timestamp
        market_id
        assets
        shares
      }
      ${
        supplyOnly
          ? ''
          : `borrows: Morpho_Borrow(
        where: { ${buildWhere('onBehalf')} }
        limit: $limit
        offset: $offset
        order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
      ) {
        id
        chainId
        txHash
        timestamp
        market_id
        assets
        shares
      }
      repays: Morpho_Repay(
        where: { ${buildWhere('onBehalf')} }
        limit: $limit
        offset: $offset
        order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
      ) {
        id
        chainId
        txHash
        timestamp
        market_id
        assets
        shares
      }
      supplyCollateral: Morpho_SupplyCollateral(
        where: { ${buildWhere('onBehalf')} }
        limit: $limit
        offset: $offset
        order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
      ) {
        id
        chainId
        txHash
        timestamp
        market_id
        assets
      }
      withdrawCollateral: Morpho_WithdrawCollateral(
        where: { ${buildWhere('onBehalf')} }
        limit: $limit
        offset: $offset
        order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
      ) {
        id
        chainId
        txHash
        timestamp
        market_id
        assets
      }
      liquidations: Morpho_Liquidate(
        where: { ${buildWhere('borrower')} }
        limit: $limit
        offset: $offset
        order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
      ) {
        id
        chainId
        txHash
        timestamp
        market_id
        repaidAssets
      }`
      }
    }
  `;
};

export const envioSupplyWithdrawPageQuery = `
  query EnvioSupplyWithdrawPage($chainId: Int!, $marketId: String!, $minAssets: numeric!, $limit: Int!, $offset: Int!) {
    supplies: Morpho_Supply(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        assets: { _gt: $minAssets }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }]
    ) {
      txHash
      timestamp
      assets
      onBehalf
    }
    withdraws: Morpho_Withdraw(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        assets: { _gt: $minAssets }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }]
    ) {
      txHash
      timestamp
      assets
      onBehalf
    }
  }
`;

export const envioBorrowRepayPageQuery = `
  query EnvioBorrowRepayPage($chainId: Int!, $marketId: String!, $minAssets: numeric!, $limit: Int!, $offset: Int!) {
    borrows: Morpho_Borrow(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        assets: { _gt: $minAssets }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }]
    ) {
      txHash
      timestamp
      assets
      onBehalf
    }
    repays: Morpho_Repay(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        assets: { _gt: $minAssets }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }]
    ) {
      txHash
      timestamp
      assets
      onBehalf
    }
  }
`;

export const envioMarketSupplyFlowEventsWindowQuery = `
  query EnvioMarketSupplyFlowEventsWindow(
    $chainId: Int!
    $marketId: String!
    $startTimestamp: numeric!
    $endTimestamp: numeric!
    $limit: Int!
    $offset: Int!
  ) {
    supplies: Morpho_Supply(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        timestamp: { _gte: $startTimestamp, _lt: $endTimestamp }
        assets: { _gt: "0" }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
    ) {
      id
      txHash
      timestamp
      assets
      onBehalf
    }
    withdraws: Morpho_Withdraw(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        timestamp: { _gte: $startTimestamp, _lt: $endTimestamp }
        assets: { _gt: "0" }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
    ) {
      id
      txHash
      timestamp
      assets
      onBehalf
    }
  }
`;

export const envioMarketBorrowFlowEventsWindowQuery = `
  query EnvioMarketBorrowFlowEventsWindow(
    $chainId: Int!
    $marketId: String!
    $startTimestamp: numeric!
    $endTimestamp: numeric!
    $limit: Int!
    $offset: Int!
  ) {
    borrows: Morpho_Borrow(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        timestamp: { _gte: $startTimestamp, _lt: $endTimestamp }
        assets: { _gt: "0" }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
    ) {
      id
      txHash
      timestamp
      assets
      onBehalf
    }
    repays: Morpho_Repay(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        timestamp: { _gte: $startTimestamp, _lt: $endTimestamp }
        assets: { _gt: "0" }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
    ) {
      id
      txHash
      timestamp
      assets
      onBehalf
    }
    liquidations: Morpho_Liquidate(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        timestamp: { _gte: $startTimestamp, _lt: $endTimestamp }
        repaidAssets: { _gt: "0" }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }, { id: desc }]
    ) {
      id
      txHash
      timestamp
      assets: repaidAssets
      onBehalf: borrower
    }
  }
`;

export const envioLiquidationsPageQuery = `
  query EnvioLiquidationsPage($chainId: Int!, $marketId: String!, $limit: Int!, $offset: Int!) {
    Morpho_Liquidate(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
      }
      limit: $limit
      offset: $offset
      order_by: [{ timestamp: desc }, { txHash: desc }]
    ) {
      txHash
      timestamp
      caller
      borrower
      repaidAssets
      seizedAssets
      badDebtAssets
    }
  }
`;

const marketTxContextFields = `
      id
      chainId
      timestamp
      txHash
      vaultTxType
      hasVaultUserDeposit
      hasVaultUserWithdraw
      hasVaultRebalance
      morphoSupplies {
        market_id
        assets
        onBehalf
        caller
        isMonarch
      }
      morphoWithdraws {
        market_id
        assets
        onBehalf
        caller
        receiver
        isMonarch
      }
      morphoBorrows {
        market_id
        assets
        onBehalf
        caller
        receiver
        isMonarch
      }
      morphoRepays {
        market_id
        assets
        onBehalf
        caller
        isMonarch
      }
      morphoSupplyCollaterals {
        market_id
        assets
        onBehalf
        caller
        isMonarch
      }
      morphoWithdrawCollaterals {
        market_id
        assets
        onBehalf
        caller
        receiver
        isMonarch
      }
      vaultDeposits {
        id
        vault_id
        onBehalf
        sender
        assets
        shares
        isMonarch
      }
      vaultWithdrawals {
        id
        vault_id
        onBehalf
        sender
        receiver
        assets
        shares
        isMonarch
      }
      vaultAllocations {
        id
        vault_id
        sender
        assets
        change
        isMonarch
      }
      vaultDeallocations {
        id
        vault_id
        sender
        assets
        change
        isMonarch
      }
      vaultForceDeallocations {
        id
        vault_id
        onBehalf
        sender
        assets
        penaltyAssets
        isMonarch
      }
      legacyVaultDeposits {
        id
        vaultAddress
        owner
        sender
        assets
        shares
        isMonarch
      }
      legacyVaultWithdrawals {
        id
        vaultAddress
        owner
        sender
        receiver
        assets
        shares
        isMonarch
      }
      legacyVaultReallocateSupplies {
        id
        vaultAddress
        market_id
        suppliedAssets
        suppliedShares
        caller
        isMonarch
      }
      legacyVaultReallocateWithdrawals {
        id
        vaultAddress
        market_id
        withdrawnAssets
        withdrawnShares
        caller
        isMonarch
      }
`;

export const envioMarketTxContextsPageQuery = `
  query EnvioMarketTxContextsPage($chainId: Int!, $marketId: String!, $limit: Int!, $offset: Int!) {
    MarketTxContext(
      where: { chainId: { _eq: $chainId }, market_id: { _eq: $marketId } }
      order_by: [{ timestamp: desc }, { txHash: desc }, { txContext_id: desc }]
      limit: $limit
      offset: $offset
    ) {
      id
      chainId
      market_id
      timestamp
      txHash
      txContext_id
      txContext {
${marketTxContextFields}
      }
    }
  }
`;

export const envioMarketTxContextsPageWithinSnapshotQuery = `
  query EnvioMarketTxContextsPageWithinSnapshot(
    $chainId: Int!
    $marketId: String!
    $limit: Int!
    $offset: Int!
    $ceilingTimestamp: numeric!
    $ceilingTxHash: String!
    $ceilingContextId: String!
  ) {
    MarketTxContext(
      where: {
        chainId: { _eq: $chainId }
        market_id: { _eq: $marketId }
        _or: [
          { timestamp: { _lt: $ceilingTimestamp } }
          {
            _and: [
              { timestamp: { _eq: $ceilingTimestamp } }
              { txHash: { _lt: $ceilingTxHash } }
            ]
          }
          {
            _and: [
              { timestamp: { _eq: $ceilingTimestamp } }
              { txHash: { _eq: $ceilingTxHash } }
              { txContext_id: { _lte: $ceilingContextId } }
            ]
          }
        ]
      }
      order_by: [{ timestamp: desc }, { txHash: desc }, { txContext_id: desc }]
      limit: $limit
      offset: $offset
    ) {
      id
      chainId
      market_id
      timestamp
      txHash
      txContext_id
      txContext {
${marketTxContextFields}
      }
    }
  }
`;

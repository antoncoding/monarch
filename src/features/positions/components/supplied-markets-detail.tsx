'use client';

import { getPositionLoanDecimals } from '@/utils/markets';
import { motion } from 'framer-motion';
import { PulseLoader } from 'react-spinners';
import { TableContainerWithHeader } from '@/components/common/table-container-with-header';
import { Button } from '@/components/ui/button';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { MarketIdentity, MarketIdentityFocus, MarketIdentityMode } from '@/features/markets/components/market-identity';
import { MarketRiskIndicators } from '@/features/markets/components/market-risk-indicators';
import { APYCell } from '@/features/markets/components/apy-breakdown-tooltip';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useModal } from '@/hooks/useModal';
import { usePositionChartTransactions } from '@/hooks/usePositionChartTransactions';
import { formatBalance } from '@/utils/balance';
import { formatTokenAmountPreview } from '@/utils/token-amount-format';
import type { GroupedPosition, MarketPositionWithEarnings } from '@/utils/types';
import { PositionActionsDropdown } from './position-actions-dropdown';
import { AllocationCell } from './allocation-cell';
import { UserPositionsChart } from './user-positions-chart';
import { hasActiveSupplyPosition, type PositionSnapshot } from '@/utils/positions';

type SuppliedMarketsDetailProps = {
  account: string;
  groupedPosition: GroupedPosition;
  snapshotsByChain: Record<number, Map<string, PositionSnapshot>>;
  endSnapshotsByChain?: Record<number, Map<string, PositionSnapshot>>;
  endTimestamp?: number;
  chainBlockData: Record<number, { block: number; timestamp: number }>;
  isEarningsLoading: boolean;
  isOwner: boolean;
  useDailyBuckets?: boolean;
};

function MarketRow({
  position,
  totalSupply,
  rateLabel,
  isEarningsLoading,
  isOwner,
}: {
  position: MarketPositionWithEarnings;
  totalSupply: number;
  rateLabel: string;
  isEarningsLoading: boolean;
  isOwner: boolean;
}) {
  const { open } = useModal();
  const suppliedAmount = Number(formatBalance(position.state.supplyAssets, getPositionLoanDecimals(position.market)));
  const percentageOfPortfolio = totalSupply > 0 ? (suppliedAmount / totalSupply) * 100 : 0;
  const earned = BigInt(position.earned ?? '0');
  const earnedPreview = earned === 0n ? null : formatTokenAmountPreview(earned, getPositionLoanDecimals(position.market));
  const hasActiveSupply = hasActiveSupplyPosition(position);

  return (
    <TableRow
      key={position.market.uniqueKey}
      className="gap-1"
    >
      <TableCell
        data-label="Market"
        className="align-middle p-4"
      >
        <MarketIdentity
          market={position.market}
          mode={MarketIdentityMode.Focused}
          focus={MarketIdentityFocus.Collateral}
          chainId={position.market.morphoBlue.chain.id}
          showId
          showOracle
          showLltv
        />
      </TableCell>
      <TableCell
        data-label={rateLabel}
        className="text-center"
      >
        <APYCell market={position.market} />
      </TableCell>
      <TableCell
        data-label="Allocation"
        className="text-center align-middle"
      >
        {hasActiveSupply ? (
          <AllocationCell
            amount={suppliedAmount}
            symbol={position.market.loanAsset.symbol}
            percentage={percentageOfPortfolio}
          />
        ) : (
          <span className="font-medium text-secondary">-</span>
        )}
      </TableCell>
      <TableCell
        data-label="Interest"
        className="text-center align-middle"
      >
        {isEarningsLoading ? (
          <PulseLoader
            size={4}
            color="#f45f2d"
            margin={3}
          />
        ) : earnedPreview ? (
          <span className="font-medium">
            {earnedPreview.compact} {position.market.loanAsset.symbol}
          </span>
        ) : (
          <span className="font-medium text-secondary">-</span>
        )}
      </TableCell>
      <TableCell
        data-label="Risk Tiers"
        className="text-center align-middle"
        style={{ maxWidth: '120px' }}
      >
        <MarketRiskIndicators
          market={position.market}
          mode="complex"
        />
      </TableCell>
      <TableCell
        data-label="Actions"
        className="justify-end px-4 py-3"
        style={{ minWidth: '180px' }}
      >
        <div className="flex items-center justify-end gap-2">
          {isOwner && (
            <>
              {hasActiveSupply && (
                <Button
                  size="sm"
                  variant="surface"
                  onClick={() => {
                    open('supply', {
                      market: position.market,
                      position,
                      defaultMode: 'withdraw',
                    });
                  }}
                >
                  Withdraw
                </Button>
              )}
              <Button
                size="sm"
                variant="surface"
                onClick={() => {
                  open('supply', {
                    market: position.market,
                    position,
                  });
                }}
              >
                Supply
              </Button>
            </>
          )}
          <PositionActionsDropdown
            isOwner={isOwner}
            market={position.market}
          />
        </div>
      </TableCell>
    </TableRow>
  );
}

// shared similar style with @vault-allocation-detail.tsx
export function SuppliedMarketsDetail({
  account,
  groupedPosition,
  snapshotsByChain,
  chainBlockData,
  endSnapshotsByChain,
  endTimestamp,
  isEarningsLoading,
  isOwner,
  useDailyBuckets,
}: SuppliedMarketsDetailProps) {
  const { short: rateLabel } = useRateLabel();
  const {
    transactions,
    isLoading: isLoadingTransactions,
    error: transactionError,
  } = usePositionChartTransactions({
    account,
    groupedPosition,
    endTimestamp,
    startTimestamp: chainBlockData[groupedPosition.chainId]?.timestamp,
    useDailyBuckets,
  });

  const missingClose =
    endTimestamp !== undefined &&
    groupedPosition.markets.some(
      (position) => !endSnapshotsByChain?.[groupedPosition.chainId]?.has(position.market.uniqueKey.toLowerCase()),
    );

  // Sort markets by size
  const sortedMarkets = [...groupedPosition.markets].sort(
    (a, b) =>
      Number(formatBalance(b.state.supplyAssets, getPositionLoanDecimals(b.market))) -
      Number(formatBalance(a.state.supplyAssets, getPositionLoanDecimals(a.market))),
  );

  const totalSupply = groupedPosition.totalSupply;

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.2 }}
      className="overflow-hidden"
    >
      <div className="space-y-4">
        {isEarningsLoading || isLoadingTransactions ? (
          <div
            role="status"
            aria-label="Calculating earnings"
            className="flex min-h-[180px] items-center justify-center"
          >
            <PulseLoader
              size={5}
              color="#f45f2d"
              margin={4}
            />
          </div>
        ) : transactionError || missingClose ? (
          <div
            role="alert"
            className="flex min-h-[180px] items-center justify-center text-sm text-secondary"
          >
            Position history is temporarily unavailable.
          </div>
        ) : (
          <UserPositionsChart
            variant="grouped"
            groupedPosition={groupedPosition}
            transactions={transactions}
            snapshotsByChain={snapshotsByChain}
            chainBlockData={chainBlockData}
            endTimestamp={endTimestamp}
            requiresEndSnapshots={endTimestamp !== undefined}
            endSnapshotsByChain={endSnapshotsByChain}
          />
        )}

        <TableContainerWithHeader title="Underlying Markets">
          <Table className="no-hover-effect w-full font-zen">
            <TableHeader>
              <TableRow>
                <TableHead>Market</TableHead>
                <TableHead>{rateLabel}</TableHead>
                <TableHead>Allocation</TableHead>
                <TableHead>Interest</TableHead>
                <TableHead>Risk Tiers</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-xs">
              {sortedMarkets.map((position) => (
                <MarketRow
                  key={position.market.uniqueKey}
                  position={position}
                  totalSupply={totalSupply}
                  rateLabel={rateLabel}
                  isEarningsLoading={isEarningsLoading}
                  isOwner={isOwner}
                />
              ))}
            </TableBody>
          </Table>
        </TableContainerWithHeader>
      </div>
    </motion.div>
  );
}

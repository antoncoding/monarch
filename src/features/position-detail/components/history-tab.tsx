'use client';

import { getPositionLoanDecimals } from '@/utils/markets';
import { useMemo, useState } from 'react';
import { now, getLocalTimeZone, type ZonedDateTime } from '@internationalized/date';
import moment from 'moment';
import { formatUnits } from 'viem';
import { GearIcon, TrashIcon } from '@radix-ui/react-icons';
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { RefetchIcon } from '@/components/ui/refetch-icon';
import { Divider } from '@/components/ui/divider';
import { FilterSection } from '@/components/ui/filter-components';
import { Tooltip } from '@/components/ui/tooltip';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { TokenIcon } from '@/components/shared/token-icon';
import { TransactionIdentity } from '@/components/shared/transaction-identity';
import { TableTimestamp } from '@/components/shared/table-timestamp';
import DatePicker from '@/components/shared/date-picker';
import { TablePagination } from '@/components/shared/table-pagination';
import { TableContainerWithHeader } from '@/components/common/table-container-with-header';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/components/common/Modal';
import { MarketIdentity, MarketIdentityFocus, MarketIdentityMode } from '@/features/markets/components/market-identity';
import { UserPositionsChart, UserPositionsChartSkeleton } from '@/features/positions/components/user-positions-chart';
import { useUserTransactionsQuery } from '@/hooks/queries/useUserTransactionsQuery';
import { usePositionChartTransactions } from '@/hooks/usePositionChartTransactions';
import { useDisclosure } from '@/hooks/useDisclosure';
import { useStyledToast } from '@/hooks/useStyledToast';
import { formatReadable } from '@/utils/balance';
import { formatCompactTokenAmount } from '@/utils/token-amount-format';
import { UserTxTypes, type Market } from '@/utils/types';
import { actionTypeToText } from '@/utils/morpho';
import type { GroupedPosition } from '@/utils/types';
import type { PositionSnapshot } from '@/utils/positions';
import type { SupportedNetworks } from '@/utils/networks';
import type { EarningsTimeRange } from '@/hooks/useUserPositionsSummaryData';
import type { EarningsPeriod } from '@/stores/usePositionsFilters';

const PAGE_SIZE = 10;

const getChainScopedMarketKey = (chainId: number, uniqueKey: string): string => `${chainId}:${uniqueKey.toLowerCase()}`;

type HistoryTabProps = {
  groupedPosition: GroupedPosition;
  chainId: SupportedNetworks;
  userAddress: string;
  snapshotsByChain: Record<number, Map<string, PositionSnapshot>>;
  endSnapshotsByChain: Record<number, Map<string, PositionSnapshot>>;
  actualBlockData: Record<number, { block: number; timestamp: number }>;
  reportRange?: EarningsTimeRange;
  requiresEndSnapshots?: boolean;
  period: EarningsPeriod;
};

export function HistoryTab({
  groupedPosition,
  chainId,
  userAddress,
  snapshotsByChain,
  endSnapshotsByChain,
  actualBlockData,
  reportRange,
  requiresEndSnapshots,
  period,
}: HistoryTabProps) {
  const toast = useStyledToast();

  const [startDate, setStartDate] = useState<ZonedDateTime | null>(null);
  const [endDate, setEndDate] = useState<ZonedDateTime | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const { isOpen: isSettingsOpen, onOpen: onSettingsOpen, onOpenChange: onSettingsOpenChange } = useDisclosure();

  // Get market IDs for this position
  const marketIdFilter = useMemo(() => {
    return groupedPosition.markets.map((m) => m.market.uniqueKey);
  }, [groupedPosition.markets]);

  // Fetch transactions with pagination
  const {
    data,
    isLoading: loadingHistory,
    error: historyError,
    refetch,
  } = useUserTransactionsQuery({
    filters: {
      userAddress: [userAddress],
      marketUniqueKeys: marketIdFilter,
      chainId,
      timestampGte: startDate ? Math.floor(startDate.toDate().getTime() / 1000) : undefined,
      timestampLte: endDate ? Math.floor(endDate.toDate().getTime() / 1000) : undefined,
      first: PAGE_SIZE + 1,
      skip: (currentPage - 1) * PAGE_SIZE,
    },
    enabled: marketIdFilter.length > 0,
  });

  const loading = loadingHistory;
  const marketMap = useMemo(() => {
    const nextMap = new Map<string, Market>();

    for (const position of groupedPosition.markets) {
      nextMap.set(getChainScopedMarketKey(position.market.morphoBlue.chain.id, position.market.uniqueKey), position.market);
    }

    return nextMap;
  }, [groupedPosition.markets]);
  const filteredHistory = data?.items ?? [];
  const hasNextPage = filteredHistory.length > PAGE_SIZE;
  const history = filteredHistory.slice(0, PAGE_SIZE);
  const totalEntries = (currentPage - 1) * PAGE_SIZE + history.length + Number(hasNextPage);
  const {
    transactions: chartTransactions,
    isLoading: isLoadingChart,
    error: chartError,
  } = usePositionChartTransactions({
    account: userAddress,
    groupedPosition,
    startTimestamp: reportRange?.startTimestamp ?? actualBlockData[chainId]?.timestamp,
    endTimestamp: reportRange?.endTimestamp,
    useDailyBuckets: period === 'all' && !requiresEndSnapshots,
  });

  const maxDate = useMemo(() => now(getLocalTimeZone()), []);

  const handleStartDateChange = (date: ZonedDateTime) => {
    if (endDate && date > endDate) setEndDate(date);
    setStartDate(date);
    setCurrentPage(1);
  };

  const handleEndDateChange = (date: ZonedDateTime) => {
    if (startDate && date < startDate) setStartDate(date);
    setEndDate(date);
    setCurrentPage(1);
  };

  const handleManualRefresh = () => {
    void (async () => {
      await refetch();
      toast.info('Data updated', 'Transaction history updated', {
        icon: <span>🔄</span>,
      });
    })();
  };

  const hasActiveFilters = startDate !== null || endDate !== null;

  const clearAllFilters = () => {
    setStartDate(null);
    setEndDate(null);
    setCurrentPage(1);
  };

  // Skeleton loading rows
  const renderSkeletonRows = (count = 8) => {
    return Array.from({ length: count }).map((_, idx) => (
      <TableRow key={`skeleton-${idx}`}>
        <TableCell
          className="px-4 py-3"
          style={{ minWidth: '100px' }}
        >
          <div className="flex justify-start">
            <div className="bg-hovered h-6 w-16 rounded animate-pulse" />
          </div>
        </TableCell>
        <TableCell
          className="px-4 py-3"
          style={{ minWidth: '200px' }}
        >
          <div className="flex items-center justify-start gap-2">
            <div className="bg-hovered h-4 w-32 rounded animate-pulse" />
          </div>
        </TableCell>
        <TableCell
          className="px-4 py-3 text-right"
          style={{ minWidth: '120px' }}
        >
          <div className="flex justify-end">
            <div className="bg-hovered h-4 w-24 rounded animate-pulse" />
          </div>
        </TableCell>
        <TableCell
          className="px-4 py-3 text-center"
          style={{ minWidth: '120px' }}
        >
          <div className="flex justify-center">
            <div className="bg-hovered h-4 w-20 rounded animate-pulse" />
          </div>
        </TableCell>
        <TableCell
          className="px-4 py-3 text-right"
          style={{ minWidth: '90px' }}
        >
          <div className="flex justify-end">
            <div className="bg-hovered h-4 w-12 rounded animate-pulse" />
          </div>
        </TableCell>
      </TableRow>
    ));
  };

  const filterLabel = hasActiveFilters
    ? `${startDate ? moment(startDate.toDate()).format('MMM D, YYYY') : ''}${startDate && endDate ? ' - ' : ''}${
        endDate ? moment(endDate.toDate()).format('MMM D, YYYY') : ''
      }`
    : '';

  // Header actions
  const headerActions = (
    <>
      {hasActiveFilters && (
        <div className="flex items-center gap-2 pr-2">
          <span className="rounded bg-hovered px-2 py-1 text-xs text-secondary">Filtered: {filterLabel}</span>
          <Tooltip
            content={
              <TooltipContent
                title="Clear Filters"
                detail="Remove the active date range"
              />
            }
          >
            <Button
              variant="ghost"
              size="sm"
              onClick={clearAllFilters}
              className="text-secondary min-w-0 px-2"
              aria-label="Clear date filters"
            >
              <TrashIcon className="h-3 w-3" />
            </Button>
          </Tooltip>
        </div>
      )}
      <Tooltip
        content={
          <TooltipContent
            title="Refresh"
            detail="Fetch latest transaction data"
          />
        }
      >
        <span>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleManualRefresh}
            disabled={loading}
            className="text-secondary min-w-0 px-2"
          >
            <RefetchIcon isLoading={loading} />
          </Button>
        </span>
      </Tooltip>
      <Tooltip
        content={
          <TooltipContent
            title="Settings"
            detail="Configure date filters"
          />
        }
      >
        <Button
          variant="ghost"
          size="sm"
          className="text-secondary min-w-0 px-2"
          onClick={onSettingsOpen}
        >
          <GearIcon className="h-3 w-3" />
        </Button>
      </Tooltip>
    </>
  );

  return (
    <div className="space-y-4">
      {isLoadingChart ? (
        <UserPositionsChartSkeleton height={220} />
      ) : chartError ? (
        <div
          role="alert"
          className="flex min-h-[220px] items-center justify-center text-sm text-secondary"
        >
          Position history is temporarily unavailable.
        </div>
      ) : (
        <UserPositionsChart
          variant="grouped"
          groupedPosition={groupedPosition}
          transactions={chartTransactions}
          snapshotsByChain={snapshotsByChain}
          endSnapshotsByChain={endSnapshotsByChain}
          chainBlockData={actualBlockData}
          endTimestamp={reportRange?.endTimestamp}
          requiresEndSnapshots={requiresEndSnapshots}
          height={220}
        />
      )}
      <TableContainerWithHeader
        title="Transaction History"
        actions={headerActions}
      >
        <Table>
          <TableHeader>
            <TableRow className="text-secondary">
              <TableHead
                className="px-4 py-3 text-left"
                style={{ minWidth: '100px' }}
              >
                Action
              </TableHead>
              <TableHead
                className="px-4 py-3 text-left"
                style={{ minWidth: '200px' }}
              >
                Market
              </TableHead>
              <TableHead
                className="px-4 py-3 text-right"
                style={{ minWidth: '120px' }}
              >
                Amount
              </TableHead>
              <TableHead
                className="px-4 py-3 text-center"
                style={{ minWidth: '120px' }}
              >
                Tx Hash
              </TableHead>
              <TableHead
                className="px-4 py-3 text-right"
                style={{ minWidth: '90px' }}
              >
                Time
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="text-sm">
            {historyError && history.length > 0 && (
              <TableRow>
                <TableCell
                  colSpan={5}
                  role="alert"
                >
                  Could not refresh transactions. Showing the last results.
                </TableCell>
              </TableRow>
            )}
            {loading ? (
              renderSkeletonRows(8)
            ) : history.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="px-4 py-3 text-center text-gray-400"
                >
                  {historyError ? 'Transaction history is temporarily unavailable.' : 'No transactions found'}
                </TableCell>
              </TableRow>
            ) : (
              history.map((tx, index) => {
                if (!tx.data.market) return null;

                const market = marketMap.get(getChainScopedMarketKey(chainId, tx.data.market.uniqueKey));
                if (!market) return null;

                const isCollateral = tx.type === UserTxTypes.MarketSupplyCollateral || tx.type === UserTxTypes.MarketWithdrawCollateral;
                const asset = isCollateral ? market.collateralAsset : market.loanAsset;
                const amount = BigInt(tx.data.assets);
                const amountLabel = isCollateral
                  ? formatCompactTokenAmount(amount, asset.decimals)
                  : formatReadable(formatUnits(amount, getPositionLoanDecimals(market)));
                const isSupply = tx.type === UserTxTypes.MarketSupply || tx.type === UserTxTypes.MarketSupplyCollateral;
                const isWithdraw = tx.type === UserTxTypes.MarketWithdraw || tx.type === UserTxTypes.MarketWithdrawCollateral;
                const actionLabel = actionTypeToText(tx.type);
                const sign = isSupply ? '+' : '-';
                const actionClass = isSupply ? 'text-green-500' : isWithdraw ? 'text-red-500' : 'text-secondary';

                return (
                  <TableRow
                    key={`${tx.hash}-${index}`}
                    className="hover:bg-hovered"
                  >
                    <TableCell
                      className="px-4 py-3"
                      style={{ minWidth: '100px' }}
                    >
                      <span className={`inline-flex items-center rounded bg-hovered px-2 py-1 text-xs ${actionClass}`}>{actionLabel}</span>
                    </TableCell>

                    <TableCell
                      className="px-4 py-3"
                      style={{ minWidth: '200px' }}
                    >
                      <div className="flex items-center justify-start gap-2">
                        <MarketIdentity
                          market={market}
                          chainId={market.morphoBlue.chain.id}
                          mode={MarketIdentityMode.Focused}
                          focus={MarketIdentityFocus.Collateral}
                          showId
                          showLltv
                          showOracle
                          iconSize={18}
                        />
                      </div>
                    </TableCell>

                    <TableCell
                      className="px-4 py-3 text-right"
                      style={{ minWidth: '120px' }}
                    >
                      <div className="flex items-center justify-end gap-1.5 text-sm">
                        <span>
                          {sign}
                          {amountLabel}
                        </span>
                        <TokenIcon
                          address={asset.address}
                          chainId={market.morphoBlue.chain.id}
                          symbol={asset.symbol}
                          width={16}
                          height={16}
                        />
                      </div>
                    </TableCell>

                    <TableCell
                      className="px-4 py-3"
                      style={{ minWidth: '120px' }}
                    >
                      <div className="flex justify-center">
                        <TransactionIdentity
                          txHash={tx.hash}
                          chainId={market.morphoBlue.chain.id}
                        />
                      </div>
                    </TableCell>

                    <TableCell
                      className="px-4 py-3 text-right"
                      style={{ minWidth: '90px' }}
                    >
                      <TableTimestamp
                        timestamp={tx.timestamp}
                        className="whitespace-nowrap text-xs text-secondary"
                      />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainerWithHeader>

      {/* Pagination */}
      {!loading && (currentPage > 1 || hasNextPage) && (
        <TablePagination
          mode="open"
          currentPage={currentPage}
          hasNextPage={hasNextPage}
          totalEntries={totalEntries}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          isLoading={loading}
          showEntryCount={false}
        />
      )}

      {/* Settings Modal with Date Filters */}
      <Modal
        isOpen={isSettingsOpen}
        onOpenChange={onSettingsOpenChange}
        size="md"
        backdrop="opaque"
        zIndex="settings"
      >
        {(close) => (
          <>
            <ModalHeader
              variant="compact"
              title="Filter Settings"
              description="Configure date range for transaction history"
              mainIcon={<GearIcon />}
              onClose={close}
            />
            <ModalBody
              variant="compact"
              className="flex flex-col gap-4"
            >
              <FilterSection
                title="Date Range"
                helper="Filter transactions by date"
              >
                <div className="grid gap-3">
                  <div className="grid grid-cols-[44px,1fr] items-center gap-3">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-secondary">From</span>
                    <DatePicker
                      value={startDate ?? undefined}
                      onChange={handleStartDateChange}
                      maxValue={maxDate}
                      granularity="day"
                      popoverClassName="z-[3600]"
                    />
                  </div>
                  <div className="grid grid-cols-[44px,1fr] items-center gap-3">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-secondary">To</span>
                    <DatePicker
                      value={endDate ?? undefined}
                      onChange={handleEndDateChange}
                      minValue={startDate ?? undefined}
                      maxValue={maxDate}
                      granularity="day"
                      popoverClassName="z-[3600]"
                    />
                  </div>
                  {hasActiveFilters && (
                    <>
                      <Divider />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={clearAllFilters}
                      >
                        Clear Date Filters
                      </Button>
                    </>
                  )}
                </div>
              </FilterSection>
            </ModalBody>
            <ModalFooter className="justify-end">
              <Button
                color="primary"
                size="sm"
                onClick={close}
              >
                Done
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </div>
  );
}

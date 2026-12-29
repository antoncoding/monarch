import { useCallback, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ColumnsIcon, RowsIcon } from '@radix-ui/react-icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { GoStar, GoStarFill } from 'react-icons/go';
import { Table, TableHeader, TableRow, TableHead } from '@/components/ui/table';
import { TablePagination } from '@/components/shared/table-pagination';
import { TableContainerWithHeader } from '@/components/common/table-container-with-header';
import EmptyScreen from '@/components/status/empty-screen';
import LoadingScreen from '@/components/status/loading-screen';
import { useMarketV2SupplyingVaultsQuery } from '@/hooks/queries/useMarketV2SupplyingVaultsQuery';
import { useEffectiveTrustedVaults } from '@/hooks/useEffectiveTrustedVaults';
import type { MarketRefreshState, MarketUpdate } from '@/hooks/useFilteredMarkets';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useTrustedVaultMetadata } from '@/hooks/useTrustedVaultMetadata';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { useMarketsFilters } from '@/stores/useMarketsFilters';
import type { Market } from '@/utils/types';
import { cn } from '@/utils/components';
import { SortColumn } from '../constants';
import { MarketTableBody } from './market-table-body';
import { HTSortable } from './market-table-utils';
import { MarketsTableActions } from './markets-table-actions';

type MarketsTableProps = {
  currentPage: number;
  setCurrentPage: (value: number) => void;
  markets: Market[];
  rawMarkets: Market[] | undefined;
  loading: boolean;
  refreshState: MarketRefreshState;
  marketUpdate: MarketUpdate;
  rateEnrichmentPendingChainIds: Set<number>;
  rateEnrichmentLoading: boolean;
  className?: string;
  tableClassName?: string;
  onRefresh: () => void;
  isMobile: boolean;
};

const pairSortOptions = [
  { column: SortColumn.LoanAsset, label: 'Loan' },
  { column: SortColumn.CollateralAsset, label: 'Collateral' },
  { column: SortColumn.LLTV, label: 'LLTV' },
];

function MarketsTable({
  currentPage,
  setCurrentPage,
  markets,
  rawMarkets,
  loading,
  refreshState,
  marketUpdate,
  rateEnrichmentPendingChainIds,
  rateEnrichmentLoading,
  className,
  tableClassName,
  onRefresh,
  isMobile,
}: MarketsTableProps) {
  const {
    columnVisibility,
    groupMarketColumns,
    setAll,
    sortColumn,
    setSortColumn,
    sortDirection,
    setSortDirection,
    entriesPerPage,
    includeUnknownTokens,
    showUnknownOracle,
    minSupplyEnabled,
    minBorrowEnabled,
    minLiquidityEnabled,
    starredMarkets,
  } = useMarketPreferences();

  const trustedVaults = useEffectiveTrustedVaults();
  const trustedVaultCount = trustedVaults.length;
  const shouldLoadTrustedVaultMetadata = columnVisibility.trustedBy && trustedVaultCount > 0;
  const { trustedVaultMap } = useTrustedVaultMetadata({
    enabled: shouldLoadTrustedVaultMetadata,
    trustedVaults,
  });

  const isEmpty = !rawMarkets;
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const { label: supplyRateLabel } = useRateLabel({ prefix: 'Supply' });
  const { label: borrowRateLabel } = useRateLabel({ prefix: 'Borrow' });

  const { starredOnly } = useMarketsFilters();

  // Handle column header clicks for sorting
  const titleOnclick = useCallback(
    (column: number) => {
      // Validate that column is a valid SortColumn value
      const isValidColumn = Object.values(SortColumn).includes(column);
      if (!isValidColumn) {
        console.warn('Invalid sort column:', column);
        return;
      }

      setSortColumn(column);

      if (column === sortColumn) {
        setSortDirection(-sortDirection);
      }
    },
    [sortColumn, sortDirection, setSortColumn, setSortDirection],
  );

  const pairSort = pairSortOptions.find((option) => option.column === sortColumn);
  const sortIcon = sortDirection === 1 ? <ArrowUpIcon /> : <ArrowDownIcon />;

  const indexOfLastEntry = currentPage * entriesPerPage;
  const indexOfFirstEntry = indexOfLastEntry - entriesPerPage;
  const currentEntries = markets.slice(indexOfFirstEntry, indexOfLastEntry);
  const { lookup: v2SupplyingVaultsLookup } = useMarketV2SupplyingVaultsQuery({
    enabled: shouldLoadTrustedVaultMetadata,
    markets: currentEntries,
    trustedVaults,
  });

  const totalPages = Math.ceil(markets.length / entriesPerPage);
  const shouldUseFullWidthState = loading || isEmpty || markets.length === 0;

  const containerClassName = [
    'flex flex-col gap-2 pb-4',
    shouldUseFullWidthState ? 'w-full' : (className ?? 'w-full'),
    shouldUseFullWidthState ? 'items-center' : '',
  ]
    .filter((value): value is string => Boolean(value))
    .join(' ');
  const tableClassNames = ['responsive market-directory', tableClassName].filter((value): value is string => Boolean(value)).join(' ');

  // Determine empty state hint based on active filters
  const getEmptyStateHint = () => {
    if (starredOnly && starredMarkets.length === 0) {
      return 'You have no starred markets. Star some markets first, then use this filter.';
    }
    if (starredOnly) {
      return 'Disable the Starred Only filter to see all markets.';
    }
    if (!includeUnknownTokens) {
      return "Try disabling 'Hide Unknown Tokens' guard in filters.";
    }
    if (!showUnknownOracle) {
      return "Try disabling 'Hide Unknown Oracles' guard in filters.";
    }
    if (minSupplyEnabled || minBorrowEnabled || minLiquidityEnabled) {
      return 'Try disabling USD filters in settings, or adjust your filter thresholds.';
    }
    return 'Try adjusting your filters or search query to see more results.';
  };

  return (
    <div className={containerClassName}>
      <TableContainerWithHeader
        title={
          <div
            role="group"
            aria-label="Market layout"
            className="inline-flex gap-0.5 rounded-md border border-border bg-hovered p-0.5"
          >
            {[
              { name: 'Columns', icon: ColumnsIcon, grouped: false },
              { name: 'Pairs', icon: RowsIcon, grouped: true },
            ].map(({ name, icon: Icon, grouped }) => (
              <button
                type="button"
                key={name}
                aria-pressed={groupMarketColumns === grouped}
                onClick={() => setAll({ groupMarketColumns: grouped })}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors motion-reduce:transition-none',
                  groupMarketColumns === grouped ? 'bg-surface text-primary shadow-sm' : 'text-secondary hover:bg-primary/5',
                )}
              >
                <Icon className={cn('size-3.5', groupMarketColumns === grouped && 'text-monarch-primary')} />
                {name}
              </button>
            ))}
          </div>
        }
        actions={
          <MarketsTableActions
            onRefresh={onRefresh}
            refreshState={refreshState}
            isTableLoading={loading}
            isMobile={isMobile}
            marketUpdate={marketUpdate}
          />
        }
        className="w-full"
      >
        {loading ? (
          <LoadingScreen
            message="Loading Morpho Blue Markets..."
            className="min-h-[300px] w-full px-4"
          />
        ) : isEmpty ? (
          <div className="flex justify-center min-h-[200px] items-center">
            <p className="text-secondary">No data available</p>
          </div>
        ) : markets.length === 0 ? (
          <EmptyScreen
            message="No markets found with the current filters"
            hint={getEmptyStateHint()}
            className="min-h-[300px] w-full px-[4%]"
          />
        ) : (
          <Table
            className={tableClassNames}
            aria-busy={refreshState === 'quotes'}
          >
            <TableHeader>
              <TableRow>
                <HTSortable
                  label={sortColumn === 0 ? <GoStarFill /> : <GoStar />}
                  sortColumn={sortColumn}
                  titleOnclick={titleOnclick}
                  sortDirection={sortDirection}
                  targetColumn={SortColumn.Starred}
                  showDirection={false}
                />
                <TableHead className="font-normal px-2 py-2 whitespace-nowrap"> ID </TableHead>
                {groupMarketColumns ? (
                  <TableHead
                    className="text-left"
                    aria-sort={pairSort ? (sortDirection === 1 ? 'ascending' : 'descending') : undefined}
                  >
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          aria-label="Sort market pairs"
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 hover:text-primary"
                        >
                          Market{' '}
                          {pairSort ? (
                            <>
                              · {pairSort.label}
                              {sortIcon}
                            </>
                          ) : (
                            <ChevronDownIcon />
                          )}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="start"
                        aria-label="Sort market pairs"
                      >
                        {pairSortOptions.map(({ column, label }) => (
                          <DropdownMenuItem
                            key={column}
                            onSelect={() => titleOnclick(column)}
                            endContent={column === sortColumn ? sortIcon : undefined}
                          >
                            {label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableHead>
                ) : (
                  <>
                    <HTSortable
                      label="Loan"
                      sortColumn={sortColumn}
                      titleOnclick={titleOnclick}
                      sortDirection={sortDirection}
                      targetColumn={SortColumn.LoanAsset}
                    />
                    <HTSortable
                      label="Collateral"
                      sortColumn={sortColumn}
                      titleOnclick={titleOnclick}
                      sortDirection={sortDirection}
                      targetColumn={SortColumn.CollateralAsset}
                    />
                  </>
                )}
                <TableHead className="font-normal px-2 py-2 whitespace-nowrap">Oracle</TableHead>
                {!groupMarketColumns && (
                  <HTSortable
                    label="LLTV"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.LLTV}
                  />
                )}
                {columnVisibility.trustedBy && <TableHead className="font-normal px-2 py-2 whitespace-nowrap">Trusted By</TableHead>}
                {columnVisibility.totalSupply && (
                  <HTSortable
                    label="Total Supply"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.Supply}
                  />
                )}
                {columnVisibility.totalBorrow && (
                  <HTSortable
                    label="Total Borrow"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.Borrow}
                  />
                )}
                {columnVisibility.liquidity && (
                  <HTSortable
                    label="Liquidity"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.Liquidity}
                  />
                )}
                {columnVisibility.supplyAPY && (
                  <HTSortable
                    label={supplyRateLabel}
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.SupplyAPY}
                  />
                )}
                {columnVisibility.borrowAPY && (
                  <HTSortable
                    label={borrowRateLabel}
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.BorrowAPY}
                  />
                )}
                {columnVisibility.rateAtTarget && (
                  <HTSortable
                    label="Target Rate"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.RateAtTarget}
                  />
                )}
                {columnVisibility.utilizationRate && (
                  <HTSortable
                    label="Utilization"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.UtilizationRate}
                  />
                )}
                {columnVisibility.dailySupplyAPY && (
                  <HTSortable
                    label="24h Supply"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.DailySupplyAPY}
                  />
                )}
                {columnVisibility.dailyBorrowAPY && (
                  <HTSortable
                    label="24h Borrow"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.DailyBorrowAPY}
                  />
                )}
                {columnVisibility.weeklySupplyAPY && (
                  <HTSortable
                    label="7d Supply"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.WeeklySupplyAPY}
                  />
                )}
                {columnVisibility.weeklyBorrowAPY && (
                  <HTSortable
                    label="7d Borrow"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.WeeklyBorrowAPY}
                  />
                )}
                {columnVisibility.monthlySupplyAPY && (
                  <HTSortable
                    label="30d Supply"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.MonthlySupplyAPY}
                  />
                )}
                {columnVisibility.monthlyBorrowAPY && (
                  <HTSortable
                    label="30d Borrow"
                    sortColumn={sortColumn}
                    titleOnclick={titleOnclick}
                    sortDirection={sortDirection}
                    targetColumn={SortColumn.MonthlyBorrowAPY}
                  />
                )}
                <TableHead
                  className="font-normal px-2 py-2 whitespace-nowrap"
                  style={{ padding: '0.35rem 0.8rem' }}
                >
                  {' '}
                  Risk{' '}
                </TableHead>
                <TableHead
                  className="font-normal px-2 py-2 whitespace-nowrap"
                  style={{ padding: '0.35rem 0.8rem' }}
                >
                  {' '}
                  Signals{' '}
                </TableHead>
                <TableHead
                  className="font-normal px-2 py-2 whitespace-nowrap"
                  style={{ padding: '0.35rem 0.8rem' }}
                >
                  {' '}
                  Actions{' '}
                </TableHead>
              </TableRow>
            </TableHeader>
            <MarketTableBody
              isUpdatingQuotes={refreshState === 'quotes'}
              currentEntries={currentEntries}
              expandedRowId={expandedRowId}
              setExpandedRowId={setExpandedRowId}
              trustedVaultMap={trustedVaultMap}
              v2SupplyingVaultsLookup={v2SupplyingVaultsLookup}
              rateEnrichmentPendingChainIds={rateEnrichmentPendingChainIds}
              rateEnrichmentLoading={rateEnrichmentLoading}
            />
          </Table>
        )}
      </TableContainerWithHeader>
      {!loading && !isEmpty && markets.length > 0 && (
        <TablePagination
          mode="fixed"
          totalPages={totalPages}
          totalEntries={markets.length}
          currentPage={currentPage}
          pageSize={entriesPerPage}
          onPageChange={setCurrentPage}
          isLoading={false}
          showEntryCount={false}
        />
      )}
    </div>
  );
}

export default MarketsTable;

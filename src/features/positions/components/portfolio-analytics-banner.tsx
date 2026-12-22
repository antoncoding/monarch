import type { ReactNode } from 'react';
import { ChevronDownIcon, Pencil2Icon } from '@radix-ui/react-icons';
import { IoEllipsisVertical, IoWarningOutline } from 'react-icons/io5';
import type { Address } from 'viem';
import { PulseLoader } from 'react-spinners';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AccountIdentity } from '@/components/shared/account-identity';
import { TokenIcon } from '@/components/shared/token-icon';
import { PortfolioAccountPreview } from '@/features/portfolios/components/portfolio-account-preview';
import type { EarningsPeriod } from '@/stores/usePositionsFilters';
import { formatReadable, formatReadableTokenAmount } from '@/utils/balance';
import { cn } from '@/utils/components';
import { type AssetBreakdownItem, formatUsdValue, type PortfolioAnalytics } from '@/utils/portfolio';
import { AccountVaultInfo } from './account-vault-info';
import { BlacklistedPositionsToggle } from './blacklisted-positions-toggle';
import { PositionsPeriodSettingsButton } from './positions-period-settings';

interface PortfolioAnalyticsBannerProps {
  account: string;
  accountChainId?: number;
  blacklistedPositionCount: number;
  period: EarningsPeriod;
  onPeriodChange: (period: EarningsPeriod) => void;
  rateLabel: string;
  isAprDisplay: boolean;
  totalUsd: number;
  totalDebtUsd: number;
  vaultsUsd: number;
  assetBreakdown: AssetBreakdownItem[];
  debtBreakdown: AssetBreakdownItem[];
  portfolioAnalytics: PortfolioAnalytics;
  isValueLoading: boolean;
  isEarningsLoading: boolean;
  valueError: Error | null;
  pricesError: Error | null;
  earningsError?: Error | null;
  showPortfolioStats: boolean;
  portfolioName?: string;
  portfolioAccounts?: Address[];
  onEditPortfolio?: () => void;
}

const METRIC_VALUE_CLASS = 'font-zen text-xl font-normal leading-none tabular-nums text-primary';
const BREAKDOWN_HEADING_CLASS = 'font-monospace text-[10px] uppercase leading-4 tracking-[0.14em] text-secondary';

function formatRate(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return '—';
  }

  return `${formatReadable(value * 100)}%`;
}

function formatSourceCount(count: number, noun: string, plural = `${noun}s`): string | null {
  if (count <= 0) return null;

  return `${count} ${count === 1 ? noun : plural}`;
}

function joinSourceCounts(parts: Array<string | null>): string {
  return parts.filter((part): part is string => Boolean(part)).join(' + ');
}

function getBreakdownSourceCounts(items: AssetBreakdownItem[]) {
  let supplyMarketCount = 0;
  let vaultCount = 0;
  let borrowMarketCount = 0;

  for (const item of items) {
    supplyMarketCount += item.supplyMarketCount;
    vaultCount += item.vaultCount;
    borrowMarketCount += item.borrowMarketCount;
  }

  return { supplyMarketCount, vaultCount, borrowMarketCount };
}

function formatDepositSourceCaption(items: AssetBreakdownItem[]): string {
  const { supplyMarketCount, vaultCount } = getBreakdownSourceCounts(items);

  return joinSourceCounts([formatSourceCount(supplyMarketCount, 'market'), formatSourceCount(vaultCount, 'vault')]);
}

function formatDebtSourceCaption(items: AssetBreakdownItem[]): string {
  const { borrowMarketCount } = getBreakdownSourceCounts(items);

  return formatSourceCount(borrowMarketCount, 'borrow market') ?? '';
}

// Distinguish zero holdings from holdings with no USD quote.
function formatPricedTotal(total: number, items: AssetBreakdownItem[]): string {
  return items.length && items.every((item) => item.usdValue === null) ? '—' : formatUsdValue(total);
}

function priceCaption(items: AssetBreakdownItem[], caption: string, error: Error | null): string {
  if (!items.length) return caption;
  if (items.every((item) => item.usdValue === null)) return `${caption} · No prices`;
  const coverage = items.some((item) => item.usdValue === null) ? `${caption} · Priced only` : caption;
  return error ? `${coverage} · Cached prices` : coverage;
}

function BreakdownContent({ title, items, vaultsUsd }: { title: string; items: AssetBreakdownItem[]; vaultsUsd?: number }) {
  const totalUsd = items.reduce((sum, item) => sum + (item.usdValue ?? 0), 0);

  return (
    <div className="space-y-3">
      <div className={BREAKDOWN_HEADING_CLASS}>{title}</div>
      {vaultsUsd !== undefined && (
        <>
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between gap-4">
              <span className="text-secondary">Market deposits</span>
              <span className="tabular-nums">
                {formatPricedTotal(
                  totalUsd - vaultsUsd,
                  items.filter((item) => item.supplyMarketCount > 0),
                )}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-secondary">Vault deposits</span>
              <span className="tabular-nums">
                {formatPricedTotal(
                  vaultsUsd,
                  items.filter((item) => item.vaultCount > 0),
                )}
              </span>
            </div>
          </div>
          <div className={cn(BREAKDOWN_HEADING_CLASS, 'pt-1')}>Breakdown</div>
        </>
      )}
      {items.map((item) => (
        <div
          key={`${item.tokenAddress}-${item.chainId}`}
          className={cn('flex items-center justify-between gap-4 text-xs', item.usdValue === null && 'text-secondary')}
        >
          <div className="flex min-w-0 items-center gap-2">
            <TokenIcon
              address={item.tokenAddress}
              chainId={item.chainId}
              symbol={item.symbol}
              width={16}
              height={16}
              disableTooltip
            />
            <span className="truncate">
              {formatReadableTokenAmount(item.balance, { precision: 2, minDisplayDecimals: 2 })} {item.symbol}
            </span>
          </div>
          <span className="shrink-0 tabular-nums text-secondary">
            {item.usdValue === null ? 'No price' : formatUsdValue(item.usdValue)}
          </span>
        </div>
      ))}
    </div>
  );
}

function PortfolioMetricBox({
  label,
  value,
  caption,
  action,
  isLoading,
  error,
  muted = false,
  breakdown,
}: {
  label: string;
  value: ReactNode;
  caption?: string;
  action?: ReactNode;
  isLoading: boolean;
  error?: Error | null;
  muted?: boolean;
  breakdown?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-[5.5rem] min-w-0 flex-col rounded border border-border bg-surface px-3 py-2.5 shadow-[0_1px_1px_rgb(0_0_0_/_0.025)] dark:shadow-none">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="truncate font-monospace text-[10px] uppercase leading-4 tracking-[0.14em] text-secondary">{label}</span>
        {breakdown && !isLoading && !error ? (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-secondary"
                aria-label={`${label.toLowerCase()} breakdown`}
              >
                <ChevronDownIcon className="h-3.5 w-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              aria-label={`${label.toLowerCase()} breakdown`}
              align="start"
              side="bottom"
              className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto"
            >
              {breakdown}
            </PopoverContent>
          </Popover>
        ) : (
          action
        )}
      </div>
      <div className="mt-2 flex min-h-6 items-center">
        {isLoading ? (
          <PulseLoader
            size={4}
            color="#f45f2d"
            margin={2}
          />
        ) : error ? (
          <span className={cn(METRIC_VALUE_CLASS, 'text-secondary')}>—</span>
        ) : (
          <span className={cn(METRIC_VALUE_CLASS, 'inline-flex items-center gap-1', muted && 'text-secondary')}>{value}</span>
        )}
      </div>
      {caption && !isLoading ? (
        <span className="mt-1 break-words text-xs leading-4 text-secondary">{caption}</span>
      ) : (
        <span
          className="mt-1 min-h-4"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

export function PortfolioAnalyticsBanner({
  account,
  blacklistedPositionCount,
  accountChainId,
  period,
  onPeriodChange,
  rateLabel,
  isAprDisplay,
  totalUsd,
  totalDebtUsd,
  vaultsUsd,
  assetBreakdown,
  debtBreakdown,
  portfolioAnalytics,
  isValueLoading,
  isEarningsLoading,
  valueError,
  pricesError,
  earningsError,
  showPortfolioStats,
  portfolioName,
  portfolioAccounts = [],
  onEditPortfolio,
}: PortfolioAnalyticsBannerProps) {
  const analyticsLoading = isValueLoading || isEarningsLoading;
  const displayRate = isAprDisplay ? portfolioAnalytics.annualizedApr : portfolioAnalytics.annualizedApy;
  const averageRateLabel = `AVERAGE ${rateLabel}`;

  return (
    <div className="flex flex-col gap-3 font-zen">
      <div className="flex min-w-0 items-start">
        <div className="min-w-0">
          {portfolioName ? (
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2.5">
                <h1 className="truncate !py-0 text-sm font-medium text-primary">{portfolioName}</h1>
                <PortfolioAccountPreview
                  accounts={portfolioAccounts}
                  size={20}
                />
                <BlacklistedPositionsToggle count={blacklistedPositionCount} />
                {onEditPortfolio && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="xs"
                        variant="surface"
                        className="text-xs"
                        aria-label="Portfolio actions"
                      >
                        <IoEllipsisVertical className="h-3 w-3" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={onEditPortfolio}
                        startContent={<Pencil2Icon className="h-4 w-4" />}
                      >
                        Edit portfolio
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
              <p className="text-xs text-secondary">
                {portfolioAccounts.length} {portfolioAccounts.length === 1 ? 'account' : 'accounts'}
              </p>
            </div>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <AccountIdentity
                  address={account as Address}
                  variant="full"
                  showAddress
                  showBookmark
                  chainId={accountChainId}
                />
                <BlacklistedPositionsToggle count={blacklistedPositionCount} />
              </div>
              <AccountVaultInfo account={account as Address} />
            </>
          )}
        </div>
      </div>

      {showPortfolioStats && (
        <div className="grid w-full min-w-0 grid-cols-1 items-stretch gap-2 sm:grid-cols-3">
          <PortfolioMetricBox
            label="TOTAL DEPOSIT"
            value={formatPricedTotal(totalUsd, assetBreakdown)}
            caption={priceCaption(assetBreakdown, formatDepositSourceCaption(assetBreakdown), pricesError)}
            isLoading={isValueLoading}
            error={valueError}
            breakdown={
              assetBreakdown.length > 0 ? (
                <BreakdownContent
                  title="Deposit sources"
                  items={assetBreakdown}
                  vaultsUsd={vaultsUsd}
                />
              ) : undefined
            }
          />
          <PortfolioMetricBox
            label={averageRateLabel}
            value={
              <>
                {formatRate(displayRate)}
                {portfolioAnalytics.unpricedSourceCount > 0 && (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 p-1 text-secondary focus-visible:ring-2 focus-visible:ring-primary"
                        aria-label={`Which positions are included in average ${rateLabel}?`}
                      >
                        <IoWarningOutline
                          className="h-4 w-4"
                          aria-hidden="true"
                        />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      aria-label={`Average ${rateLabel} coverage`}
                      className="max-w-[calc(100vw-2rem)] text-sm"
                    >
                      <p>
                        {portfolioAnalytics.pricedSourceCount} of {portfolioAnalytics.totalSourceCount} positions included.
                      </p>
                      <p className="mt-1 text-secondary">
                        The average excludes earnings and deposits for positions missing a USD price or data for this period.
                      </p>
                    </PopoverContent>
                  </Popover>
                )}
              </>
            }
            action={
              <PositionsPeriodSettingsButton
                period={period}
                onPeriodChange={onPeriodChange}
              />
            }
            isLoading={analyticsLoading}
            error={valueError ?? earningsError}
          />
          <PortfolioMetricBox
            label="TOTAL DEBT"
            value={formatPricedTotal(totalDebtUsd, debtBreakdown)}
            caption={priceCaption(debtBreakdown, formatDebtSourceCaption(debtBreakdown), pricesError)}
            isLoading={isValueLoading}
            error={valueError}
            muted={totalDebtUsd <= 0}
            breakdown={
              debtBreakdown.length > 0 ? (
                <BreakdownContent
                  title="Debt sources"
                  items={debtBreakdown}
                />
              ) : undefined
            }
          />
        </div>
      )}
    </div>
  );
}

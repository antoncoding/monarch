import Link from 'next/link';
import { ArrowTopRightIcon } from '@radix-ui/react-icons';
import { Info } from '@/components/Info/info';
import { MarketUsdValue } from './market-table-utils';
import { OracleTypeInfo } from '@/features/markets/components/oracle';
import { withMarketPriceBadDebtWarning } from '@/features/markets/utils/market-price-debt-risk';
import type { MarketMetrics } from '@/hooks/queries/useMarketMetricsQuery';
import { useMarketWarnings } from '@/hooks/useMarketWarnings';
import { useResolvedTimeZone } from '@/hooks/useResolvedTimeZone';
import { formatReadable } from '@/utils/balance';
import { formatDateInTimeZone } from '@/utils/timezone';
import type { Market } from '@/utils/types';

type ExpandedMarketDetailProps = {
  market: Market;
  marketMetrics?: MarketMetrics | null;
};

function getMarketCreatedDisplay(createdAt: string | null | undefined, timeZone: string) {
  if (!createdAt) {
    return null;
  }

  const timestamp = Date.parse(createdAt);
  if (!Number.isFinite(timestamp)) {
    return null;
  }

  const createdDate = new Date(timestamp);
  const ageDays = Math.max(0, Math.floor((Date.now() - timestamp) / (24 * 60 * 60 * 1000)));
  const ageLabel =
    ageDays < 1
      ? 'today'
      : ageDays < 30
        ? `${ageDays}d ago`
        : ageDays < 365
          ? `${Math.floor(ageDays / 30)}mo ago`
          : `${Math.floor(ageDays / 365)}y ago`;

  return `${formatDateInTimeZone(createdDate, timeZone)} (${ageLabel})`;
}

export function ExpandedMarketDetail({ market, marketMetrics }: ExpandedMarketDetailProps) {
  const timeZone = useResolvedTimeZone();
  const baseWarnings = useMarketWarnings(market);
  const warningsWithDetail = withMarketPriceBadDebtWarning(marketMetrics, baseWarnings);
  const marketCreatedDisplay = getMarketCreatedDisplay(marketMetrics?.marketCreatedAt, timeZone);

  return (
    <div className="flex w-full flex-col gap-4 lg:flex-row lg:gap-6">
      <div className="lg:w-1/3">
        <div className="mb-1 flex items-start justify-between text-base">
          <p className="mb-2 font-zen">Oracle Info</p>
        </div>

        {/* contains: Oracle Info:    Standard (Custom...etc) */}
        <OracleTypeInfo
          oracleAddress={market.oracleAddress}
          chainId={market.morphoBlue.chain.id}
        />
      </div>

      {/* market info */}
      <div className="lg:w-1/3">
        <div className="mb-1 flex items-start justify-between text-base">
          <Link
            href={`/market/${market.morphoBlue.chain.id}/${market.uniqueKey}`}
            prefetch={false}
            className="mb-2 inline-flex max-w-full items-center gap-1 rounded-md font-medium text-primary no-underline hover:underline focus-visible:underline"
            aria-label={`Open market ${market.loanAsset.symbol} / ${market.collateralAsset.symbol}`}
          >
            <span className="truncate">
              {market.loanAsset.symbol} / {market.collateralAsset.symbol}
            </span>
            <ArrowTopRightIcon className="size-4 shrink-0 text-secondary" />
          </Link>
        </div>
        <div className="mb-1 flex items-start justify-between">
          <p className="font-inter text-sm opacity-80">Available Liquidity</p>
          <p className="text-right font-zen text-sm">
            <MarketUsdValue
              assets={market.state.liquidityAssets}
              usd={market.state.liquidityAssetsUsd}
              isEstimated={!market.hasUSDPrice}
            />
          </p>
        </div>
        <div className="mb-1 flex items-start justify-between">
          <p className="font-inter text-sm opacity-80">Utilization Rate</p>
          <p className="text-right font-zen text-sm">{formatReadable(Number(market.state.utilization * 100))}%</p>
        </div>
        {marketCreatedDisplay && (
          <div className="mb-1 flex items-start justify-between gap-3">
            <p className="font-inter text-sm opacity-80">Market Created</p>
            <p className="text-right font-zen text-sm">{marketCreatedDisplay}</p>
          </div>
        )}
      </div>

      {/* warnings */}
      <div className="lg:w-1/3">
        <div className="mb-1 flex items-start justify-between text-base">
          <p className="mb-2 font-zen">Warnings</p>
        </div>

        <div className="flex flex-col gap-2">
          {warningsWithDetail.map((warning) => {
            return (
              <Info
                key={warning.code}
                description={warning.description}
                level={warning.level}
                title={' '}
              />
            );
          })}
        </div>
        {
          // if no warning
          warningsWithDetail.length === 0 && (
            <Info
              description="No warning flagged for this market!"
              level="success"
            />
          )
        }
      </div>
    </div>
  );
}

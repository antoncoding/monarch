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
    <div className="grid gap-4 font-zen text-[13px] font-normal leading-5 lg:grid-cols-3 lg:gap-0 lg:divide-x lg:divide-border">
      <section className="min-w-0 lg:pr-5">
        <h3 className="mb-2 text-base font-normal">Oracle</h3>
        <OracleTypeInfo
          oracleAddress={market.oracleAddress}
          chainId={market.morphoBlue.chain.id}
        />
      </section>

      <section className="min-w-0 lg:px-5">
        <h3 className="mb-2 flex text-base font-normal">
          <Link
            href={`/market/${market.morphoBlue.chain.id}/${market.uniqueKey}`}
            prefetch={false}
            className="group inline-flex items-center gap-1 rounded-sm no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            aria-label={`Market state for ${market.loanAsset.symbol} / ${market.collateralAsset.symbol}`}
          >
            Market state
            <ArrowTopRightIcon
              aria-hidden="true"
              className="size-3.5 text-[var(--color-text-secondary)] group-hover:text-monarch-primary group-focus-visible:text-monarch-primary motion-safe:transition motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
            />
          </Link>
        </h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums [&>dd]:text-right">
          <dt className="text-secondary">Available liquidity</dt>
          <dd>
            <MarketUsdValue
              assets={market.state.liquidityAssets}
              usd={market.state.liquidityAssetsUsd}
              isEstimated={!market.hasUSDPrice}
            />
          </dd>
          <dt className="text-secondary">Utilization</dt>
          <dd>{formatReadable(Number(market.state.utilization * 100))}%</dd>
          {marketCreatedDisplay && (
            <>
              <dt className="text-secondary">Created</dt>
              <dd>{marketCreatedDisplay}</dd>
            </>
          )}
        </dl>
      </section>

      <section className="min-w-0 lg:pl-5">
        <h3 className="mb-2 text-base font-normal">Warnings</h3>
        <div className="space-y-2">
          {warningsWithDetail.length === 0 ? (
            <Info
              variant="inline"
              level="success"
              description="No warnings flagged"
            />
          ) : (
            warningsWithDetail.map((warning) => (
              <Info
                key={warning.code}
                variant="inline"
                description={warning.description}
                level={warning.level}
              />
            ))
          )}
        </div>
      </section>
    </div>
  );
}

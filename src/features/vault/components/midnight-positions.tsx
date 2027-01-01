'use client';

import { useEffect, useState } from 'react';
import { ExternalLinkIcon } from '@radix-ui/react-icons';
import { type Address, zeroAddress } from 'viem';
import { Badge } from '@/components/ui/badge';
import { MarketIdBadge } from '@/features/markets/components/market-id-badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AddressIdentity } from '@/components/shared/address-identity';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import type { MidnightMarket, MidnightPosition } from '@/data-sources/morpho-api/midnight';
import { getExplorerURL, getMorphoNetworkSlug } from '@/utils/external';
import { getSlicedAddress } from '@/utils/address';
import type { SupportedNetworks } from '@/utils/networks';
import { formatRateAsPercentage } from '@/utils/rateMath';
import { useResolvedTimeZone } from '@/hooks/useResolvedTimeZone';
import { formatDateInTimeZone, formatDateTimeInTimeZone, formatTimeInTimeZone } from '@/utils/timezone';
import { MidnightTrades } from './vault-activity';
import { useMidnightPositions } from '../hooks/use-midnight-positions';
import { isFixedLoanCollateral, matchesMarket, midnightCollateralDisplay, type VaultAsset } from '../utils/exposure';
import {
  PositionValue,
  VaultCollateralIdentity,
  PositionHeading,
  PositionMarketHead,
  PositionRow,
  PositionAmount,
  PositionAmountHead,
  PositionSkeleton,
} from './vault-position-parts';

function MarketLink({ marketId, chainId }: Pick<MidnightPosition, 'marketId' | 'chainId'>) {
  const slug = getMorphoNetworkSlug(chainId);
  const id = (
    <MarketIdBadge
      marketId={marketId}
      chainId={chainId}
      showLink={false}
    />
  );
  if (!slug) return id;
  return (
    <a
      href={`https://markets.morpho.org/fixed/${slug}/${marketId}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open Midnight market ${marketId.slice(2, 8)} on Morpho`}
      className="relative inline-flex min-h-6 items-center gap-1 rounded-sm text-secondary no-underline hover:text-primary [&>span]:underline [&>span]:decoration-dotted [&>span]:underline-offset-4"
    >
      {id}
      <ExternalLinkIcon
        className="size-3"
        aria-hidden="true"
      />
    </a>
  );
}

function Gate({ label, address, chainId }: { label: string; address: Address; chainId: SupportedNetworks }) {
  if (address === zeroAddress) return null;
  return (
    <a
      href={getExplorerURL(address, chainId)}
      target="_blank"
      rel="noopener noreferrer"
      className="relative inline-flex rounded-full no-underline"
      title={address}
    >
      <Badge className="gap-1 rounded-full border border-border bg-surface text-secondary hover:text-primary dark:bg-surface dark:text-secondary">
        {label}
        <ExternalLinkIcon
          className="size-3"
          aria-hidden="true"
        />
      </Badge>
    </a>
  );
}

function AmountLabel({ label, explanation }: { label: string; explanation: string }) {
  return (
    <dt className="text-xs text-secondary">
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="-my-1 min-h-6 cursor-pointer text-left underline decoration-dotted underline-offset-4 hover:text-foreground focus-visible:outline-2"
          >
            {label}
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={label}
          className="max-w-[calc(100vw-2rem)] p-3 text-sm text-foreground"
        >
          {explanation}
        </PopoverContent>
      </Popover>
    </dt>
  );
}

function PositionDetails({
  auxiliary,
  position,
  asset,
  chainId,
  zone,
}: {
  auxiliary?: MidnightMarket['collaterals'][number];
  position: MidnightPosition;
  asset: VaultAsset;
  chainId: SupportedNetworks;
  zone: string;
}) {
  const { costBasisWad, netCredit, pendingFee } = position;
  // Compare the two amounts at the API's full precision, before rounding for display.
  const change = costBasisWad == null ? null : netCredit * 10n ** 18n - costBasisWad;
  const scaledAsset = { ...asset, decimals: asset.decimals + 18 };
  return (
    <dl className="grid grid-cols-2 gap-x-2 gap-y-3 border-t border-border/60 bg-hovered px-3 py-3 text-sm @xl:px-4 @4xl:auto-cols-fr @4xl:grid-flow-col @4xl:grid-cols-none">
      {(
        [
          ['Position opened', position.createdAt],
          ['Market maturity', position.maturity],
        ] as const
      ).map(([label, timestamp]) => {
        const date = new Date(timestamp * 1000);
        return (
          <div
            key={label}
            className="min-w-0"
          >
            <dt className="text-xs text-secondary">{label}</dt>
            <dd className="mt-1">
              <time
                dateTime={date.toISOString()}
                title={formatDateTimeInTimeZone(date, zone)}
                className="flex flex-wrap items-baseline gap-x-1.5"
              >
                <span>{formatDateInTimeZone(date, zone)}</span>
                <span className="text-xs text-secondary">{formatTimeInTimeZone(date, zone, 'minute')}</span>
              </time>
            </dd>
          </div>
        );
      })}
      {costBasisWad != null && change != null && (
        <>
          <div className="min-w-0">
            <AmountLabel
              label="Amount invested"
              explanation="What the vault paid for the portion of this position it still holds. Morpho uses the average cost across trades."
            />
            <dd className="mt-1">
              <PositionValue
                amount={costBasisWad}
                asset={scaledAsset}
                chainId={chainId}
              />
            </dd>
          </div>
          <div className="min-w-0">
            <AmountLabel
              label={change < 0n ? 'Est. loss at maturity' : 'Est. gain at maturity'}
              explanation="The amount due at maturity after fees, minus the amount invested. This assumes full repayment."
            />
            <dd className="mt-1 flex items-center">
              {change < 0n ? '−' : change > 0n ? '+' : ''}
              <PositionValue
                amount={change < 0n ? -change : change}
                asset={scaledAsset}
                chainId={chainId}
              />
            </dd>
          </div>
        </>
      )}
      {pendingFee > 0n && (
        <div className="min-w-0">
          <dt className="text-xs text-secondary">Pending fee</dt>
          <dd className="mt-1">
            <PositionValue
              amount={pendingFee}
              asset={asset}
              chainId={chainId}
            />
          </dd>
        </div>
      )}
      {auxiliary && (
        <div className="min-w-0 @max-4xl:col-span-2 @max-4xl:flex @max-4xl:items-center @max-4xl:gap-3">
          <AmountLabel
            label="Also accepts"
            explanation="This market also allows the loan token as collateral. This is a market setting. Each borrower chooses what to post."
          />
          <dd className="@container w-full max-w-44 @4xl:mt-1">
            <VaultCollateralIdentity
              address={auxiliary.token}
              chainId={chainId}
              oracle={auxiliary.oracle}
              lltv={auxiliary.lltv}
              fixed
            />
          </dd>
        </div>
      )}
    </dl>
  );
}

function MidnightRow({
  position,
  market: details,
  asset,
  chainId,
  now,
  multiple,
  totalAssets,
}: {
  position: MidnightPosition;
  market?: MidnightMarket;
  asset: VaultAsset;
  chainId: SupportedNetworks;
  now: number;
  multiple: boolean;
  totalAssets?: bigint;
}) {
  const zone = useResolvedTimeZone();
  const maturity = new Date(position.maturity * 1000);
  const market = details && matchesMarket(position, details) ? details : undefined;
  const display = market && midnightCollateralDisplay(market);
  const hasGate = market && (market.enterGate !== zeroAddress || market.liquidatorGate !== zeroAddress);
  const apr = position.effectiveApr === null ? '-' : formatRateAsPercentage(position.effectiveApr);
  const remaining = position.maturity - now;
  const days = Math.ceil(remaining / 86400);
  const maturityLabel = remaining <= 0 ? 'Matured' : days === 1 ? 'Within 24h' : `In ${days} days`;
  return (
    <PositionRow
      marketId={position.marketId}
      marketLink={
        <MarketLink
          marketId={position.marketId}
          chainId={chainId}
        />
      }
      collateral={(expanded) => (
        <>
          {market && display && (
            <div className="grid max-h-64 w-full min-w-0 gap-0.5 overflow-y-auto [&_a]:relative [&_button]:relative">
              {display.summary.slice(0, expanded ? undefined : 2).map((c) => (
                <VaultCollateralIdentity
                  key={c.token}
                  pair={{ asset, marketId: position.marketId }}
                  address={c.token}
                  chainId={chainId}
                  oracle={c.oracle}
                  lltv={c.lltv}
                  fixed={isFixedLoanCollateral(market, c)}
                />
              ))}
              {!expanded && display.summary.length > 2 && (
                <span className="text-xs text-secondary">+{display.summary.length - 2} more</span>
              )}
            </div>
          )}
          {(multiple || hasGate) && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {multiple && (
                <AddressIdentity
                  address={position.userAddress}
                  chainId={chainId}
                  label="Adapter"
                />
              )}
              {hasGate && (
                <>
                  <Gate
                    label="Entry Gate"
                    address={market.enterGate}
                    chainId={chainId}
                  />
                  <Gate
                    label="Liquidator Gate"
                    address={market.liquidatorGate}
                    chainId={chainId}
                  />
                </>
              )}
            </div>
          )}
        </>
      )}
      details={
        <>
          <PositionDetails
            auxiliary={display?.auxiliary}
            position={position}
            zone={zone}
            chainId={chainId}
            asset={asset}
          />
          <MidnightTrades
            key={position.createdAt}
            position={position}
            asset={asset}
            chainId={chainId}
            zone={zone}
          />
        </>
      }
    >
      <PositionAmount
        kind="Midnight"
        chainId={chainId}
        amount={position.netCredit}
        totalAssets={totalAssets}
        asset={asset}
      />
      <TableCell className="pl-1! pr-3! text-right @4xl:pl-3! @max-xl:col-start-2 @max-xl:row-start-1 @max-xl:p-0!">
        <div className="flex flex-col items-end gap-1 @4xl:flex-row-reverse @4xl:items-center @4xl:justify-between @max-xl:flex-row-reverse @max-xl:flex-wrap @max-xl:items-baseline @max-xl:gap-x-2 @max-xl:text-xs">
          <span className="font-medium">
            {apr}
            <span className="@xl:hidden"> fixed APR</span>
          </span>
          <div className="text-xs text-secondary @4xl:text-left">
            <time
              dateTime={maturity.toISOString()}
              title={`Market maturity · ${formatDateTimeInTimeZone(maturity, zone)} · ${maturityLabel}`}
              className="whitespace-nowrap @4xl:text-sm @4xl:text-foreground"
            >
              <span className="sr-only">Market maturity </span>
              <span
                aria-hidden="true"
                className="@xl:hidden"
              >
                {remaining <= 0 ? 'Matured ' : 'Due '}
              </span>
              {formatDateInTimeZone(maturity, zone)}
            </time>
            {remaining <= 0 && <span className="ml-1 @max-xl:hidden">Matured</span>}
          </div>
        </div>
      </TableCell>
    </PositionRow>
  );
}

export function MidnightPositions({
  vaultAddress,
  chainId,
  adapters,
  asset,
  value,
  totalAssets,
}: {
  value?: bigint | null;
  totalAssets?: bigint;
  vaultAddress: Address;
  chainId: SupportedNetworks;
  adapters: Address[];
  asset: VaultAsset;
}) {
  const { results, positions, loading, markets } = useMidnightPositions(vaultAddress, chainId, adapters, asset.address);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <section
      className="@container min-w-0 overflow-hidden rounded-lg border border-border bg-surface"
      aria-label="Midnight positions"
    >
      <PositionHeading
        name="Midnight"
        chainId={chainId}
        adapters={adapters}
        asset={asset}
        value={value}
        totalAssets={totalAssets}
        saved={results.some((q) => q.isRefetchError) || markets.isRefetchError}
      />
      {results.map(
        (query, i) =>
          query.isLoadingError && (
            <div
              key={adapters[i]}
              className="border-t border-border px-4 py-3 text-sm text-secondary"
            >
              {adapters.length > 1 && getSlicedAddress(adapters[i])} –
            </div>
          ),
      )}
      {loading && <PositionSkeleton label="Loading fixed-term positions…" />}
      {positions.length > 0 ? (
        <div className="overflow-x-auto">
          <Table className="table-fixed text-sm tabular-nums @max-xl:block">
            <TableHeader className="@max-xl:hidden">
              <TableRow className="text-left text-xs text-secondary @max-xl:block">
                <PositionMarketHead />
                <PositionAmountHead kind="Midnight" />
                <TableHead className="pl-1! pr-3! text-right @4xl:pl-3!">
                  <div className="flex justify-end @4xl:justify-between">
                    <span className="hidden @4xl:inline">Maturity</span>
                    <span>Fixed APR</span>
                  </div>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="@max-xl:block">
              {positions.map((position) => (
                <MidnightRow
                  key={position.userAddress + position.marketId}
                  position={position}
                  market={markets.data?.get(position.marketId)}
                  chainId={chainId}
                  asset={asset}
                  now={now}
                  multiple={adapters.length > 1}
                  totalAssets={totalAssets}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        results.every((q) => q.isSuccess) && (
          <p className="border-t border-border px-4 py-5 text-sm text-secondary">No outstanding Midnight credit.</p>
        )
      )}
    </section>
  );
}

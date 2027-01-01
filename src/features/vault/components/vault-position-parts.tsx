import { useId, useState, type ReactNode } from 'react';
import type { Address } from 'viem';
import { ChevronRightIcon, ExternalLinkIcon, CounterClockwiseClockIcon } from '@radix-ui/react-icons';
import { LuCircleEqual } from 'react-icons/lu';
import { PiButterflyDuotone } from 'react-icons/pi';
import {
  MarketAssetIdentity,
  MarketIdentity,
  MarketIdentityFocus,
  MarketIdentityMode,
} from '@/features/markets/components/market-identity';
import OracleVendorBadge from '@/features/markets/components/oracle-vendor-badge';
import { AllocationRing } from '@/components/shared/allocation-ring';
import { TokenIcon } from '@/components/shared/token-icon';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import type { SupportedNetworks } from '@/utils/networks';
import { cn } from '@/utils/components';
import { getSlicedAddress } from '@/utils/address';
import { getExplorerURL } from '@/utils/external';
import { AddressIdentity } from '@/components/shared/address-identity';
import { TableCell, TableHead, TableRow } from '@/components/ui/table';
import { Tooltip } from '@/components/ui/tooltip';
import { formatFullTokenAmount } from '@/utils/token-amount-format';
import { formatAssetValue, percentage, percentOfAssets, type VaultAsset } from '../utils/exposure';

export function Collateral({ address, chainId }: { address: Address; chainId: SupportedNetworks }) {
  const { findToken } = useTokensQuery();
  const symbol = findToken(address, chainId)?.symbol || getSlicedAddress(address);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      <TokenIcon
        address={address}
        chainId={chainId}
        width={17}
        height={17}
        symbol={symbol}
        disableTooltip
      />
      <span
        className="truncate"
        title={symbol}
      >
        {symbol}
      </span>
    </span>
  );
}

export function PositionMarketHead() {
  return <TableHead className="w-[58%] pl-3! text-left @4xl:w-[46%]">Market</TableHead>;
}

type PositionRowProps = {
  marketId: string;
  marketLink: ReactNode;
  collateral: ReactNode | ((expanded: boolean) => ReactNode);
  details?: ReactNode;
  children: ReactNode;
};

export function PositionRow({ marketId, marketLink, collateral, details, children }: PositionRowProps) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const expandable = details != null;
  const toggle = () => setExpanded((open) => !open);
  return (
    <>
      <TableRow
        aria-expanded={expandable ? expanded : undefined}
        onClick={
          expandable
            ? (event) => {
                const { target, currentTarget } = event;
                // Radix portals also bubble through React. Keep links, oracle menus
                // and the disclosure button independent from the row click.
                if (event.defaultPrevented || !(target instanceof Element) || !currentTarget.contains(target)) return;
                if (target.closest('a,button,input,select,textarea,[role="button"]')) return;
                const selection = window.getSelection();
                if (selection?.type === 'Range' && currentTarget.contains(selection.anchorNode)) return;
                toggle();
              }
            : undefined
        }
        className={cn(
          'border-t border-border/70 @xl:[&>td]:py-2.5! @max-xl:grid @max-xl:grid-cols-[auto_1fr] @max-xl:items-center @max-xl:gap-y-1 @max-xl:px-3 @max-xl:py-2',
          expandable && 'cursor-pointer hover:bg-hovered aria-expanded:bg-hovered',
        )}
      >
        <TableCell className="pl-3! pr-1! @4xl:pr-4! @max-xl:contents">
          <div className="flex items-center gap-2 @max-xl:contents">
            <div
              className={cn(
                'flex w-[5.25rem] shrink-0 items-center gap-1 @4xl:w-24 @max-xl:col-start-1 @max-xl:row-start-1',
                !expandable && '@xl:pl-6',
              )}
            >
              {expandable && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={expanded ? detailsId : undefined}
                  aria-label={`Position details for market ${getSlicedAddress(marketId)}`}
                  className="-ml-2 inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-secondary hover:bg-foreground/5 hover:text-primary focus-visible:outline-2"
                  onClick={toggle}
                >
                  <ChevronRightIcon
                    aria-hidden="true"
                    className={`size-4 motion-safe:transition-transform ${expanded ? 'rotate-90' : ''}`}
                  />
                </button>
              )}
              {marketLink}
            </div>
            <div className="@container min-w-0 flex-1 @max-xl:col-span-2 @max-xl:row-start-2">
              {typeof collateral === 'function' ? collateral(expanded) : collateral}
            </div>
          </div>
        </TableCell>
        {children}
      </TableRow>
      {expandable && expanded && (
        <TableRow
          id={detailsId}
          className="@max-xl:block"
        >
          <TableCell
            colSpan={3}
            className="p-0! @max-xl:block"
          >
            {details}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

export function VaultCollateralIdentity({
  address,
  chainId,
  oracle,
  lltv,
  fixed = false,
  pair,
}: {
  pair?: { asset: VaultAsset; marketId: string };
  address: Address;
  chainId: SupportedNetworks;
  oracle?: Address;
  lltv?: bigint;
  fixed?: boolean;
}) {
  const { findToken } = useTokensQuery();
  const symbol = findToken(address, chainId)?.symbol || getSlicedAddress(address);
  if (pair && !fixed && lltv != null && oracle) {
    return (
      <MarketIdentity
        market={{
          uniqueKey: pair.marketId,
          loanAsset: pair.asset,
          collateralAsset: { address, symbol },
          oracleAddress: oracle,
          lltv: String(lltv),
        }}
        chainId={chainId}
        mode={MarketIdentityMode.Focused}
        focus={MarketIdentityFocus.Collateral}
        constrained
        showExplorerLink
        showLltv
        showOracle
      />
    );
  }
  return (
    <MarketAssetIdentity
      token={{ address, symbol }}
      chainId={chainId}
      lltv={lltv}
      wide
      showExplorerLink
      oracle={
        oracle &&
        (fixed ? (
          <Tooltip
            placement="right"
            content={`Fixed-price oracle · 1:1 · ${getSlicedAddress(oracle)}`}
          >
            <a
              href={getExplorerURL(oracle, chainId)}
              target="_blank"
              rel="noreferrer"
              aria-label={`View fixed-price oracle ${oracle} · 1:1`}
              className="flex size-6 items-center justify-center rounded-sm text-secondary hover:bg-hovered"
            >
              <LuCircleEqual
                size={17}
                aria-hidden="true"
              />
            </a>
          </Tooltip>
        ) : (
          <OracleVendorBadge
            oracleAddress={oracle}
            chainId={chainId}
            showBreakdown
          />
        ))
      }
    />
  );
}

export function PositionSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="rounded-lg border border-border bg-surface px-4 py-3"
    >
      <div className="flex items-center gap-2 text-sm text-secondary">
        <PiButterflyDuotone
          className="size-5 motion-safe:animate-pulse"
          aria-hidden="true"
        />
        {label}
      </div>
      {['first', 'second'].map((row) => (
        <div
          key={row}
          className="mt-3 flex items-center justify-between gap-6 border-t border-border pt-4 pb-1 motion-safe:animate-pulse"
        >
          <span className="h-4 w-32 rounded bg-hovered" />
          <span className="hidden h-4 w-24 rounded bg-hovered sm:block" />
          <span className="h-4 w-16 rounded bg-hovered" />
          <span className="h-4 w-24 rounded bg-hovered" />
        </div>
      ))}
    </div>
  );
}

export function PositionHeading({
  name,
  asset,
  value,
  totalAssets,
  chainId,
  adapters,
  saved,
}: {
  name: 'Blue' | 'Midnight';
  asset: VaultAsset;
  value?: bigint | null;
  totalAssets?: bigint;
  chainId: SupportedNetworks;
  adapters: Address[];
  saved?: boolean;
}) {
  const adapter = adapters.length === 1 ? adapters[0] : undefined;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-medium">{name}</h2>
        {value != null && value > 0n && (
          <span className="inline-flex items-center gap-1.5 text-sm tabular-nums text-secondary">
            <PositionValue
              amount={value}
              asset={asset}
              chainId={chainId}
              compact
            />
            {totalAssets ? ` · ${percentage(value, totalAssets)}` : ''}
          </span>
        )}
        {saved && (
          <Tooltip content="Showing the last confirmed data">
            <button
              type="button"
              className="cursor-help text-secondary"
              aria-label="Last confirmed data"
            >
              <CounterClockwiseClockIcon />
            </button>
          </Tooltip>
        )}
      </div>
      {adapter ? (
        <>
          <div className="hidden @xl:block">
            <AddressIdentity
              chainId={chainId}
              address={adapter}
              label="Adapter"
            />
          </div>
          <a
            className="inline-flex size-8 items-center justify-center text-secondary @xl:hidden"
            href={getExplorerURL(adapter, chainId)}
            target="_blank"
            rel="noreferrer"
            aria-label={`View ${name} adapter ${adapter}`}
          >
            <ExternalLinkIcon />
          </a>
        </>
      ) : (
        <span className="text-xs text-secondary">{adapters.length} adapters</span>
      )}
    </div>
  );
}

type PositionKind = 'Blue' | 'Midnight';

export function PositionValue({
  amount,
  asset,
  chainId,
  compact = false,
}: {
  amount: bigint;
  asset: VaultAsset;
  chainId: SupportedNetworks;
  compact?: boolean;
}) {
  const { findToken } = useTokensQuery();
  const icon = findToken(asset.address, chainId)?.img;
  return (
    <span
      className="inline-flex min-w-0 items-center justify-end gap-1.5 align-middle tabular-nums"
      title={`${formatFullTokenAmount(amount, asset.decimals)} ${asset.symbol}`}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{formatAssetValue(amount, asset.decimals, compact ? 'compact' : 'column')}</span>
      {icon ? (
        <span className="shrink-0">
          <TokenIcon
            address={asset.address}
            symbol={asset.symbol}
            chainId={chainId}
            width={compact ? 14 : 16}
            height={compact ? 14 : 16}
            disableTooltip
          />
        </span>
      ) : (
        <span className="max-w-16 truncate text-xs">{asset.symbol}</span>
      )}
    </span>
  );
}

const comparison = {
  Blue: 'Supplied amount as a percentage of current vault assets.',
  Midnight: 'Amount due to the vault at maturity after fees, divided by current vault assets. Its value today can differ.',
};
const midnightAmountLabel = 'Due to vault at maturity';

export function PositionAmountHead({ kind }: { kind: PositionKind }) {
  return (
    <TableHead className="w-[26%] pl-1! pr-2! text-right @4xl:w-[30%]">
      <div className="flex items-center justify-end @4xl:flex-row-reverse">
        <Tooltip content={comparison[kind]}>
          <button
            type="button"
            className="hidden flex-1 cursor-help text-right underline decoration-dotted underline-offset-4 @4xl:block"
          >
            % of vault
          </button>
        </Tooltip>
        <div className="@4xl:w-[65%]">
          {kind === 'Midnight' ? (
            <Tooltip content="Total owed to the vault after fees, including the amount invested. Repayment may be late or incomplete.">
              <button
                type="button"
                className="cursor-help underline decoration-dotted underline-offset-4"
              >
                {midnightAmountLabel}
              </button>
            </Tooltip>
          ) : (
            'Supplied'
          )}
        </div>
      </div>
    </TableHead>
  );
}

export function PositionAmount({
  kind,
  chainId,
  amount,
  totalAssets,
  asset,
  estimated = false,
}: {
  kind: PositionKind;
  chainId: SupportedNetworks;
  amount: bigint | null;
  totalAssets?: bigint;
  asset: VaultAsset;
  estimated?: boolean;
}) {
  const percent = percentOfAssets(amount, totalAssets);
  const ratio = percentage(amount, totalAssets);
  const estimate = estimated ? '≈ ' : '';
  return (
    <TableCell className="text-right tabular-nums pl-1! pr-2! @max-xl:col-span-2 @max-xl:row-start-3 @max-xl:p-0!">
      <div className="flex min-w-0 items-center justify-between gap-y-0.5 @4xl:flex-row-reverse @xl:@max-4xl:flex-col-reverse @xl:@max-4xl:items-end">
        <div className="text-xs text-secondary @4xl:flex-1 @4xl:text-sm @4xl:text-foreground">
          {percent != null ? (
            <Tooltip content={comparison[kind]}>
              <span
                role="img"
                className="inline-flex min-h-6 items-center gap-1.5 align-middle @max-4xl:flex-row-reverse"
                aria-label={`${estimate}${ratio} of current vault assets`}
              >
                <span>
                  {estimate}
                  {ratio}
                  <span className="@4xl:hidden"> of vault</span>
                </span>
                <AllocationRing
                  percentage={percent}
                  strokeLinecap="butt"
                />
              </span>
            </Tooltip>
          ) : (
            '-'
          )}
        </div>
        <div className="min-w-0 font-medium @4xl:w-[65%]">
          {kind === 'Midnight' && <span className="block text-xs text-secondary @xl:hidden">{midnightAmountLabel}</span>}
          {amount != null ? (
            <span className="inline-flex max-w-full items-center gap-1 align-middle">
              {estimated && <span title="Estimated from the recorded allocation">≈</span>}
              <PositionValue
                amount={amount}
                asset={asset}
                chainId={chainId}
              />
            </span>
          ) : (
            '-'
          )}
        </div>
      </div>
    </TableCell>
  );
}

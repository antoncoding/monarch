'use client';

import { useState } from 'react';
import { ExternalLinkIcon } from '@radix-ui/react-icons';
import type { Address, Hex } from 'viem';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { VaultActivityScope, VaultEvent } from '@/data-sources/monarch-api/vault-activity';
import type { MidnightPosition } from '@/data-sources/morpho-api/midnight';
import type { VaultOverviewAdapter } from '@/data-sources/morpho-api/vault-overview';
import { MarketIdBadge } from '@/features/markets/components/market-id-badge';
import { useResolvedTimeZone } from '@/hooks/useResolvedTimeZone';
import { getSlicedAddress } from '@/utils/address';
import { getExplorerTxURL, getExplorerURL } from '@/utils/external';
import type { SupportedNetworks } from '@/utils/networks';
import { formatDateInTimeZone, formatDateTimeInTimeZone, formatTimeInTimeZone } from '@/utils/timezone';
import { useMidnightTrades, useVaultActivity } from '../hooks/use-vault-activity';
import { adapterKind, type VaultAsset } from '../utils/exposure';
import { Collateral, PositionValue } from './vault-position-parts';

type Context = { chainId: SupportedNetworks; vault: Address; asset: VaultAsset; adapters?: VaultOverviewAdapter[] };

function AccountLink({ address, chainId }: { address: Address; chainId: SupportedNetworks }) {
  return (
    <a
      href={getExplorerURL(address, chainId)}
      target="_blank"
      rel="noreferrer"
      title={address}
      className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-secondary no-underline hover:text-primary"
    >
      {getSlicedAddress(address)}{' '}
      <ExternalLinkIcon
        aria-hidden="true"
        className="size-3"
      />
    </a>
  );
}

function TransactionTime({ timestamp, hash, chainId, zone }: { timestamp: number; hash: Hex; chainId: SupportedNetworks; zone: string }) {
  const date = new Date(timestamp * 1000);
  const exact = formatDateTimeInTimeZone(date, zone);
  return (
    <a
      href={getExplorerTxURL(hash, chainId)}
      title={`${exact} · ${hash}`}
      aria-label={`View transaction ${hash} at ${exact}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 no-underline hover:text-primary"
    >
      <time
        dateTime={date.toISOString()}
        className="flex flex-col items-start tabular-nums @3xl:flex-row @3xl:items-baseline @3xl:gap-2"
      >
        <span>{formatDateInTimeZone(date, zone)}</span>
        <span className="text-xs text-secondary">{formatTimeInTimeZone(date, zone, 'minute')}</span>
      </time>
      <ExternalLinkIcon
        aria-hidden="true"
        className="size-3 shrink-0 text-secondary"
      />
    </a>
  );
}

type HistoryControlsProps = {
  page: number;
  previous: () => void;
  next?: () => void;
  events: { data?: { incomplete: boolean }; isError: boolean; isFetching: boolean; refetch: () => unknown };
};
function HistoryControls({ page, previous, next, events }: HistoryControlsProps) {
  const retry = events.isError || events.data?.incomplete;
  if (page === 1 && !next && !retry) return null;
  return (
    <div className="flex items-center justify-end gap-3 border-t border-border px-3 py-2 text-xs text-secondary">
      {retry && (
        <Button
          variant="ghost"
          size="sm"
          disabled={events.isFetching}
          onClick={() => void events.refetch()}
        >
          Retry
        </Button>
      )}
      {(page > 1 || next) && (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={previous}
            disabled={page === 1}
          >
            Previous
          </Button>
          <span>Page {page}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={next}
            disabled={!next}
          >
            Next
          </Button>
        </>
      )}
    </div>
  );
}

function ActivitySkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="grid gap-3 px-4 py-3 motion-safe:animate-pulse"
    >
      <div className="h-5 rounded bg-foreground/5" />
      <div className="h-5 rounded bg-foreground/5" />
    </div>
  );
}

export function MidnightTrades({
  position,
  asset,
  chainId,
  zone,
}: {
  position: MidnightPosition;
  asset: VaultAsset;
  chainId: SupportedNetworks;
  zone: string;
}) {
  const history = useMidnightTrades(position);
  const rows = history.events.data?.rows;
  const confirmed = rows?.every((r) => history.borrowers?.includes(r.id));
  return (
    <div className="border-t border-border/80 bg-hovered/40">
      {history.events.isLoading ? (
        <ActivitySkeleton label="Loading lending trades" />
      ) : rows?.length ? (
        <Table
          aria-label="Lending trades"
          className="table-fixed text-left text-xs @lg:text-sm @max-xs:block"
        >
          <TableHeader className="@max-xs:hidden">
            <TableRow className="text-xs text-secondary">
              <TableHead className="w-[35%] pl-3! pr-1! @lg:pl-4!">Trade date</TableHead>
              <TableHead className="w-[32%] px-1!">{confirmed ? 'Borrower' : 'Counterparty'}</TableHead>
              <TableHead className="pr-3! pl-1! text-right @lg:pr-4!">Lent</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="table-body-compact @max-xs:block">
            {rows.map((row) => (
              <TableRow
                key={row.id}
                className="border-t border-border/60 @max-xs:grid @max-xs:grid-cols-2 @max-xs:gap-y-1 @max-xs:px-3 @max-xs:py-2 @max-xs:[&>td]:p-0!"
              >
                <TableCell className="pr-1! pl-3! @lg:pl-4! @max-xs:col-start-1 @max-xs:row-start-2">
                  <TransactionTime
                    timestamp={row.timestamp}
                    hash={row.hash}
                    chainId={chainId}
                    zone={zone}
                  />
                </TableCell>
                <TableCell className="px-1! @max-xs:col-span-2 @max-xs:row-start-1">
                  <span className="@xs:hidden">{confirmed ? 'Borrower' : 'Counterparty'} </span>
                  <AccountLink
                    address={row.counterparty}
                    chainId={chainId}
                  />
                  {!confirmed && history.borrowers?.includes(row.id) && <div className="text-xs text-secondary">Borrower</div>}
                </TableCell>
                <TableCell className="pr-3! pl-1! text-right @lg:pr-4!">
                  <span className="block text-secondary @xs:hidden">Lent</span>
                  <PositionValue
                    amount={row.amount}
                    asset={asset}
                    chainId={chainId}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        rows && <p className="px-4 py-3 text-sm text-secondary">No lending trades since this position opened.</p>
      )}
      <HistoryControls {...history} />
    </div>
  );
}

function EventTarget({ row, chainId, adapters }: Pick<Context, 'chainId' | 'adapters'> & { row: VaultEvent }) {
  if (!row.adapter)
    return (
      <AccountLink
        chainId={chainId}
        address={row.account}
      />
    );
  const adapter = adapters?.find((a) => a.address === row.adapter);
  const matches = adapter?.markets.filter((m) => m.capId && row.capIds?.includes(m.capId));
  const market = matches?.length === 1 ? matches[0] : undefined;
  const kind = adapter && adapterKind(adapter);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {kind && kind !== 'Other adapters' && <span>{kind}</span>}
      {kind === 'Blue' && market ? (
        <>
          {market.collateralAddress && (
            <Collateral
              address={market.collateralAddress}
              chainId={chainId}
            />
          )}
          <MarketIdBadge
            marketId={market.marketId}
            chainId={chainId}
          />
        </>
      ) : (
        <AccountLink
          chainId={chainId}
          address={row.adapter}
        />
      )}
    </div>
  );
}

function EventTable({ scope, chainId, vault, asset, adapters, adapter }: Context & { scope: VaultActivityScope; adapter?: Address }) {
  const zone = useResolvedTimeZone();
  const history = useVaultActivity(scope, chainId, vault, adapter);
  const rows = history.events.data?.rows;
  const allocations = scope === 'allocations';
  return (
    <>
      {history.events.isLoading ? (
        <ActivitySkeleton label="Loading vault activity" />
      ) : rows?.length ? (
        <Table
          aria-label={allocations ? 'Allocation history' : 'Deposits and withdrawals'}
          className="text-left text-sm @max-xl:block"
        >
          <TableHeader className="@max-xl:hidden">
            <TableRow className="text-xs text-secondary">
              <TableHead className="pl-4!">Transaction</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>{allocations ? 'Adapter / market' : 'Account'}</TableHead>
              {allocations && <TableHead className="@max-4xl:hidden">Caller</TableHead>}
              <TableHead className="pr-4! text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="table-body-compact @max-xl:block">
            {rows.map((row) => (
              <TableRow
                key={row.id}
                className="border-t border-border/70 @max-xl:grid @max-xl:grid-cols-[minmax(0,1fr)_auto] @max-xl:items-center @max-xl:gap-x-2 @max-xl:gap-y-1 @max-xl:px-3 @max-xl:py-3 @max-xl:[&>td]:p-0!"
              >
                <TableCell className="pl-4! text-secondary @max-xl:col-start-2 @max-xl:row-start-2 @max-xl:text-right @max-xl:text-xs">
                  <TransactionTime
                    timestamp={row.timestamp}
                    hash={row.txHash}
                    zone={zone}
                    chainId={chainId}
                  />
                </TableCell>
                <TableCell className="font-medium @max-xl:col-start-1 @max-xl:row-start-1">{row.action}</TableCell>
                <TableCell className="@max-xl:col-start-1 @max-xl:row-start-2">
                  <EventTarget
                    row={row}
                    adapters={adapters}
                    chainId={chainId}
                  />
                </TableCell>
                {allocations && (
                  <TableCell className="@max-4xl:hidden">
                    <AccountLink
                      address={row.account}
                      chainId={chainId}
                    />
                  </TableCell>
                )}
                <TableCell className="pr-4! text-right @max-xl:col-start-2 @max-xl:row-start-1">
                  <PositionValue
                    amount={row.assets}
                    asset={asset}
                    chainId={chainId}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        rows && (
          <p className="border-t border-border px-4 py-6 text-sm text-secondary">
            {allocations ? 'No allocation events for this selection.' : 'No deposits or withdrawals.'}
          </p>
        )
      )}
      <HistoryControls {...history} />
    </>
  );
}

export function VaultActivity(props: Context) {
  const [scope, setScope] = useState<VaultActivityScope>('allocations');
  const [selected, setSelected] = useState('all');
  const adapter = scope === 'allocations' ? props.adapters?.find((a) => a.address === selected)?.address : undefined;
  return (
    <section className="@container min-w-0 rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 @xl:px-4">
        <div
          className="inline-flex gap-1 rounded-md bg-hovered p-1"
          role="group"
          aria-label="Vault activity"
        >
          {(['allocations', 'flows'] as const).map((mode) => (
            <Button
              key={mode}
              variant="ghost"
              size="sm"
              className={mode === scope ? 'bg-surface px-2 shadow-sm hover:bg-surface' : 'px-2 text-secondary'}
              aria-pressed={scope === mode}
              onClick={() => setScope(mode)}
            >
              {mode === 'allocations' ? 'Allocations' : 'Deposits & withdrawals'}
            </Button>
          ))}
        </div>
        {scope === 'allocations' && Boolean(props.adapters?.length) && (
          <Select
            value={adapter ?? 'all'}
            onValueChange={setSelected}
          >
            <SelectTrigger
              aria-label="Filter by adapter"
              className="h-8 w-auto max-w-full gap-3 text-xs text-foreground"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All adapters</SelectItem>
              {props.adapters?.map((a) => (
                <SelectItem
                  key={a.address}
                  value={a.address}
                >
                  {adapterKind(a) === 'Other adapters' ? 'Adapter' : adapterKind(a)} · {getSlicedAddress(a.address)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <EventTable
        key={`${scope}-${adapter ?? 'all'}`}
        scope={scope}
        adapter={adapter}
        {...props}
      />
    </section>
  );
}

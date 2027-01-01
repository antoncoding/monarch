'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  CheckCircledIcon,
  ChevronDownIcon,
  ClockIcon,
  CodeIcon,
  ExternalLinkIcon,
  InfoCircledIcon,
  LockClosedIcon,
} from '@radix-ui/react-icons';
import { AddressIdentity } from '@/components/shared/address-identity';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { VaultGovernanceData, VaultPendingAction, VaultTimelock } from '@/data-sources/morpho-api/vault-governance';
import type { VaultOverviewAdapter } from '@/data-sources/morpho-api/vault-overview';
import { useResolvedTimeZone } from '@/hooks/useResolvedTimeZone';
import type { VaultV2Data } from '@/hooks/useVaultV2Data';
import { getExplorerTxURL } from '@/utils/external';
import type { SupportedNetworks } from '@/utils/networks';
import { formatDateTimeInTimeZone } from '@/utils/timezone';
import type { VaultAsset } from '../utils/exposure';
import { pendingBatches, type PendingBatch } from '../utils/pending-changes';
import { durationLabel, timelockGroups, type TimelockStatus } from '../utils/timelocks';
import { PendingLimit, adapterLabel, groupLimits } from './pending-limit';
import { VaultRoles } from './vault-roles';

type GovernanceProps = {
  chainId: SupportedNetworks;
  configuration?: VaultGovernanceData;
  pending?: VaultPendingAction[];
  loading: boolean;
  loadingTimelocks: boolean;
  asset?: VaultAsset;
  data?: VaultV2Data | null;
  adapters?: VaultOverviewAdapter[];
};

function TimelockValue({ status }: { status: TimelockStatus }) {
  if (typeof status === 'bigint') {
    return <span className={status === 0n ? 'text-secondary' : 'font-medium'}>{durationLabel(status)}</span>;
  }
  const abdicated = status === 'abdicated';
  const label = abdicated ? 'Abdicated' : 'How timelock reductions work';
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="-my-1 inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-end rounded-full text-secondary hover:text-foreground focus-visible:outline-2"
        >
          {abdicated ? (
            <Badge className="gap-1 whitespace-nowrap rounded-full bg-foreground/[0.07] px-2.5 py-1 text-secondary hover:bg-foreground/10 dark:bg-foreground/10 dark:text-secondary dark:hover:bg-foreground/15">
              <LockClosedIcon
                aria-hidden="true"
                className="size-3.5"
              />
              Abdicated
            </Badge>
          ) : (
            <InfoCircledIcon
              aria-hidden="true"
              className="size-4"
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        align="end"
        className="max-w-[calc(100vw-2rem)] p-3 text-sm text-foreground"
      >
        {abdicated
          ? 'The vault has permanently given up this permission.'
          : 'The current delay still applies when shortening a timelock. Reducing a 7-day delay to 3 days takes 7 days.'}
      </PopoverContent>
    </Popover>
  );
}

function Timelocks({ locks }: { locks: VaultTimelock[] }) {
  const [contractNames, setContractNames] = useState(false);
  const groups = timelockGroups(locks);
  return (
    <div className="@container">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">Timelocks</h2>
        <Button
          size="sm"
          variant={contractNames ? 'surface' : 'ghost'}
          className="-mr-1.5 gap-1.5 text-secondary hover:text-foreground"
          title="Show exact contract function names"
          aria-pressed={contractNames}
          onClick={() => setContractNames(!contractNames)}
        >
          <CodeIcon /> ABI names
        </Button>
      </div>
      <Table
        aria-label="Timelocks"
        className="table-fixed text-left text-sm @2xl:text-base"
      >
        <TableHeader>
          <TableRow className="text-xs text-secondary">
            <TableHead
              scope="col"
              className="px-0! py-2!"
            >
              Function
            </TableHead>
            <TableHead
              scope="col"
              className="w-26 px-0! py-2! text-right @md:w-1/3"
            >
              Status
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map(({ label, detail, functions, status }) => (
            <TableRow
              key={functions[0]}
              className="border-t border-border/70"
            >
              <TableHead
                scope="row"
                className="py-2.5 pr-2 text-left [overflow-wrap:anywhere]"
              >
                {contractNames ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs">
                    {functions.map((name) => (
                      <code
                        key={name}
                        className="select-all text-xs!"
                      >
                        {name.split(/(?=[A-Z])/).map((word, index) => (
                          <Fragment key={index}>
                            {index > 0 && <wbr />}
                            {word}
                          </Fragment>
                        ))}
                      </code>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5 @md:flex-row @md:flex-wrap @md:items-baseline @md:gap-x-3">
                    <span>{label}</span>
                    {detail && <span className="text-xs text-secondary text-pretty @md:text-sm">{detail}</span>}
                  </div>
                )}
              </TableHead>
              <TableCell className="px-0! py-2! text-right tabular-nums [overflow-wrap:anywhere]">
                <TimelockValue status={status} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Proposal({
  batch,
  chainId,
  asset,
  adapters,
  data,
  now,
}: Pick<GovernanceProps, 'chainId' | 'asset' | 'adapters' | 'data'> & { batch: PendingBatch; now: number }) {
  const zone = useResolvedTimeZone();
  const date = new Date(batch.executableAt * 1000);
  const ready = date.getTime() <= now;
  const timeText = formatDateTimeInTimeZone(date, zone);
  const limits = groupLimits(batch.changes.filter((change) => change.kind === 'limit'));
  const settings = batch.changes.filter((change) => change.kind === 'setting');
  return (
    <article className="border-t border-border py-4 first:border-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
        <time
          className="inline-flex items-center gap-1.5"
          dateTime={date.toISOString()}
          title={timeText}
        >
          {ready ? <CheckCircledIcon /> : <ClockIcon />}
          {ready ? 'Timelock elapsed' : `Earliest execution · ${timeText}`}
        </time>
        <a
          href={getExplorerTxURL(batch.hash, chainId)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 hover:underline"
        >
          Transaction <ExternalLinkIcon />
        </a>
      </div>
      {limits.map(([heading, items]) => (
        <div
          key={heading}
          className="mt-4"
        >
          <h3 className="text-base font-medium">{heading}</h3>
          <div className="divide-y divide-border">
            {items.map(({ change, target }, index) => (
              <PendingLimit
                target={target}
                key={`${change.idData}-${index}`}
                change={change}
                asset={asset}
                chainId={chainId}
                adapters={adapters}
                caps={data?.capsData}
              />
            ))}
          </div>
        </div>
      ))}
      {settings.map((change, index) => (
        <div
          key={`${change.label}-${index}`}
          className="mt-3 flex flex-wrap items-center justify-between gap-2"
        >
          <div>
            <h3 className="text-base font-medium">{change.label}</h3>
            {change.account && (
              <div className="mt-1">
                <AddressIdentity
                  address={change.account}
                  chainId={chainId}
                  label={
                    adapters?.some((a) => a.address === change.account?.toLowerCase()) ? adapterLabel(change.account, adapters) : undefined
                  }
                />
              </div>
            )}
          </div>
          {change.after && (
            <div className="text-base font-medium tabular-nums">
              {change.before && <span className="text-secondary">{change.before} → </span>}
              {change.after}
            </div>
          )}
        </div>
      ))}
      {batch.unparsed > 0 && (
        <p className="mt-2 text-sm text-secondary">
          {batch.unparsed} unspecified {batch.unparsed === 1 ? 'action' : 'actions'}
        </p>
      )}
    </article>
  );
}

function PendingChanges(props: GovernanceProps) {
  const { pending, configuration } = props;
  const batches = useMemo(() => pendingBatches(pending ?? [], configuration), [pending, configuration]);
  const [now, setNow] = useState(Date.now);
  // Only the time label changes. No background polling of governance data.
  const next = batches.find((batch) => batch.executableAt * 1000 > now)?.executableAt;
  useEffect(() => {
    if (next === undefined) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, next * 1000 - Date.now())));
    return () => window.clearTimeout(timer);
  }, [next, now]);
  const known = batches.filter((b) => b.changes.length);
  const other = batches.filter((b) => !b.changes.length);
  const count = other.reduce((sum, b) => sum + b.unparsed, 0);
  return (
    <section className="min-w-0 rounded-lg border border-border bg-surface px-4 py-5 sm:px-6">
      <h2 className="mb-2 text-lg font-medium">Pending changes</h2>
      <div>
        {known.map((batch) => (
          <Proposal
            key={`${batch.hash}-${batch.executableAt}`}
            {...props}
            batch={batch}
            now={now}
          />
        ))}
        {other.length > 0 && (
          <details className="group/more border-t border-border pt-3 first:border-none first:pt-0">
            <summary className="flex cursor-pointer list-none items-center justify-between text-sm text-secondary [&::-webkit-details-marker]:hidden">
              {count} {count === 1 ? 'action' : 'actions'} without parameters
              <ChevronDownIcon className="group-open/more:rotate-180" />
            </summary>
            <div className="mt-4">
              {other.map((batch) => (
                <Proposal
                  key={`${batch.hash}-${batch.executableAt}`}
                  {...props}
                  batch={batch}
                  now={now}
                />
              ))}
            </div>
          </details>
        )}
      </div>
    </section>
  );
}

export function VaultGovernance(props: GovernanceProps) {
  const { pending, loading, configuration, loadingTimelocks, data, chainId } = props;
  const anyPending = Boolean(pending?.length);
  const locks = configuration?.timelocks ?? [];
  return (
    <div className={anyPending ? 'grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(22rem,1fr)]' : 'space-y-4'}>
      {anyPending && <PendingChanges {...props} />}
      {(loadingTimelocks || locks.length > 0 || data) && (
        <section className="min-w-0 rounded-lg border border-border bg-surface px-4 pt-4 sm:px-6">
          {loadingTimelocks ? (
            <div
              role="status"
              aria-label="Loading timelocks"
              className="mb-4 h-24 rounded bg-hovered motion-safe:animate-pulse"
            />
          ) : (
            locks.length > 0 && <Timelocks locks={locks} />
          )}
          <VaultRoles
            data={data}
            chainId={chainId}
          />
        </section>
      )}
      {loading && !anyPending ? (
        <div
          role="status"
          aria-label="Loading pending changes"
          className="h-5 w-40 rounded bg-hovered motion-safe:animate-pulse"
        />
      ) : (
        pending?.length === 0 && (
          <div className="flex items-center gap-2 text-sm text-secondary">
            <CheckCircledIcon />
            No pending changes
          </div>
        )
      )}
    </div>
  );
}

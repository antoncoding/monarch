'use client';

import { useState } from 'react';
import { MarketIdentity, MarketIdentityFocus, MarketIdentityMode } from '@/features/markets/components/market-identity';
import { MarketIdBadge } from '@/features/markets/components/market-id-badge';
import type { Address } from 'viem';
import { AddressIdentity } from '@/components/shared/address-identity';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { VaultOverviewAdapter } from '@/data-sources/morpho-api/vault-overview';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useVaultAllocations, useVaultMarketShells } from '@/hooks/useVaultAllocations';
import { useAppSettings } from '@/stores/useAppSettings';
import type { Market } from '@/utils/types';
import { getMarketIdentityKey } from '@/utils/market-identity';
import type { SupportedNetworks } from '@/utils/networks';
import { formatRateAsPercentage, toDisplayRateFromApy } from '@/utils/rateMath';
import { adapterKind, allocationMix, formatAssets, type VaultAsset } from '../utils/exposure';
import { MidnightPositions } from './midnight-positions';
import {
  VaultCollateralIdentity,
  PositionHeading,
  PositionMarketHead,
  PositionRow,
  PositionAmount,
  PositionAmountHead,
  PositionSkeleton,
} from './vault-position-parts';
import { VaultMarketAllocationsTable } from './vault-market-allocations-table';

type PositionProps = {
  chainId: SupportedNetworks;
  vaultAddress: Address;
  asset?: VaultAsset;
  totalAssets?: bigint;
  adapters?: VaultOverviewAdapter[];
  idle?: bigint;
  loading: boolean;
};

function BluePositions({
  adapter,
  chainId,
  asset,
  totalAssets,
  allocations,
  showValue,
}: {
  showValue: boolean;
  adapter: VaultOverviewAdapter;
  chainId: SupportedNetworks;
  asset: VaultAsset;
  totalAssets?: bigint;
  allocations?: Map<string, Market>;
}) {
  const [expanded, setExpanded] = useState(false);
  const { short } = useRateLabel();
  const { isAprDisplay } = useAppSettings();

  const markets = adapter.markets
    .filter((row) => row.supplyAssets !== 0n)
    .sort((a, b) => Number((b.supplyAssets ?? 0n) - (a.supplyAssets ?? 0n)));
  const visible = expanded ? markets : markets.slice(0, 6);
  return (
    <section
      className="@container min-w-0 rounded-lg border border-border bg-surface"
      aria-label="Blue positions"
    >
      <PositionHeading
        name="Blue"
        chainId={chainId}
        asset={asset}
        totalAssets={totalAssets}
        value={showValue ? adapter.realAssets : undefined}
        adapters={[adapter.address]}
      />
      {markets.length ? (
        <div className="overflow-x-auto">
          <Table className="table-fixed text-sm tabular-nums @max-xl:block">
            <TableHeader className="@max-xl:hidden">
              <TableRow className="text-left text-xs text-secondary @max-xl:block">
                <PositionMarketHead />
                <PositionAmountHead kind="Blue" />
                <TableHead className="pr-3! pl-1! text-right">Supply {short}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="@max-xl:block">
              {visible.map((row) => {
                const market = allocations?.get(getMarketIdentityKey(chainId, row.marketId));
                const rate = market?.state.supplyApy;
                const rateLabel =
                  rate == null || !Number.isFinite(rate) ? '-' : formatRateAsPercentage(toDisplayRateFromApy(rate, isAprDisplay));
                return (
                  <PositionRow
                    key={row.marketId}
                    marketId={row.marketId}
                    marketLink={
                      <MarketIdBadge
                        marketId={row.marketId}
                        chainId={chainId}
                      />
                    }
                    collateral={
                      market ? (
                        <MarketIdentity
                          market={market}
                          chainId={chainId}
                          focus={MarketIdentityFocus.Collateral}
                          mode={MarketIdentityMode.Focused}
                          constrained
                          showExplorerLink
                          showLltv
                          showOracle
                        />
                      ) : row.collateralAddress ? (
                        <VaultCollateralIdentity
                          address={row.collateralAddress}
                          pair={{ asset, marketId: row.marketId }}
                          chainId={chainId}
                          lltv={row.lltv}
                          oracle={row.oracleAddress}
                        />
                      ) : null
                    }
                  >
                    <PositionAmount
                      kind="Blue"
                      chainId={chainId}
                      amount={row.supplyAssets}
                      estimated={row.isEstimated}
                      totalAssets={totalAssets}
                      asset={asset}
                    />
                    <TableCell className="pl-1! pr-3! text-right font-medium @max-xl:col-start-2 @max-xl:row-start-1 @max-xl:p-0! @max-xl:text-xs">
                      {rateLabel}
                      <span className="@xl:hidden"> supply {short}</span>
                    </TableCell>
                  </PositionRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="border-t border-border p-4 text-sm text-secondary">{adapter.realAssets === 0n ? 'No supplied Blue markets.' : '-'}</p>
      )}
      {markets.length > 6 && (
        <div className="border-t border-border px-3 py-1.5">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show fewer' : `Show all ${markets.length} markets`}
          </Button>
        </div>
      )}
    </section>
  );
}

export function VaultPositions({ chainId, vaultAddress, asset, adapters, totalAssets, idle, loading }: PositionProps) {
  const blue = useVaultAllocations({ vaultAddress, chainId, enabled: !loading && !adapters });
  const marketIds = Array.from(
    new Set(
      adapters?.flatMap((a) =>
        adapterKind(a) === 'Blue' ? a.markets.filter((row) => row.supplyAssets !== 0n).map((row) => row.marketId) : [],
      ),
    ),
  );
  const quotes = useVaultMarketShells(vaultAddress, chainId, marketIds);

  if (loading) return <PositionSkeleton label="Loading vault positions…" />;
  if (!asset) return <p className="px-4 text-secondary">-</p>;
  if (!adapters) {
    if (blue.loading) return <PositionSkeleton label="Loading positions…" />;
    return (
      <section className="overflow-x-auto rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-2 text-base font-medium">Blue</h2>
        {blue.marketAllocations.length > 0 && !blue.error ? (
          <VaultMarketAllocationsTable
            chainId={chainId}
            marketAllocations={blue.marketAllocations}
            totalAssets={totalAssets}
            showIdle={false}
          />
        ) : (
          '-'
        )}
      </section>
    );
  }
  const mix = allocationMix(adapters, idle);
  const showValue = mix.filter(({ value }) => value !== 0n).length > 1;
  const blueAdapters = adapters.filter((a) => adapterKind(a) === 'Blue');
  const midnight = adapters.filter((a) => adapterKind(a) === 'Midnight').map((a) => a.address);
  return (
    <div className="space-y-4">
      {midnight.length > 0 && (
        <MidnightPositions
          vaultAddress={vaultAddress}
          chainId={chainId}
          adapters={midnight}
          totalAssets={totalAssets}
          value={showValue ? mix.find(({ kind }) => kind === 'Midnight')?.value : undefined}
          asset={asset}
        />
      )}
      {blueAdapters.map((a) => (
        <BluePositions
          key={a.address}
          adapter={a}
          chainId={chainId}
          asset={asset}
          totalAssets={totalAssets}
          showValue={showValue || blueAdapters.length > 1}
          allocations={quotes.data}
        />
      ))}
      {adapters
        .filter((a) => adapterKind(a) === 'Other adapters')
        .map((a) => (
          <div
            key={a.address}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4 text-sm"
          >
            <AddressIdentity
              address={a.address}
              chainId={chainId}
              label="Vault adapter"
            />
            <span className="tabular-nums">{formatAssets(a.realAssets, asset)}</span>
          </div>
        ))}
      {!adapters.length && (
        <p className="rounded-lg border border-border bg-surface p-6 text-center text-sm text-secondary">
          No adapters linked to this vault.
        </p>
      )}
    </div>
  );
}

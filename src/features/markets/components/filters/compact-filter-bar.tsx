'use client';

import { startTransition, useEffect, useMemo, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { ChevronDownIcon, Cross2Icon, MagnifyingGlassIcon, MixerHorizontalIcon, StarFilledIcon, StarIcon } from '@radix-ui/react-icons';
import { Button } from '@/components/ui/button';
import { ModalHeader } from '@/components/common/Modal';
import { Popover, PopoverContent, PopoverPortal, PopoverTrigger } from '@/components/ui/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GoAlert, GoShield, GoShieldCheck } from 'react-icons/go';
import { AdvancedMarketFilters, useAdvancedMarketFilters } from '@/features/positions/components/markets-filter-compact';
import { useAppSettings } from '@/stores/useAppSettings';
import { MARKET_DISCOVERY_CATEGORY_META } from '@/features/markets/market-discovery';
import { getMarketFilterAssetSelectionKey, type MarketFilterAsset } from '@/features/markets/market-filter-selection';
import { useMarketFilterPreferences } from '@/stores/useMarketFilterPreferences';
import { useMarketsFilters } from '@/stores/useMarketsFilters';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { networks } from '@/utils/networks';
import { OracleVendorIcons, PriceFeedVendors } from '@/utils/oracle';
import { toChainAssetKey } from '@/utils/chain-asset-key';
import { createCollateralFilter, createLoanAssetFilter } from '@/utils/marketFilters';
import { cn } from '@/utils/components';
import type { Market } from '@/utils/types';
import DiscoveryFilter from './discovery-filter';

type FilterProps = {
  assetCandidates: Market[];
  loanAssetItems: MarketFilterAsset[];
  collateralItems: MarketFilterAsset[];
  loading: boolean;
  resultCount: number;
};

type Option = {
  id: string;
  label: string;
  icon?: ReactNode;
  count?: number;
  selected: boolean;
  toggle: () => void;
};

const toggle = <T,>(items: T[], value: T) => (items.includes(value) ? items.filter((item) => item !== value) : [...items, value]);

function assetOptions(
  items: MarketFilterAsset[],
  markets: Market[],
  side: 'loanAsset' | 'collateralAsset',
  selected: string[],
  setSelected: (values: string[]) => void,
) {
  const counts = new Map<string, number>();
  for (const market of markets) {
    const key = toChainAssetKey(market[side].address, market.morphoBlue.chain.id);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const options = new Map<string, Option>();
  for (const item of items) {
    const id = getMarketFilterAssetSelectionKey(item);
    if (!id || options.has(id)) continue;
    const count = id.split('|').reduce((sum, key) => sum + (counts.get(key) ?? 0), 0);
    const active = selected.includes(id);
    if (!count && !active) continue;
    options.set(id, {
      id,
      label: item.symbol,
      count,
      selected: active,
      icon: item.img ? (
        <Image
          src={item.img}
          alt=""
          width={16}
          height={16}
          unoptimized
        />
      ) : (
        <span className="w-4 text-center text-secondary">?</span>
      ),
      toggle: () => setSelected(toggle(selected, id)),
    });
  }
  // Persisted selections can outlive registry entries. Keep them removable while metadata loads.
  for (const id of selected) {
    if (!options.has(id))
      options.set(id, {
        id,
        label: `${id.slice(0, 6)}…${id.split('-')[0].slice(-4)}`,
        selected: true,
        toggle: () => setSelected(toggle(selected, id)),
      });
  }
  return [...options.values()].sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label));
}

// Each column shows seven rows. Paint two screens immediately, then let React
// fill in the rest without blocking the opening click or an incoming search.
const INITIAL_OPTIONS = 14;

function Options({
  title,
  options,
  clear,
  query = '',
  onPick,
  radio = false,
  loading = false,
}: {
  title: string;
  options: Option[];
  clear: () => void;
  query?: string;
  onPick?: () => void;
  radio?: boolean;
  loading?: boolean;
}) {
  const [ready, setReady] = useState(false);
  const needle = query.trim().toLowerCase();
  const matches = needle ? options.filter((item) => item.label.toLowerCase().includes(needle)) : options;
  const defer = !ready && !needle && options.length > INITIAL_OPTIONS;
  useEffect(() => {
    if (!defer) return;
    const frame = requestAnimationFrame(() => startTransition(() => setReady(true)));
    return () => cancelAnimationFrame(frame);
  }, [defer]);
  const visible = defer ? matches.slice(0, INITIAL_OPTIONS) : matches;
  return (
    <fieldset className="min-w-0 flex-1">
      <legend className="sr-only">{title}</legend>
      <div className="flex h-7 items-center justify-between px-2 text-xs text-secondary">
        <span className="monarch-section-label">{title}</span>
        <button
          type="button"
          aria-label={`Clear ${title}`}
          onClick={clear}
          disabled={!options.some((o) => o.selected)}
          className="monarch-quiet-action -mr-1.5 px-1.5 py-1 disabled:invisible"
        >
          Clear
        </button>
      </div>
      <div className="custom-scrollbar max-h-[15.75rem] overflow-y-auto">
        {visible.map(({ id, label, icon, count, selected, toggle: choose }) => (
          <label
            key={id}
            className={cn(
              'flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] has-focus-visible:ring-inset has-focus-visible:ring-1 has-focus-visible:ring-ring motion-safe:transition-colors motion-safe:duration-100',
              selected ? 'bg-primary/15 hover:bg-primary/20' : 'hover:bg-foreground/[0.06]',
            )}
          >
            {icon}
            <span
              className="min-w-0 flex-1 truncate"
              title={label}
            >
              {label}
            </span>
            {count !== undefined && (
              <span
                className="text-xs tabular-nums text-secondary"
                title={`${count} matching markets`}
              >
                {count}
              </span>
            )}
            <input
              type={radio ? 'radio' : 'checkbox'}
              name={title}
              checked={selected}
              onChange={() => {
                choose();
                onPick?.();
              }}
              className="size-3.5 shrink-0 accent-primary"
            />
          </label>
        ))}
        {!visible.length && <p className="p-2 text-xs text-secondary">{loading ? 'Loading assets…' : 'No matches'}</p>}
      </div>
    </fieldset>
  );
}

export function CompactFilterBar({ assetCandidates, loanAssetItems, collateralItems, loading, resultCount }: FilterProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('Assets');
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const controls = useAdvancedMarketFilters(true);

  const [query, setQuery] = useState('');
  const prefs = useMarketFilterPreferences();
  const filters = useMarketsFilters();
  const hasStars = useMarketPreferences((state) => state.starredMarkets.length > 0);
  const { selectedLoanAssets, selectedCollaterals, setSelectedLoanAssets, setSelectedCollaterals } = prefs;
  const loans = useMemo(
    () =>
      assetOptions(
        loanAssetItems,
        assetCandidates.filter(createCollateralFilter(selectedCollaterals)),
        'loanAsset',
        selectedLoanAssets,
        setSelectedLoanAssets,
      ),
    [loanAssetItems, assetCandidates, selectedCollaterals, selectedLoanAssets, setSelectedLoanAssets],
  );
  const collateral = useMemo(
    () =>
      assetOptions(
        collateralItems,
        assetCandidates.filter(createLoanAssetFilter(selectedLoanAssets)),
        'collateralAsset',
        selectedCollaterals,
        setSelectedCollaterals,
      ),
    [collateralItems, assetCandidates, selectedLoanAssets, selectedCollaterals, setSelectedCollaterals],
  );
  const chains = networks.map(({ network, logo, name }) => ({
    id: String(network),
    label: name,
    icon: logo && (
      <Image
        src={logo}
        alt=""
        width={16}
        height={16}
      />
    ),
    selected: network === prefs.selectedNetwork,
    toggle: () => prefs.setSelectedNetwork(network === prefs.selectedNetwork ? null : network),
  }));
  const oracles = Object.values(PriceFeedVendors).map((id) => ({
    id,
    label: id === PriceFeedVendors.Unknown ? 'Unknown Feed' : id,
    icon: OracleVendorIcons[id] && (
      <Image
        src={OracleVendorIcons[id]}
        width={16}
        height={16}
        alt=""
      />
    ),
    selected: filters.selectedOracles.includes(id),
    toggle: () => filters.setSelectedOracles(toggle(filters.selectedOracles, id)),
  }));
  const discovery = prefs.discoveryCategories.map((id) => ({
    id,
    label: `${MARKET_DISCOVERY_CATEGORY_META[id].shortLabel} first`,
    selected: true,
    toggle: () => prefs.toggleDiscoveryCategory(id),
  }));
  const groups: { label: string; tab: string; items: Option[] }[] = [
    { label: 'Loan', tab: 'Assets', items: loans },
    { label: 'Collateral', tab: 'Assets', items: collateral },
    { label: 'Network', tab: 'Network', items: chains },
    { label: 'Oracle', tab: 'Oracle', items: oracles },
    { label: 'Discovery', tab: 'Discovery', items: discovery },
  ];
  const active = groups
    .map((group) => ({ ...group, items: group.items.filter((option) => option.selected) }))
    .filter((group) => group.items.length);
  const hasFilters = active.length > 0 || controls.active || filters.searchQuery.trim().length > 0;
  const guardStatus = `${controls.guardCount} risk guard${controls.guardCount === 1 ? '' : 's'} enabled`;
  const show = (next: string) => {
    setConfirmRemoval(false);
    setTab(next);
    setQuery('');
    setOpen(true);
  };
  const removeAllFilters = () => {
    // This is an explicit opt-out. Clearing individual chips never changes visibility guards.
    prefs.reset();
    filters.resetFilters();
    useMarketPreferences.getState().setAll({
      includeUnknownTokens: true,
      showUnknownOracle: true,
      showLockedMarkets: true,
      showKnownTroubledMarkets: true,
      minSupplyEnabled: false,
      minBorrowEnabled: false,
      minLiquidityEnabled: false,
    });
    useAppSettings.getState().setShowUnwhitelistedMarkets(true);
    setConfirmRemoval(false);
  };
  return (
    <div className="space-y-3 font-zen">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 py-0! font-zen text-3xl">
          Markets
          {!loading && (
            <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-zen text-xs tabular-nums text-secondary">
              {resultCount}
            </span>
          )}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-9 w-[clamp(180px,21vw,290px)] items-center gap-2 rounded-md border border-border bg-surface px-3 focus-within:border-ring">
            <MagnifyingGlassIcon className="size-4 shrink-0 text-secondary" />
            <input
              type="search"
              id="market-search-input"
              aria-label="Search markets"
              value={filters.searchQuery}
              onChange={(e) => filters.setSearchQuery(e.target.value)}
              placeholder="Search markets"
              className="min-w-0 flex-1 bg-transparent text-sm leading-5 outline-none"
            />
            {!filters.searchQuery && <kbd className="rounded border border-border px-1 text-xs text-secondary">/</kbd>}
          </label>
          {(hasStars || filters.starredOnly) && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={filters.starredOnly}
              onClick={filters.toggleStarredOnly}
              className="monarch-quiet-action gap-1.5 text-sm font-normal leading-5 text-primary"
            >
              {filters.starredOnly ? <StarFilledIcon className="text-monarch-primary" /> : <StarIcon />}Starred
            </Button>
          )}
          <Popover
            modal
            open={open}
            onOpenChange={(value) => (value ? show('Assets') : setOpen(false))}
          >
            <PopoverTrigger asChild>
              <Button
                size="sm"
                aria-label="Filters"
                aria-description={`${hasFilters ? 'Filters active' : 'No filters enabled'}. ${guardStatus}.${controls.hasAffectedGuards ? ' Some checks are incomplete.' : ''}`}
                title={
                  controls.hasAffectedGuards
                    ? 'Some risk checks are incomplete'
                    : hasFilters
                      ? `Filters active · ${guardStatus}`
                      : 'Filters'
                }
                className={cn(
                  'monarch-quiet-action h-9 gap-1.5 px-2.5 text-sm font-normal leading-5 text-primary shadow-none data-[state=open]:border-primary data-[state=open]:bg-primary/10',
                  active.length > 0 && 'border-primary bg-primary/10',
                )}
              >
                <span className="relative inline-flex text-secondary">
                  <MixerHorizontalIcon />
                  {hasFilters && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-px -top-px size-[5px] rounded-full bg-primary ring-1 ring-[var(--color-background-secondary)]"
                    />
                  )}
                </span>
                Filters
                {controls.hasAffectedGuards && (
                  <GoAlert
                    className="text-amber-600"
                    aria-label="Some risk checks are incomplete"
                  />
                )}
                <ChevronDownIcon
                  className={cn('text-secondary transition-transform motion-reduce:transition-none', open && 'rotate-180')}
                />
              </Button>
            </PopoverTrigger>
            <PopoverPortal>
              <div
                aria-hidden="true"
                data-state="open"
                className="monarch-backdrop pointer-events-auto fixed inset-0 z-[1990] bg-slate-950/30 dark:bg-black/45"
              />
            </PopoverPortal>
            <PopoverContent
              aria-label="Market filters"
              aria-modal="true"
              align="end"
              sideOffset={7}
              collisionPadding={12}
              className="z-[2000] flex w-[min(29rem,calc(100vw-24px))] max-h-[var(--radix-popover-content-available-height)] flex-col overflow-hidden rounded-xl p-0 shadow-xl"
            >
              <ModalHeader
                variant="compact"
                title="Market filters"
                className="shrink-0 px-4 pt-5 pb-2"
                onClose={() => setOpen(false)}
                closeButtonAriaLabel="Close filters"
              />
              <Tabs
                className="custom-scrollbar min-h-0 scroll-pt-10 overflow-y-auto overscroll-contain"
                value={tab}
                onValueChange={show}
              >
                <TabsList
                  aria-label="Filter group"
                  className="sticky top-0 z-10 bg-surface px-1.5"
                >
                  {['Assets', 'Network', 'Oracle', 'Discovery', 'Advanced'].map((label) => (
                    <TabsTrigger
                      key={label}
                      value={label}
                      className="mr-0 flex-1 text-[13px] first:mr-0 after:inset-x-2 data-[state=active]:after:bg-primary"
                    >
                      {label}
                      {label === 'Advanced' && controls.active && (
                        <span
                          aria-hidden="true"
                          className="ml-1 size-1 rounded-full bg-primary"
                        />
                      )}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <TabsContent
                  value="Assets"
                  className="mt-0 p-3"
                >
                  <input
                    type="search"
                    aria-label="Find an asset"
                    placeholder="Find an asset"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="mb-2 h-9 w-full rounded-md border border-border bg-hovered px-3 text-[13px] outline-hidden focus-visible:border-ring"
                  />
                  <div className="flex gap-2">
                    <Options
                      title="Loan"
                      options={loans}
                      query={query}
                      onPick={() => setQuery('')}
                      loading={loading}
                      clear={() => setSelectedLoanAssets([])}
                    />
                    <div className="border-l border-border" />
                    <Options
                      title="Collateral"
                      options={collateral}
                      query={query}
                      onPick={() => setQuery('')}
                      loading={loading}
                      clear={() => setSelectedCollaterals([])}
                    />
                  </div>
                </TabsContent>
                <TabsContent
                  value="Network"
                  className="mt-0 p-3"
                >
                  <Options
                    radio
                    title="Network"
                    options={chains}
                    clear={() => prefs.setSelectedNetwork(null)}
                  />
                </TabsContent>
                <TabsContent
                  value="Oracle"
                  className="mt-0 p-3"
                >
                  <Options
                    title="Oracle"
                    options={oracles}
                    clear={() => filters.setSelectedOracles([])}
                  />
                </TabsContent>
                <TabsContent
                  value="Discovery"
                  className="mt-0 p-3"
                >
                  <DiscoveryFilter />
                </TabsContent>
                <TabsContent
                  value="Advanced"
                  className="mt-0 px-4 py-2"
                >
                  <AdvancedMarketFilters controls={controls} />
                </TabsContent>
              </Tabs>
              <div className="shrink-0 border-t border-border bg-surface px-3 py-2.5">
                {confirmRemoval ? (
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">Remove all filters?</h3>
                    <p
                      role="alert"
                      className="text-xs leading-relaxed text-secondary"
                    >
                      This clears your search and selections. Risk guards stay off until restored, even on future visits. Unverified markets
                      and reported scams may appear. Personal blocks stay in place.
                    </p>
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="monarch-quiet-action"
                        onClick={() => setConfirmRemoval(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        className="monarch-quiet-action px-3 text-primary shadow-none"
                        onClick={removeAllFilters}
                      >
                        Remove filters
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    {tab === 'Advanced' ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!hasFilters}
                        className="monarch-quiet-action"
                        onClick={() => setConfirmRemoval(true)}
                      >
                        Remove all filters
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => show('Advanced')}
                        className="monarch-quiet-action"
                        aria-label="Advanced filters"
                      >
                        {controls.guardCount > 0 ? <GoShieldCheck /> : <GoShield />}
                        {controls.guardCount === 0
                          ? 'Guards off'
                          : `${controls.guardCount} guard${controls.guardCount === 1 ? '' : 's'} on`}
                      </Button>
                    )}
                    <div className="flex items-center gap-3">
                      <span
                        role="status"
                        className="text-xs tabular-nums text-secondary"
                      >
                        {loading ? 'Updating…' : `${resultCount.toLocaleString('en-US')} result${resultCount === 1 ? '' : 's'}`}
                      </span>
                      <Button
                        size="sm"
                        className="monarch-quiet-action px-3 text-primary shadow-none"
                        onClick={() => setOpen(false)}
                      >
                        Done
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {active.map((group) => (
            <div
              key={group.label}
              className="flex max-w-full flex-wrap items-center rounded-md border border-border bg-surface shadow-sm"
            >
              <button
                type="button"
                className="monarch-quiet-action px-2 py-1.5"
                onClick={() => show(group.tab)}
              >
                {group.label}
              </button>
              {group.items.map((item) => (
                <span
                  key={item.id}
                  className="flex items-center border-l border-border"
                >
                  <button
                    type="button"
                    aria-label={`Edit ${group.label} ${item.label}`}
                    className="monarch-quiet-action flex items-center gap-1.5 px-2 py-1.5 text-primary"
                    onClick={() => show(group.tab)}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${group.label} ${item.label}`}
                    onClick={item.toggle}
                    className="monarch-quiet-action group p-1.5"
                  >
                    <Cross2Icon className="motion-safe:transition-transform motion-safe:duration-100 motion-safe:group-hover:scale-110 motion-safe:group-active:scale-90" />
                  </button>
                </span>
              ))}
            </div>
          ))}
          <button
            type="button"
            className="monarch-quiet-action px-2 py-1.5"
            onClick={() => {
              prefs.reset();
              filters.setSelectedOracles([]);
            }}
          >
            Clear selection
          </button>
        </div>
      )}
    </div>
  );
}

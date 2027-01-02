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
import { getMarketAssetOptions, type MarketAssetVisibility } from '@/features/markets/market-asset-options';
import { invertSelection, type MarketSelection, marketSelection, toggleSelection } from '@/features/markets/market-filter-selection';
import { useMarketFilterPreferences } from '@/stores/useMarketFilterPreferences';
import { useMarketsFilters } from '@/stores/useMarketsFilters';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { networks } from '@/utils/networks';
import { OracleVendorIcons, PriceFeedVendors } from '@/utils/oracle';
import type { ERC20Token } from '@/utils/tokens';
import { createCollateralFilter, createLoanAssetFilter } from '@/utils/marketFilters';
import { cn } from '@/utils/components';
import type { Market } from '@/utils/types';
import DiscoveryFilter from './discovery-filter';
import { ExclusionIcon, SelectionActions, SelectionLabel } from './selection-actions';

type FilterProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assetCandidates: Market[];
  tokens: ERC20Token[];
  includeUnknown: boolean;
  loading: boolean;
  resultCount: number;
};

type Option = {
  id: string;
  label: string;
  addressHint?: string;
  icon?: ReactNode;
  count?: number;
  selected: boolean;
  toggle: () => void;
};

function assetOptions(
  tokens: ERC20Token[],
  visibility: MarketAssetVisibility,
  markets: Market[],
  side: 'loanAsset' | 'collateralAsset',
  selected: MarketSelection<string>,
  setSelected: (selection: MarketSelection<string>) => void,
) {
  return getMarketAssetOptions(tokens, markets, side, selected.values, visibility).map(
    ({ id, label, img, count, addressHint, selected: active }) => ({
      id,
      label,
      addressHint,
      count,
      selected: active,
      icon: img ? (
        <Image
          src={img}
          alt=""
          width={16}
          height={16}
          unoptimized
        />
      ) : (
        <span className="w-4 text-center text-secondary">?</span>
      ),
      toggle: () => setSelected(toggleSelection(selected, id)),
    }),
  );
}

// Each column shows seven rows. Paint two screens immediately, then let React
// fill in the rest without blocking the opening click or an incoming search.
const INITIAL_OPTIONS = 14;

function Options<T>({
  title,
  options,
  selection,
  onChange,
  query = '',
  onPick,
  columns = 1,
  loading = false,
}: {
  title: string;
  options: Option[];
  selection: MarketSelection<T>;
  onChange: (selection: MarketSelection<T>) => void;
  query?: string;
  onPick?: () => void;
  columns?: 1 | 2;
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
      <div className={cn('mb-1 flex items-center justify-between px-2', columns === 1 && 'max-[456px]:flex-col max-[456px]:items-start')}>
        <span className="monarch-section-label">{title}</span>
        <SelectionActions
          title={title}
          active={selection.values.length > 0}
          inverted={selection.inverted}
          onInvert={() => {
            onChange(invertSelection(selection));
            onPick?.();
          }}
          onClear={() => onChange(marketSelection())}
        />
      </div>
      <div
        className={cn(
          'custom-scrollbar max-h-56 overflow-y-auto pointer-coarse:max-h-[15.75rem]',
          columns === 2 && 'grid grid-cols-2 gap-x-2 gap-y-0.5',
        )}
      >
        {visible.map(({ id, label, addressHint, icon, count, selected, toggle: choose }) => (
          <label
            key={id}
            className={cn(
              'flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] max-[360px]:gap-1 max-[360px]:px-1 has-focus-visible:ring-inset has-focus-visible:ring-1 has-focus-visible:ring-ring motion-safe:transition-colors motion-safe:duration-100 pointer-coarse:min-h-9',
              selected !== selection.inverted ? 'bg-primary/15 hover:bg-primary/20' : 'hover:bg-foreground/[0.06]',
            )}
          >
            {icon}
            <span
              className="min-w-0 flex-1 truncate"
              title={addressHint ? `${label} · ${id}` : label}
            >
              <SelectionLabel excluded={selection.inverted && selected}>{label}</SelectionLabel>
              {addressHint && <span className="block truncate text-[11px] text-secondary">{addressHint}</span>}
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
              type="checkbox"
              name={title}
              checked={selected !== selection.inverted}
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

export function CompactFilterBar({ open, onOpenChange, assetCandidates, tokens, includeUnknown, loading, resultCount }: FilterProps) {
  const [tab, setTab] = useState('Assets');
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const controls = useAdvancedMarketFilters(true);
  const checking = loading || controls.guards.some((guard) => guard.selected && guard.status?.readiness === 'loading');
  const visibility = checking ? 'checking' : includeUnknown ? 'all' : 'known';

  const [query, setQuery] = useState('');
  const prefs = useMarketFilterPreferences();
  const filters = useMarketsFilters();
  const hasStars = useMarketPreferences((state) => state.starredMarkets.length > 0);
  const showUnknownOracle = useMarketPreferences((state) => state.showUnknownOracle);
  const { selectedLoanAssets, selectedCollaterals, setSelectedLoanAssets, setSelectedCollaterals } = prefs;
  // Outside the picker we only need options for groups with visible chips.
  const browsingAssets = open && tab === 'Assets';
  const loans = useMemo(() => {
    if (!browsingAssets && !selectedLoanAssets.values.length) return [];
    const candidates = selectedCollaterals.values.length
      ? assetCandidates.filter(createCollateralFilter(selectedCollaterals))
      : assetCandidates;
    return assetOptions(tokens, visibility, candidates, 'loanAsset', selectedLoanAssets, setSelectedLoanAssets);
  }, [browsingAssets, tokens, visibility, assetCandidates, selectedCollaterals, selectedLoanAssets, setSelectedLoanAssets]);
  const collateral = useMemo(() => {
    if (!browsingAssets && !selectedCollaterals.values.length) return [];
    const candidates = selectedLoanAssets.values.length
      ? assetCandidates.filter(createLoanAssetFilter(selectedLoanAssets))
      : assetCandidates;
    return assetOptions(tokens, visibility, candidates, 'collateralAsset', selectedCollaterals, setSelectedCollaterals);
  }, [browsingAssets, tokens, visibility, assetCandidates, selectedCollaterals, selectedLoanAssets, setSelectedCollaterals]);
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
    selected: prefs.selectedNetworks.values.includes(network),
    toggle: () => prefs.setSelectedNetworks(toggleSelection(prefs.selectedNetworks, network)),
  }));
  // Keep an existing choice removable if the guard is enabled after the user picked it.
  const unknownFeedSelected = filters.selectedOracles.values.includes(PriceFeedVendors.Unknown);
  const oracles = Object.values(PriceFeedVendors)
    .filter((id) => id !== PriceFeedVendors.Unknown || showUnknownOracle || unknownFeedSelected)
    .map((id) => ({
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
      selected: filters.selectedOracles.values.includes(id),
      toggle: () => filters.setSelectedOracles(toggleSelection(filters.selectedOracles, id)),
    }));
  const discovery = prefs.discoveryCategories.map((id) => ({
    id,
    label: `${MARKET_DISCOVERY_CATEGORY_META[id].shortLabel} first`,
    selected: true,
    toggle: () => prefs.toggleDiscoveryCategory(id),
  }));
  const groups: { label: string; tab: string; items: Option[]; inverted?: boolean }[] = [
    { label: 'Loan', tab: 'Assets', items: loans, inverted: selectedLoanAssets.inverted },
    { label: 'Collateral', tab: 'Assets', items: collateral, inverted: selectedCollaterals.inverted },
    { label: 'Network', tab: 'Network', items: chains, inverted: prefs.selectedNetworks.inverted },
    { label: 'Oracle', tab: 'Oracle', items: oracles, inverted: filters.selectedOracles.inverted },
    { label: 'Discovery', tab: 'Discovery', items: discovery },
  ];
  const active = groups
    .map((group) => ({ ...group, items: group.items.filter((option) => option.selected) }))
    .filter((group) => group.items.length);
  const hasSelections = active.length > 0 || filters.searchQuery.trim().length > 0;
  const hasFilters = hasSelections || controls.active;
  const guardStatus = `${controls.guardCount} risk guard${controls.guardCount === 1 ? '' : 's'} enabled`;
  const show = (next: string) => {
    setConfirmRemoval(false);
    setTab(next);
    setQuery('');
    onOpenChange(true);
  };
  const removeAllFilters = () => {
    // Only the dedicated toggle can opt in to known troubled markets.
    prefs.reset();
    filters.resetFilters();
    useMarketPreferences.getState().setAll({
      includeUnknownTokens: true,
      showUnknownOracle: true,
      showLockedMarkets: true,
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
          {!checking && (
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
            onOpenChange={(value) => (value ? show('Assets') : onOpenChange(false))}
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
                className="shrink-0 px-4 pt-3 pb-1"
                onClose={() => onOpenChange(false)}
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
                      className="mr-0 flex-1 text-[13px] max-[400px]:flex-auto max-[400px]:text-xs first:mr-0 after:inset-x-2 data-[state=active]:after:bg-primary"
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
                      loading={checking}
                      selection={selectedLoanAssets}
                      onChange={setSelectedLoanAssets}
                    />
                    <div className="border-l border-border" />
                    <Options
                      title="Collateral"
                      options={collateral}
                      query={query}
                      onPick={() => setQuery('')}
                      loading={checking}
                      selection={selectedCollaterals}
                      onChange={setSelectedCollaterals}
                    />
                  </div>
                </TabsContent>
                <TabsContent
                  value="Network"
                  className="mt-0 p-3"
                >
                  <Options
                    columns={2}
                    title="Network"
                    options={chains}
                    selection={prefs.selectedNetworks}
                    onChange={prefs.setSelectedNetworks}
                  />
                </TabsContent>
                <TabsContent
                  value="Oracle"
                  className="mt-0 p-3"
                >
                  <Options
                    columns={2}
                    title="Oracle"
                    options={oracles}
                    selection={filters.selectedOracles}
                    onChange={filters.setSelectedOracles}
                  />
                  {!showUnknownOracle && unknownFeedSelected && (
                    <p className="px-2 pt-2 text-xs text-secondary">Unknown feeds are hidden by your Advanced settings.</p>
                  )}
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
                      This clears your search and selections and shows unverified and locked markets on future visits. Your preference for
                      known troubled markets and your personal blocks stay in place.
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
                        disabled={!hasSelections && !controls.canClear}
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
                        {checking ? 'Updating…' : `${resultCount.toLocaleString('en-US')} result${resultCount === 1 ? '' : 's'}`}
                      </span>
                      <Button
                        size="sm"
                        className="monarch-quiet-action px-3 text-primary shadow-none"
                        onClick={() => onOpenChange(false)}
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
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {active.map((group) => (
            <div
              key={group.label}
              className="flex max-w-full flex-wrap items-center rounded-md border border-border bg-surface shadow-sm"
            >
              <button
                type="button"
                className="monarch-quiet-action flex items-center gap-1 px-1.5 py-1 pointer-coarse:py-1.5"
                onClick={() => show(group.tab)}
              >
                {group.label}
                {group.inverted && <ExclusionIcon />}
              </button>
              {group.items.map((item) => (
                <span
                  key={item.id}
                  className="flex items-center border-l border-border"
                >
                  <button
                    type="button"
                    aria-label={`Edit ${group.label} ${group.inverted ? 'exclusion ' : ''}${item.label}`}
                    className="monarch-quiet-action flex items-center gap-1 px-1.5 py-1 text-primary pointer-coarse:py-1.5"
                    onClick={() => show(group.tab)}
                  >
                    {item.icon}
                    <SelectionLabel excluded={group.inverted}>{item.label}</SelectionLabel>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${group.label} ${group.inverted ? 'exclusion ' : ''}${item.label}`}
                    onClick={item.toggle}
                    className="monarch-quiet-action group grid size-6 place-items-center pointer-coarse:size-7"
                  >
                    <Cross2Icon className="motion-safe:transition-transform motion-safe:duration-100 motion-safe:group-hover:scale-110 motion-safe:group-active:scale-90" />
                  </button>
                </span>
              ))}
            </div>
          ))}
          <button
            type="button"
            aria-label="Clear selection"
            className="monarch-quiet-action px-1.5 py-1 pointer-coarse:py-1.5"
            onClick={() => {
              prefs.reset();
              filters.setSelectedOracles(marketSelection());
            }}
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}

'use client';

import { useId, useState } from 'react';
import dynamic from 'next/dynamic';
import { GoAlert, GoFilter, GoGear, GoShield, GoShieldCheck } from 'react-icons/go';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IconSwitch } from '@/components/ui/icon-switch';
import { Tooltip } from '@/components/ui/tooltip';
import { Modal, ModalBody, ModalFooter, ModalHeader, type ModalZIndex } from '@/components/common/Modal';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { useDisclosure } from '@/hooks/useDisclosure';
import { type MarketFilterGuardStatus, useMarketFilterDependencyStatus } from '@/hooks/useMarketFilterDependencyStatus';
import { useAppSettings } from '@/stores/useAppSettings';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { useMarketsFilters } from '@/stores/useMarketsFilters';
import { parseNumericThreshold } from '@/utils/markets';

const CustomTagDetail = dynamic(() =>
  import('@/modals/settings/monarch-settings/details/CustomTagDetail').then((mod) => mod.CustomTagDetail),
);

type MarketFilterProps = {
  className?: string;
  variant?: 'ghost' | 'button';
  zIndex?: ModalZIndex;
};

type Guard = {
  label: string;
  description: string;
  selected: boolean;
  onChange: (checked: boolean) => void;
  status?: MarketFilterGuardStatus;
  preserveOnClear?: boolean;
};

// The button and open panel read the same saved settings. A missing data source
// is reported separately from whether the user has enabled a guard.
export function useAdvancedMarketFilters(directory: boolean) {
  const prefs = useMarketPreferences();
  const session = useMarketsFilters();
  const { showUnwhitelistedMarkets, setShowUnwhitelistedMarkets } = useAppSettings();
  const { guardStatuses, hasAffectedGuards } = useMarketFilterDependencyStatus();
  const guards: Guard[] = [
    {
      label: 'Hide unknown tokens',
      description: 'Tokens outside the recognized list.',
      selected: !prefs.includeUnknownTokens,
      onChange: (checked) => prefs.setIncludeUnknownTokens(!checked),
      status: guardStatuses.find((g) => g.id === 'unknown-tokens'),
    },
    {
      label: 'Hide unknown oracles',
      description: 'Markets with unverified oracle feeds.',
      selected: !prefs.showUnknownOracle,
      onChange: (checked) => prefs.setShowUnknownOracle(!checked),
      status: guardStatuses.find((g) => g.id === 'unknown-oracles'),
    },
    {
      label: 'Hide unlisted markets',
      description: 'Markets that Morpho has not listed.',
      selected: !showUnwhitelistedMarkets,
      onChange: (checked) => setShowUnwhitelistedMarkets(!checked),
      status: guardStatuses.find((g) => g.id === 'unwhitelisted-markets'),
    },
    {
      label: 'Hide locked markets',
      description: 'Markets with extreme supply APY.',
      selected: !prefs.showLockedMarkets,
      onChange: (checked) => prefs.setShowLockedMarkets(!checked),
    },
  ];
  if (directory)
    guards.push({
      label: 'Hide known troubled markets',
      description: 'Markets flagged for scams or known incidents.',
      preserveOnClear: true,
      selected: !prefs.showKnownTroubledMarkets,
      onChange: (checked) => prefs.setShowKnownTroubledMarkets(!checked),
    });

  const thresholds = [
    {
      label: 'Supply',
      value: prefs.usdMinSupply,
      enabled: prefs.minSupplyEnabled,
      toggle: prefs.setMinSupplyEnabled,
      set: prefs.setUsdMinSupply,
    },
    {
      label: 'Borrow',
      value: prefs.usdMinBorrow,
      enabled: prefs.minBorrowEnabled,
      toggle: prefs.setMinBorrowEnabled,
      set: prefs.setUsdMinBorrow,
    },
    {
      label: 'Liquidity',
      value: prefs.usdMinLiquidity,
      enabled: prefs.minLiquidityEnabled,
      toggle: prefs.setMinLiquidityEnabled,
      set: prefs.setUsdMinLiquidity,
    },
  ];
  const guardCount = guards.filter((g) => g.selected).length;
  const canClear =
    guards.some((g) => g.selected && !g.preserveOnClear) ||
    thresholds.some((t) => t.enabled && parseNumericThreshold(t.value) > 0) ||
    session.starredOnly ||
    session.trendingMode ||
    session.customTagMode;
  return { guards, guardCount, thresholds, active: guardCount > 0 || canClear, canClear, hasAffectedGuards };
}

type AdvancedFilters = ReturnType<typeof useAdvancedMarketFilters>;

function GuardRow({ guard }: { guard: Guard }) {
  const id = useId();
  const status = guard.selected && guard.status?.readiness !== 'ready' ? guard.status : undefined;
  return (
    <div>
      <label
        htmlFor={id}
        title={guard.description}
        className="flex min-h-8 cursor-pointer items-center gap-2"
      >
        <span className="flex-1">{guard.label}</span>
        {status && (
          <Badge
            variant={status.readiness === 'unavailable' ? 'danger' : 'warning'}
            size="sm"
          >
            {status.statusLabel}
          </Badge>
        )}
        <IconSwitch
          id={id}
          aria-label={guard.label}
          aria-description={guard.description}
          selected={guard.selected}
          onChange={guard.onChange}
          size="xs"
          thumbIconOn={GoShieldCheck}
          thumbIconOff={GoShield}
          color="success"
        />
      </label>
      {status && <p className="pb-2 text-xs text-secondary">{status.impact}</p>}
    </div>
  );
}

function Minimum({ threshold }: { threshold: AdvancedFilters['thresholds'][number] }) {
  const { label, value, enabled, set, toggle } = threshold;
  const [draft, setDraft] = useState<string>();
  const commit = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    set(draft);
    toggle(parseNumericThreshold(draft) > 0);
  };
  return (
    <div className="min-w-0">
      <label className="mb-1.5 flex cursor-pointer items-center gap-1.5 text-xs">
        <input
          type="checkbox"
          className="accent-primary"
          aria-label={`Enable minimum ${label.toLowerCase()}`}
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
        />
        {label}
      </label>
      <label className="flex h-8 items-center gap-1 rounded-md border border-border bg-hovered px-2 text-xs text-secondary focus-within:border-ring">
        $
        <input
          type="text"
          inputMode="numeric"
          maxLength={15}
          aria-label={`Minimum ${label.toLowerCase()} in USD`}
          placeholder="0"
          className="min-w-0 flex-1 bg-transparent text-right tabular-nums text-primary outline-none"
          value={draft ?? value}
          onChange={(e) => {
            if (/^\d*$/.test(e.target.value)) setDraft(e.target.value);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </label>
    </div>
  );
}

export function AdvancedMarketFilters({ controls }: { controls: AdvancedFilters }) {
  const [configureTag, setConfigureTag] = useState(false);
  const { guards, guardCount, thresholds } = controls;
  const { starredMarkets, showOfficialTrending, customTagConfig } = useMarketPreferences();
  const { trendingMode, toggleTrendingMode, customTagMode, toggleCustomTagMode, starredOnly, toggleStarredOnly } = useMarketsFilters();
  if (configureTag)
    return (
      <div className="space-y-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setConfigureTag(false)}
        >
          ← Back to filters
        </Button>
        <CustomTagDetail />
      </div>
    );
  const choices = [
    {
      label: 'Starred only',
      checked: starredOnly,
      toggle: toggleStarredOnly,
      visible: true,
      disabled: !starredOnly && !starredMarkets.length,
    },
    { label: 'Growing only', checked: trendingMode, toggle: toggleTrendingMode, visible: showOfficialTrending || trendingMode },
    {
      label: 'Custom tag only',
      checked: customTagMode,
      toggle: toggleCustomTagMode,
      visible: customTagConfig.enabled || customTagMode,
      configure: true,
    },
  ];
  return (
    <div className="divide-y divide-border text-[13px] [&_[role=switch][aria-checked=false]]:bg-slate-300! dark:[&_[role=switch][aria-checked=false]]:bg-slate-600!">
      <section className="pb-2">
        <div className="mb-1 flex h-7 items-center justify-between text-xs text-secondary">
          <h3 className="monarch-section-label flex items-center gap-1.5">
            {guardCount > 0 ? <GoShieldCheck /> : <GoShield />}
            Risk guards · {guardCount}/{guards.length}
          </h3>
          {guardCount < guards.length && (
            <button
              type="button"
              className="monarch-quiet-action -mr-1.5 px-1.5 py-1"
              onClick={() => {
                for (const guard of guards) if (!guard.selected) guard.onChange(true);
              }}
            >
              Restore guards
            </button>
          )}
        </div>
        {guards.map((guard) => (
          <GuardRow
            key={guard.label}
            guard={guard}
          />
        ))}
      </section>
      <section className="py-3">
        <h3 className="monarch-section-label mb-2">Minimums · USD</h3>
        <div className="grid grid-cols-3 gap-3">
          {thresholds.map((threshold) => (
            <Minimum
              key={threshold.label}
              threshold={threshold}
            />
          ))}
        </div>
      </section>
      <section className="pt-2">
        {choices
          .filter((item) => item.visible)
          .map((item) => (
            <div
              key={item.label}
              className="flex min-h-8 items-center gap-2"
            >
              <span className="flex-1">{item.label}</span>
              {item.configure && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Configure custom tag"
                  onClick={() => setConfigureTag(true)}
                >
                  <GoGear />
                </Button>
              )}
              <IconSwitch
                size="xs"
                aria-label={item.label}
                thumbIcon={null}
                selected={item.checked}
                disabled={item.disabled}
                onChange={item.toggle}
              />
            </div>
          ))}
      </section>
    </div>
  );
}

// Same-loan pickers use a stacked dialog inside their existing transaction modal.
export function MarketFilter({ className, variant = 'ghost', zIndex = 'settings' }: MarketFilterProps) {
  const { isOpen, onOpen, onOpenChange, onClose } = useDisclosure();
  const controls = useAdvancedMarketFilters(false);
  const button = variant === 'button';
  return (
    <div className={className}>
      <Tooltip
        content={
          <TooltipContent
            title="Filters"
            detail={controls.hasAffectedGuards ? 'Some active filters cannot be fully checked' : 'Toggle market filters and risk guards'}
            icon={<GoFilter size={14} />}
          />
        }
      >
        <Button
          variant={button ? 'default' : 'ghost'}
          size={button ? 'md' : 'sm'}
          className={button ? 'relative w-10 min-w-10 px-0' : 'relative min-w-0 px-2 text-secondary'}
          aria-label="Market filters"
          onClick={onOpen}
        >
          <GoFilter className={controls.active ? 'text-monarch-primary' : undefined} />
          {controls.hasAffectedGuards && <GoAlert className="text-amber-600" />}
        </Button>
      </Tooltip>
      <Modal
        title="Market filters"
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        size="md"
        backdrop="opaque"
        zIndex={zIndex}
      >
        <ModalHeader
          variant="compact"
          title="Filters"
          mainIcon={<GoFilter size={14} />}
          onClose={onClose}
        />
        <ModalBody variant="compact">
          <AdvancedMarketFilters controls={controls} />
        </ModalBody>
        <ModalFooter>
          <Button
            variant="primary"
            size="sm"
            onClick={onClose}
          >
            Done
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

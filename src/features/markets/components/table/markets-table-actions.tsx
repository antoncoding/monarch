'use client';

import { useEffect, useState } from 'react';
import { IoWarningOutline } from 'react-icons/io5';
import moment from 'moment';
import { RefetchIcon } from '@/components/ui/refetch-icon';
import { CgDisplayFullwidth } from 'react-icons/cg';
import { GearIcon } from '@radix-ui/react-icons';
import { TbArrowAutofitWidth } from 'react-icons/tb';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { MarketFilter } from '@/features/positions/components/markets-filter-compact';
import { useModal } from '@/hooks/useModal';
import type { MarketRefreshState, MarketUpdate } from '@/hooks/useFilteredMarkets';
import { useResolvedTimeZone } from '@/hooks/useResolvedTimeZone';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { formatTimeInTimeZone } from '@/utils/timezone';

type MarketsTableActionsProps = {
  onRefresh: () => void;
  refreshState: MarketRefreshState;
  isTableLoading: boolean;
  isMobile: boolean;
  marketUpdate: MarketUpdate;
};

function MarketUpdateAge({ updatedAt, usingSavedData, priceError, updating }: MarketUpdate & { updating: boolean }) {
  const timeZone = useResolvedTimeZone();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  const stale = !updating && now - updatedAt >= 5 * 60_000;
  const time = formatTimeInTimeZone(new Date(updatedAt), timeZone);
  return (
    <Tooltip
      content={
        <TooltipContent
          title="Last market list update"
          detail={stale ? `${time}. Refresh to see current rates and liquidity.` : time}
          secondaryDetail={priceError ? 'Some USD values may be older or unavailable.' : undefined}
        />
      }
    >
      <span className="inline-flex items-center gap-1 text-xs text-secondary whitespace-nowrap cursor-default">
        {stale && (
          <IoWarningOutline
            size={14}
            className="text-amber-500"
            role="img"
            aria-label="Market data may be stale"
          />
        )}
        {usingSavedData ? 'Saved' : now - updatedAt < 45_000 ? 'Just now' : moment(updatedAt).from(now)}
      </span>
    </Tooltip>
  );
}

const refreshLabels = {
  idle: { label: 'Refresh', detail: 'Fetch the latest rates and liquidity.' },
  quotes: { label: 'Updating…', detail: 'Showing saved values while the latest data loads.' },
  'more-markets': { label: 'Loading more markets…', detail: 'Refresh rates and liquidity while additional tokens load.' },
  extras: { label: 'Updating…', detail: 'Checking prices, rewards and market details.' },
} satisfies Record<MarketRefreshState, { label: string; detail: string }>;

export function MarketsTableActions({ onRefresh, refreshState, isTableLoading, isMobile, marketUpdate }: MarketsTableActionsProps) {
  const { open: openModal } = useModal();
  const { tableViewMode, setTableViewMode } = useMarketPreferences();
  const effectiveTableViewMode = isMobile ? 'compact' : tableViewMode;
  const shouldShowRefreshLoading = refreshState === 'quotes' || refreshState === 'extras';
  const { label, detail } = refreshLabels[refreshState];

  return (
    <>
      {marketUpdate.updatedAt !== 0 && (
        <MarketUpdateAge
          {...marketUpdate}
          updating={shouldShowRefreshLoading}
        />
      )}

      <Tooltip
        content={
          <TooltipContent
            title={shouldShowRefreshLoading ? 'Updating markets' : 'Refresh markets'}
            detail={detail}
          />
        }
      >
        <span className="inline-flex">
          <Button
            variant="ghost"
            size="sm"
            onClick={onRefresh}
            aria-label="Refresh markets"
            disabled={(isTableLoading && refreshState !== 'more-markets') || shouldShowRefreshLoading}
            className="text-secondary min-w-0 px-2 disabled:opacity-100"
          >
            <RefetchIcon isLoading={shouldShowRefreshLoading} />
            <span
              className="sr-only"
              aria-live="polite"
            >
              {label}
            </span>
          </Button>
        </span>
      </Tooltip>

      <MarketFilter />

      {!isMobile && (
        <Tooltip
          content={
            <TooltipContent
              icon={effectiveTableViewMode === 'compact' ? <CgDisplayFullwidth size={14} /> : <TbArrowAutofitWidth size={14} />}
              title={effectiveTableViewMode === 'compact' ? 'Full Width' : 'Responsive'}
              detail={
                effectiveTableViewMode === 'compact'
                  ? 'Table matches page layout width. Click to switch to Responsive.'
                  : 'Table adjusts width based on content. Click to switch to Full Width.'
              }
            />
          }
        >
          <Button
            aria-label="Toggle table view mode"
            variant="ghost"
            size="sm"
            className="text-secondary min-w-0 px-2"
            onClick={() => setTableViewMode(tableViewMode === 'compact' ? 'expanded' : 'compact')}
          >
            {effectiveTableViewMode === 'compact' ? (
              <CgDisplayFullwidth className="h-3 w-3" />
            ) : (
              <TbArrowAutofitWidth className="h-3 w-3" />
            )}
          </Button>
        </Tooltip>
      )}

      <Tooltip
        content={
          <TooltipContent
            title="Table Preferences"
            detail="Configure column visibility and pagination"
          />
        }
      >
        <Button
          aria-label="Market Preferences"
          variant="ghost"
          size="sm"
          className="text-secondary min-w-0 px-2"
          onClick={() => openModal('marketSettings', {})}
        >
          <GearIcon className="h-3 w-3" />
        </Button>
      </Tooltip>
    </>
  );
}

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
import { useResolvedTimeZone } from '@/hooks/useResolvedTimeZone';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { formatTimeInTimeZone } from '@/utils/timezone';

type MarketsTableActionsProps = {
  onRefresh: () => void;
  isRefetching: boolean;
  isTableLoading: boolean;
  isMobile: boolean;
  dataUpdatedAt: number;
};

function MarketUpdateAge({ updatedAt }: { updatedAt: number }) {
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
  const stale = now - updatedAt >= 5 * 60_000;
  const time = formatTimeInTimeZone(new Date(updatedAt), timeZone);
  return (
    <Tooltip
      content={
        <TooltipContent
          title="Last updated"
          detail={stale ? `${time}. Refresh to see current rates and liquidity.` : time}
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
        {moment(updatedAt).from(Math.max(now, updatedAt))}
      </span>
    </Tooltip>
  );
}

export function MarketsTableActions({ onRefresh, isRefetching, isTableLoading, isMobile, dataUpdatedAt }: MarketsTableActionsProps) {
  const { open: openModal } = useModal();
  const { tableViewMode, setTableViewMode } = useMarketPreferences();
  const effectiveTableViewMode = isMobile ? 'compact' : tableViewMode;
  const shouldShowRefreshLoading = !isTableLoading && isRefetching;

  return (
    <>
      {dataUpdatedAt !== 0 && <MarketUpdateAge updatedAt={dataUpdatedAt} />}

      <MarketFilter />

      <Tooltip
        content={
          <TooltipContent
            title="Refresh"
            detail="Fetch the latest market data"
          />
        }
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={onRefresh}
          aria-label="Refresh markets"
          disabled={isTableLoading || shouldShowRefreshLoading}
          className="text-secondary min-w-0 px-2"
        >
          <RefetchIcon isLoading={shouldShowRefreshLoading} />
        </Button>
      </Tooltip>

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

import type { ReactNode } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { formatReadable } from '@/utils/balance';
import { AllocationRing } from '@/components/shared/allocation-ring';

type AllocationCellProps = {
  amount: number;
  symbol?: string;
  percentage: number;
  compact?: boolean;
  align?: 'start' | 'end';
  capPercentage?: number;
  capLabel?: ReactNode;
};

/**
 * Combined allocation display component showing percentage as a circular indicator
 * alongside the amount. Used in expanded position tables for consistent allocation display.
 */
export function AllocationCell({
  amount,
  symbol,
  percentage,
  compact = false,
  align = 'end',
  capPercentage,
  capLabel,
}: AllocationCellProps) {
  const isZero = amount === 0;
  const amountLabel = `${isZero ? '0' : formatReadable(amount)}${symbol ? ` ${symbol}` : ''}`;
  const allocationLabel = `${percentage.toFixed(4)}%`;
  const justifyClass = align === 'start' ? 'justify-start' : 'justify-end';
  const tooltipDetail = capLabel ? (
    <div className="min-w-48 space-y-1.5 text-xs">
      <div className="flex items-start justify-between gap-5">
        <span className="text-secondary">Current</span>
        <span className="text-right text-primary">
          {amountLabel} ({allocationLabel})
        </span>
      </div>
      <div className="flex items-start justify-between gap-5">
        <span className="text-secondary">Max cap</span>
        <span className="text-right text-primary">{capLabel}</span>
      </div>
    </div>
  ) : (
    `${allocationLabel} of total supplied balance`
  );

  return (
    <div className={`flex items-center ${justifyClass} ${compact ? 'gap-1' : 'gap-2'}`}>
      {/* Amount and symbol */}
      <span className={`${compact ? 'text-xs' : ''} ${isZero ? 'text-secondary' : ''}`}>{amountLabel}</span>

      <Tooltip
        content={
          <TooltipContent
            title="Allocation"
            detail={tooltipDetail}
          />
        }
      >
        <div className="flex-shrink-0">
          <AllocationRing
            percentage={percentage}
            capPercentage={capPercentage}
            compact={compact}
            muted={isZero}
          />
        </div>
      </Tooltip>
    </div>
  );
}

'use client';

import { FiEye, FiEyeOff } from 'react-icons/fi';
import { TooltipContent } from '@/components/shared/tooltip-content';
import { Tooltip } from '@/components/ui/tooltip';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';

export function BlacklistedPositionsToggle({ count }: { count: number }) {
  const visible = useBlacklistedMarkets((state) => state.showBlacklistedPositions);
  const setVisible = useBlacklistedMarkets((state) => state.setShowBlacklistedPositions);
  const { short: rateLabel } = useRateLabel();
  if (!count) return null;

  const Icon = visible ? FiEye : FiEyeOff;
  const positions = count === 1 ? '1 blacklisted position' : `${count} blacklisted positions`;
  const action = visible ? 'Hide' : 'Show';

  return (
    <Tooltip
      className="max-w-[calc(100vw-2rem)] px-3 py-2"
      content={
        <TooltipContent
          title={`${positions} ${count === 1 ? 'is' : 'are'} ${visible ? 'visible' : 'hidden'}`}
          secondaryDetail={`Click to ${visible ? 'exclude them from' : 'include them in'} deposits, debt and average ${rateLabel} across all accounts.`}
        />
      }
    >
      <button
        type="button"
        aria-label={`${action} ${positions}`}
        className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-secondary transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => setVisible(!visible)}
      >
        <Icon
          className="h-4 w-4"
          aria-hidden
        />
      </button>
    </Tooltip>
  );
}

import { CheckIcon } from '@radix-ui/react-icons';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/common/Modal';
import { useDisclosure } from '@/hooks/useDisclosure';
import { getPeriodTimestamp, type EarningsTimeRange } from '@/hooks/usePositionsWithEarnings';
import { useAppSettings } from '@/stores/useAppSettings';
import { formatCompactTimeRange } from '@/utils/timezone';
import type { EarningsPeriod } from '@/stores/usePositionsFilters';
import { cn } from '@/utils/components';

type PeriodOption = {
  value: EarningsPeriod;
  label: string;
  shortLabel: string;
};

export const POSITIONS_PERIOD_OPTIONS: readonly PeriodOption[] = [
  { value: 'yesterday', label: 'Yesterday (UTC)', shortLabel: 'Yday' },
  { value: 'day', label: '24 hours', shortLabel: '24H' },
  { value: 'week', label: '7 days', shortLabel: '7D' },
  { value: 'month', label: '30 days', shortLabel: '30D' },
  { value: 'threemonth', label: '3 months', shortLabel: '3M' },
  { value: 'sixmonth', label: '6 months', shortLabel: '6M' },
  { value: 'all', label: 'All time', shortLabel: 'All' },
];

export const getPositionsPeriodLabel = (period: EarningsPeriod): string =>
  POSITIONS_PERIOD_OPTIONS.find((option) => option.value === period)?.label ?? period;

export const getPositionsPeriodShortLabel = (period: EarningsPeriod): string =>
  POSITIONS_PERIOD_OPTIONS.find((option) => option.value === period)?.shortLabel ?? period;

export function EarningsPeriodRange({ startTimestamp, endTimestamp }: EarningsTimeRange) {
  const timeZone = useAppSettings((state) => state.timeZone);
  const period = formatCompactTimeRange(new Date(startTimestamp * 1000), new Date(endTimestamp * 1000), timeZone);
  if (!period) return '—';
  return (
    <>
      {period.range}
      {period.zone && <span className="text-xs text-secondary"> {period.zone}</span>}
    </>
  );
}

type PositionsPeriodSettingsButtonProps = {
  period: EarningsPeriod;
  onPeriodChange: (period: EarningsPeriod) => void;
  className?: string;
};

export function PositionsPeriodSettingsButton({ period, onPeriodChange, className }: PositionsPeriodSettingsButtonProps) {
  const { isOpen, onOpen, onOpenChange } = useDisclosure();
  const selectedLabel = getPositionsPeriodLabel(period);
  const buttonLabel = period === 'yesterday' ? selectedLabel : getPositionsPeriodShortLabel(period);

  const start = getPeriodTimestamp('yesterday');
  const button = (
    <Button
      variant="surface"
      size="xs"
      className={cn('h-5 min-w-0 px-1.5 text-[11px] font-normal leading-none text-secondary shadow-none focus-visible:ring-2', className)}
      onClick={onOpen}
      aria-label={`Analytics period settings, currently ${selectedLabel}`}
    >
      {buttonLabel}
    </Button>
  );

  return (
    <>
      {period === 'yesterday' ? (
        <Tooltip
          className="px-3 py-2"
          content={
            <EarningsPeriodRange
              startTimestamp={start}
              endTimestamp={start + 86_400}
            />
          }
        >
          <span className="inline-flex">{button}</span>
        </Tooltip>
      ) : (
        button
      )}
      <Modal
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        size="md"
        backdrop="opaque"
        zIndex="settings"
      >
        {(close) => (
          <>
            <ModalHeader
              variant="compact"
              title="Analytics Period"
              onClose={close}
            />
            <ModalBody
              variant="compact"
              className="gap-2"
            >
              <div
                role="radiogroup"
                aria-label="Analytics period"
                className="flex flex-col gap-1"
              >
                {POSITIONS_PERIOD_OPTIONS.map((option) => {
                  const selected = option.value === period;

                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => onPeriodChange(option.value)}
                      className={cn(
                        'flex items-center justify-between rounded-sm px-3 py-2 text-left transition-colors',
                        selected ? 'bg-hovered text-primary' : 'text-secondary hover:bg-hovered',
                      )}
                    >
                      <span className="text-sm">{option.label}</span>
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-sm text-xs text-secondary">
                        {selected ? <CheckIcon className="h-3.5 w-3.5 text-[var(--palette-orange)]" /> : option.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </ModalBody>
            <ModalFooter className="justify-end">
              <Button
                variant="primary"
                size="sm"
                onClick={close}
              >
                Done
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </>
  );
}

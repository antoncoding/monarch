import { useState } from 'react';
import { FiSliders } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { IconSwitch } from '@/components/ui/icon-switch';
import { Input } from '@/components/ui/input';
import { Modal, ModalBody, ModalHeader, type ModalZIndex } from '@/components/common/Modal';
import { useRateLabel } from '@/hooks/useRateLabel';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { COLUMN_DESCRIPTIONS, COLUMN_LABELS, DEFAULT_COLUMN_VISIBILITY, type ColumnVisibility } from './column-visibility';

type MarketSettingsModalProps = {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  zIndex?: ModalZIndex;
  allowAuto?: boolean;
};

export default function MarketSettingsModal({ isOpen, onOpenChange, zIndex = 'settings', allowAuto = false }: MarketSettingsModalProps) {
  const { columnVisibility, setColumnVisibility, entriesPerPage, setEntriesPerPage, autoPageSize, setAutoPageSize } =
    useMarketPreferences();
  const { short: rateShort } = useRateLabel();

  const [customEntries, setCustomEntries] = useState(entriesPerPage.toString());

  const automatic = allowAuto && autoPageSize;
  const rowCount = Number(customEntries);
  const validRowCount = Number.isSafeInteger(rowCount) && rowCount > 0;
  const rateWord = rateShort === 'APR' ? 'rate' : 'yield';

  const getLabel = (key: keyof ColumnVisibility): string => {
    if (key === 'supplyAPY') return `Supply ${rateShort}`;
    if (key === 'borrowAPY') return `Borrow ${rateShort}`;
    return COLUMN_LABELS[key];
  };

  const getDescription = (key: keyof ColumnVisibility): string => {
    if (key === 'supplyAPY') return `Annual percentage ${rateWord} for suppliers`;
    if (key === 'borrowAPY') return `Annual percentage ${rateWord} for borrowers`;
    return COLUMN_DESCRIPTIONS[key];
  };

  const columnKeys = Object.keys(COLUMN_LABELS) as (keyof ColumnVisibility)[];

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      backdrop="blur"
      size="md"
      zIndex={zIndex}
    >
      {(onClose) => (
        <>
          <ModalHeader
            title="Table Preferences"
            description="Configure column visibility and pagination"
            mainIcon={<FiSliders className="h-5 w-5" />}
            onClose={onClose}
          />
          <ModalBody className="flex flex-col gap-4">
            <div className="space-y-3 border-b border-border pb-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-normal">Rows per page</h3>
                  <p className="mt-1 text-xs text-secondary">
                    {automatic ? 'Fit complete rows to the window.' : 'Use a fixed number of rows.'}
                  </p>
                </div>
                {allowAuto && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="market-auto-rows"
                      className="cursor-pointer text-sm"
                    >
                      Auto
                    </label>
                    <IconSwitch
                      id="market-auto-rows"
                      aria-label="Automatic rows per page"
                      selected={autoPageSize}
                      onChange={setAutoPageSize}
                      size="xs"
                    />
                  </div>
                )}
              </div>
              {!automatic && (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (validRowCount) setEntriesPerPage(rowCount);
                  }}
                >
                  <Input
                    aria-label="Entries per page"
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={customEntries}
                    onChange={(event) => setCustomEntries(event.target.value)}
                    size="sm"
                    className="flex-1"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!validRowCount || rowCount === entriesPerPage}
                  >
                    Update
                  </Button>
                </form>
              )}
            </div>
            <div className="flex flex-col gap-4">
              <h3 className="text-xs uppercase text-secondary">Visible Columns</h3>
              <div className="flex flex-col gap-1">
                {columnKeys.map((key) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-4 py-1"
                  >
                    <label
                      htmlFor={`col-${key}`}
                      className="flex-grow cursor-pointer"
                    >
                      <p className="text-sm font-medium text-primary">{getLabel(key)}</p>
                      <p className="text-xs text-secondary">{getDescription(key)}</p>
                    </label>
                    <IconSwitch
                      id={`col-${key}`}
                      selected={columnVisibility[key] ?? DEFAULT_COLUMN_VISIBILITY[key] ?? false}
                      onChange={(value) => setColumnVisibility((prev) => ({ ...prev, [key]: value }))}
                      size="xs"
                      color="primary"
                      aria-label={`Toggle ${COLUMN_LABELS[key]} column`}
                    />
                  </div>
                ))}
              </div>
            </div>
          </ModalBody>
        </>
      )}
    </Modal>
  );
}

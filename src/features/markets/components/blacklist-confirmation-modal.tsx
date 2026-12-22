'use client';

import { Description } from '@radix-ui/react-dialog';
import { IoWarningOutline } from 'react-icons/io5';
import { Button } from '@/components/ui/button';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/components/common/Modal';
import { MarketIdentity } from '@/features/markets/components/market-identity';
import { useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';
import type { Market } from '@/utils/types';

type BlacklistConfirmationModalProps = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  market: Market | null;
};

export function BlacklistConfirmationModal({ isOpen, onOpenChange, onConfirm, market }: BlacklistConfirmationModalProps) {
  const showBlacklistedPositions = useBlacklistedMarkets((state) => state.showBlacklistedPositions);
  if (!market) return null;

  const handleConfirm = () => {
    onConfirm();
    onOpenChange(false);
  };

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      size="md"
      title="Blacklist Market"
    >
      <ModalHeader
        variant="compact"
        mainIcon={<IoWarningOutline className="h-5 w-5 text-orange-500" />}
        title="Blacklist Market"
        description="Hide this market from market lists for all accounts in this browser."
        className="border-b border-primary/10"
        onClose={() => onOpenChange(false)}
      />
      <ModalBody
        variant="compact"
        className="py-6"
      >
        <div className="flex flex-col gap-4">
          <div className="bg-hovered rounded p-1">
            <div className="flex flex-col gap-1">
              <MarketIdentity
                market={market}
                chainId={market.morphoBlue.chain.id}
                showId
              />
            </div>
          </div>

          <div className="flex items-start gap-2 rounded bg-orange-500/10 p-3">
            <IoWarningOutline className="mt-0.5 h-4 w-4 flex-shrink-0 text-orange-500" />
            <Description className="text-xs text-secondary">
              {showBlacklistedPositions
                ? 'This market will still count toward deposits, debt and average APR/APY. Use the eye on Positions to hide all blacklisted positions.'
                : 'This market will be hidden from Positions and excluded from deposits, debt and average APR/APY. Any deposits and debt remain open.'}
            </Description>
          </div>
        </div>
      </ModalBody>
      <ModalFooter className="border-t border-primary/10">
        <Button
          variant="default"
          size="md"
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          onClick={handleConfirm}
        >
          Blacklist Market
        </Button>
      </ModalFooter>
    </Modal>
  );
}

'use client';

import { BsArrowDownCircle, BsArrowUpCircle } from 'react-icons/bs';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useModalStore } from '@/stores/useModalStore';
import type { MarketPositionWithEarnings } from '@/utils/types';
import { PositionActionsDropdown } from './position-actions-dropdown';

type SuppliedMarketPositionActionsDropdownProps = {
  position: MarketPositionWithEarnings;
  isOwner: boolean;
  isActiveSupply: boolean;
  refetch: (onSuccess?: () => void) => Promise<void>;
};

export function SuppliedMarketPositionActionsDropdown({
  position,
  isOwner,
  isActiveSupply,
  refetch,
}: SuppliedMarketPositionActionsDropdownProps) {
  const { open } = useModalStore();
  const handleWithdrawClick = () => {
    if (!isOwner || !isActiveSupply) return;
    open('supply', {
      market: position.market,
      position,
      defaultMode: 'withdraw',
      refetch: () => {
        void refetch();
      },
    });
  };

  const handleDepositClick = () => {
    if (!isOwner) return;

    open('supply', {
      market: position.market,
      position,
      defaultMode: 'supply',
      refetch: () => {
        void refetch();
      },
    });
  };

  return (
    <PositionActionsDropdown
      isOwner={isOwner}
      market={position.market}
    >
      <DropdownMenuItem
        onClick={handleWithdrawClick}
        startContent={<BsArrowDownCircle className="h-4 w-4" />}
        disabled={!isActiveSupply}
      >
        Withdraw
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={handleDepositClick}
        startContent={<BsArrowUpCircle className="h-4 w-4" />}
      >
        Deposit
      </DropdownMenuItem>
    </PositionActionsDropdown>
  );
}

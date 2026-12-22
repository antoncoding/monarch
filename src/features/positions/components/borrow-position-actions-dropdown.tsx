'use client';

import { BsArrowDownLeftCircle, BsArrowUpRightCircle } from 'react-icons/bs';
import { TbAdjustmentsHorizontal } from 'react-icons/tb';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import type { Market } from '@/utils/types';
import { PositionActionsDropdown } from './position-actions-dropdown';

type BorrowPositionActionsDropdownProps = {
  market: Market;
  isOwner: boolean;
  isActiveDebt: boolean;
  onBorrowMoreClick: () => void;
  onRepayClick: () => void;
  onAdjustLeverageClick: () => void;
};

export function BorrowPositionActionsDropdown({
  market,
  isOwner,
  isActiveDebt,
  onBorrowMoreClick,
  onRepayClick,
  onAdjustLeverageClick,
}: BorrowPositionActionsDropdownProps) {
  return (
    <PositionActionsDropdown
      isOwner={isOwner}
      market={market}
    >
      <DropdownMenuItem
        onClick={onBorrowMoreClick}
        startContent={<BsArrowDownLeftCircle className="h-4 w-4" />}
      >
        Borrow More
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={onRepayClick}
        startContent={<BsArrowUpRightCircle className="h-4 w-4" />}
      >
        {isActiveDebt ? 'Repay' : 'Manage'}
      </DropdownMenuItem>
      {isActiveDebt && (
        <DropdownMenuItem
          onClick={onAdjustLeverageClick}
          startContent={<TbAdjustmentsHorizontal className="h-4 w-4" />}
        >
          Adjust Leverage
        </DropdownMenuItem>
      )}
    </PositionActionsDropdown>
  );
}

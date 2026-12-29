'use client';

import { type ReactNode, useState } from 'react';
import { AiOutlineStop } from 'react-icons/ai';
import { IoEllipsisHorizontal } from 'react-icons/io5';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { BlacklistConfirmationModal } from '@/features/markets/components/blacklist-confirmation-modal';
import { useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';
import { useModalStore } from '@/stores/useModalStore';
import type { Market } from '@/utils/types';

type PositionActionsDropdownProps = {
  isOwner: boolean;
  market?: Market;
  children?: ReactNode;
};

function BlacklistAction({ market, onBlacklist }: { market?: Market; onBlacklist: () => void }) {
  const open = useModalStore((state) => state.open);
  const blacklisted = useBlacklistedMarkets(
    (state) => market && (state.isDefaultBlacklisted(market.uniqueKey) || state.isCustomBlacklisted(market.uniqueKey)),
  );
  // A grouped asset row may represent many markets. Never blacklist the entire group.
  const manage = !market || blacklisted;

  return (
    <DropdownMenuItem
      onSelect={
        manage ? () => open('monarchSettings', { initialCategory: 'preferences', initialDetailView: 'blacklisted-markets' }) : onBlacklist
      }
      startContent={<AiOutlineStop className="h-4 w-4" />}
    >
      {manage ? 'Manage Blacklisted Markets' : 'Blacklist Market'}
    </DropdownMenuItem>
  );
}

export function PositionActionsDropdown({ isOwner, market, children }: PositionActionsDropdownProps) {
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-secondary hover:bg-hovered data-[state=open]:bg-primary/10"
            aria-label="Position actions"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <IoEllipsisHorizontal className="h-3 w-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onClick={(event) => event.stopPropagation()}
        >
          {isOwner && children && (
            <>
              {children}
              <DropdownMenuSeparator />
            </>
          )}
          <BlacklistAction
            market={market}
            onBlacklist={() => setConfirming(true)}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {confirming && market && (
        <BlacklistConfirmationModal
          isOpen
          onOpenChange={setConfirming}
          onConfirm={() => useBlacklistedMarkets.getState().addBlacklistedMarket(market.uniqueKey, market.morphoBlue.chain.id)}
          market={market}
        />
      )}
    </>
  );
}

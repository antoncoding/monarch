'use client';

import type React from 'react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AiOutlineStop } from 'react-icons/ai';
import { GoStarFill, GoStar, GoGraph } from 'react-icons/go';
import { IoEllipsisHorizontal } from 'react-icons/io5';
import { BsArrowUpCircle, BsArrowDownLeftCircle } from 'react-icons/bs';
import { TbTrendingUp } from 'react-icons/tb';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import type { Market, MarketPosition } from '@/utils/types';
import { BlacklistAssetsModal } from './blacklist-assets-modal';
import { BlacklistConfirmationModal } from './blacklist-confirmation-modal';
import { useModal } from '@/hooks/useModal';
import { useStyledToast } from '@/hooks/useStyledToast';
import { useMarketPreferences } from '@/stores/useMarketPreferences';
import { useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';

type MarketActionsDropdownProps = {
  market: Market;
  position?: MarketPosition;
  hasBorrowPosition?: boolean;
};

export function MarketActionsDropdown({ market, position, hasBorrowPosition = false }: MarketActionsDropdownProps) {
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isAssetsModalOpen, setIsAssetsModalOpen] = useState(false);
  const { open: openModal } = useModal();
  const { starredMarkets, starMarket, unstarMarket } = useMarketPreferences();
  const { isCustomBlacklisted, addBlacklistedMarket } = useBlacklistedMarkets();
  const { success: toastSuccess } = useStyledToast();

  const router = useRouter();
  const isStared = starredMarkets.includes(market.uniqueKey);
  const isPersonallyBlacklisted = isCustomBlacklisted(market.uniqueKey);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Stop propagation on keyboard events too
    e.stopPropagation();
  };

  const handleConfirmBlacklist = () => {
    addBlacklistedMarket(market.uniqueKey, market.morphoBlue.chain.id);
  };

  const onMarketClick = () => {
    const marketPath = `/market/${market.morphoBlue.chain.id}/${market.uniqueKey}`;
    router.push(marketPath);
  };

  const handleOpenLeverage = () => {
    openModal('leverage', {
      market,
      intent: hasBorrowPosition ? 'adjust' : undefined,
    });
  };
  const leverageActionLabel = hasBorrowPosition ? 'Adjust Leverage' : 'Leverage';

  return (
    <div
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      role="button"
      tabIndex={-1}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Actions for ${market.loanAsset.symbol} / ${market.collateralAsset.symbol}`}
            className="size-7 data-[state=open]:bg-primary/15"
          >
            <IoEllipsisHorizontal className="h-3 w-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-52"
        >
          <DropdownMenuLabel className="text-xs text-secondary">
            {market.loanAsset.symbol} / {market.collateralAsset.symbol}
          </DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => {
              openModal('supply', { market, position });
            }}
            startContent={<BsArrowUpCircle className="h-4 w-4" />}
          >
            Supply
          </DropdownMenuItem>
          {position && BigInt(position.state.supplyAssets) > 0n && (
            <DropdownMenuItem
              onSelect={() => openModal('supply', { market, position, defaultMode: 'withdraw' })}
              startContent={<BsArrowDownLeftCircle />}
            >
              Withdraw
            </DropdownMenuItem>
          )}

          <DropdownMenuItem
            onClick={() => {
              openModal('borrow', { market });
            }}
            startContent={<BsArrowDownLeftCircle className="h-4 w-4" />}
          >
            Borrow
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={handleOpenLeverage}
            startContent={<TbTrendingUp className="h-4 w-4" />}
          >
            {leverageActionLabel}
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => {
              onMarketClick();
            }}
            startContent={<GoGraph className="h-4 w-4" />}
          >
            View Market
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => {
              if (isStared) {
                unstarMarket(market.uniqueKey);
                toastSuccess('Market unstarred', 'Removed from favorites');
              } else {
                starMarket(market.uniqueKey);
                toastSuccess('Market starred', 'Added to favorites');
              }
            }}
            startContent={isStared ? <GoStarFill className="h-4 w-4" /> : <GoStar className="h-4 w-4" />}
          >
            {isStared ? 'Unstar' : 'Star'}
          </DropdownMenuItem>

          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => setIsConfirmModalOpen(true)}
            startContent={<AiOutlineStop className="h-4 w-4" />}
            disabled={isPersonallyBlacklisted}
          >
            {isPersonallyBlacklisted ? 'Blacklisted' : 'Blacklist'}
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => setIsAssetsModalOpen(true)}
            startContent={<AiOutlineStop className="h-4 w-4" />}
          >
            Blacklist Assets
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <BlacklistConfirmationModal
        isOpen={isConfirmModalOpen}
        onOpenChange={setIsConfirmModalOpen}
        onConfirm={handleConfirmBlacklist}
        market={market}
      />
      <BlacklistAssetsModal
        isOpen={isAssetsModalOpen}
        onOpenChange={setIsAssetsModalOpen}
        market={market}
      />
    </div>
  );
}

'use client';

import { useLiveModalMarket } from '@/hooks/useMarketData';
import { useCallback } from 'react';
import { useConnection } from 'wagmi';
import type { Market } from '@/utils/types';
import { useMarketLiquiditySourcing } from '@/hooks/useMarketLiquiditySourcing';
import { useOraclePrice } from '@/hooks/useOraclePrice';
import useUserPosition from '@/hooks/useUserPosition';
import { BorrowModal } from './borrow-modal';

type BorrowModalGlobalProps = {
  market: Market;
  defaultMode?: 'borrow' | 'repay';
  toggleBorrowRepay?: boolean;
  refetch?: () => void;
  isMarketPage?: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Global BorrowModal wrapper that fetches oracle price and user position automatically.
 * Used by the ModalRenderer via the modal registry.
 */
export function BorrowModalGlobal({
  market: initialMarket,
  defaultMode,
  toggleBorrowRepay,
  refetch: externalRefetch,
  isMarketPage,
  onOpenChange,
}: BorrowModalGlobalProps): JSX.Element {
  const { market, retryQuote } = useLiveModalMarket(initialMarket);
  const { address } = useConnection();
  const chainId = market.morphoBlue.chain.id;
  const liquiditySourcing = useMarketLiquiditySourcing(isMarketPage ? market : undefined, chainId);

  const { price: oraclePrice } = useOraclePrice({
    oracle: market.oracleAddress,
    chainId,
  });

  const { position, refetch: refetchPosition } = useUserPosition(address, market);

  const handleRefetch = useCallback(() => {
    refetchPosition();
    externalRefetch?.();
  }, [refetchPosition, externalRefetch]);

  return (
    <BorrowModal
      market={market}
      retryQuote={retryQuote}
      onOpenChange={onOpenChange}
      oraclePrice={oraclePrice}
      refetch={handleRefetch}
      position={position}
      defaultMode={defaultMode}
      toggleBorrowRepay={toggleBorrowRepay}
      liquiditySourcing={isMarketPage ? liquiditySourcing : undefined}
    />
  );
}

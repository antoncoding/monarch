import { useEffect } from 'react';
import { useModalStore } from '@/stores/useModalStore';
import type { GroupedPosition } from '@/utils/types';

type AccountPosition = GroupedPosition & { account?: string };

// The modal store holds the props from the click. Forward subsequent position
// updates to the same dialog instance so drafts survive a balance refresh.
export function useRebalanceModal(positions: AccountPosition[], account: string, refetch: () => Promise<void>) {
  useEffect(() => {
    const store = useModalStore.getState();
    const active = store.getModalProps('rebalance');
    if (!active) return;
    const current = positions.find(
      (position) =>
        (position.account ?? account).toLowerCase() === active.owner &&
        position.chainId === active.groupedPosition.chainId &&
        position.loanAssetAddress.toLowerCase() === active.groupedPosition.loanAssetAddress.toLowerCase(),
    );
    if (current && !current.markets.some((p) => p.isIndexed) && current !== active.groupedPosition)
      store.update('rebalance', { groupedPosition: current });
  }, [positions, account]);

  return (groupedPosition: AccountPosition) => {
    if (groupedPosition.markets.some((p) => p.isIndexed)) return;
    useModalStore.getState().open('rebalance', {
      owner: (groupedPosition.account ?? account).toLowerCase(),
      groupedPosition,
      refetch,
    });
  };
}

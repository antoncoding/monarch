import type { GroupedPosition, Market } from '@/utils/types';
import { RebalanceActionRow } from './rebalance-action-row';

type RebalanceActionInputProps = {
  amount: string;
  pendingDelta: bigint;
  setAmount: (amount: string) => void;
  selectedFromMarketUniqueKey: string;
  selectedToMarketUniqueKey: string;
  groupedPosition: GroupedPosition;
  eligibleMarkets: Market[];
  onAddAction: () => void;
  onToMarketClick: () => void;
  onClearToMarket?: () => void;
};

export function RebalanceActionInput({
  amount,
  pendingDelta,
  setAmount,
  selectedFromMarketUniqueKey,
  selectedToMarketUniqueKey,
  groupedPosition,
  eligibleMarkets,
  onAddAction,
  onToMarketClick,
  onClearToMarket,
}: RebalanceActionInputProps) {
  const selectedFromMarket = groupedPosition.markets.find((p) => p.market.uniqueKey === selectedFromMarketUniqueKey)?.market;

  const selectedToMarket = eligibleMarkets.find((m) => m.uniqueKey === selectedToMarketUniqueKey);

  return (
    <div className="mb-4 rounded-lg border border-border bg-hovered p-3">
      <RebalanceActionRow
        mode="input"
        fromMarket={selectedFromMarket}
        toMarket={selectedToMarket}
        amount={amount}
        pendingDelta={pendingDelta}
        groupedPosition={groupedPosition}
        onAmountChange={setAmount}
        onToMarketClick={onToMarketClick}
        onClearToMarket={onClearToMarket}
        onAddAction={onAddAction}
        isAddDisabled={!amount || !selectedFromMarketUniqueKey || !selectedToMarketUniqueKey}
      />
    </div>
  );
}

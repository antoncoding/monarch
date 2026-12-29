import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeftIcon, ArrowRightIcon } from '@radix-ui/react-icons';
import { formatUnits } from 'viem';
import { useConnection } from 'wagmi';
import { Button } from '@/components/ui/button';
import { ExecuteTransactionButton } from '@/components/ui/ExecuteTransactionButton';
import type { Market } from '@/utils/types';

type ReviewActionProps = {
  market: Market;
  action: 'Supply' | 'Withdraw';
  amount: bigint;
  symbol?: string;
  recipient?: string;
  sourcing?: ReactNode;
  disabled: boolean;
  isLoading: boolean;
  onConfirm: () => void;
  children: ReactNode;
};

export function ReviewAction({
  market,
  action,
  amount,
  symbol,
  recipient,
  sourcing,
  disabled,
  isLoading,
  onConfirm,
  children,
}: ReviewActionProps) {
  const { address } = useConnection();
  // A changed account, market, amount or destination always needs a fresh review.
  const context = [address, market.morphoBlue.chain.id, market.uniqueKey, action, amount, symbol, recipient].join(':');
  const [reviewed, setReviewed] = useState<string>();
  const withdraw = action === 'Withdraw';
  const label = withdraw ? 'withdrawal' : 'supply';
  const reviewing = reviewed === context && !disabled;
  useEffect(() => {
    if (!reviewing && reviewed !== undefined) setReviewed(undefined);
  }, [reviewed, reviewing]);
  return (
    <>
      <div hidden={reviewing}>{children}</div>
      {reviewing && (
        <section
          aria-label={`Review ${label}`}
          className="space-y-3 rounded-lg border border-border bg-hovered p-4 text-sm"
        >
          <h3 className="font-zen text-lg font-normal">Review {label}</h3>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-secondary">Amount</span>
            <strong className="break-all text-right text-lg font-normal tabular-nums">
              {formatUnits(amount, market.loanAsset.decimals)} {symbol ?? market.loanAsset.symbol}
            </strong>
          </div>
          <div className="space-y-1 border-t border-dashed border-border pt-3">
            <span className="text-secondary">{withdraw ? 'Recipient' : 'From wallet'}</span>
            <p className="break-all font-monospace text-xs">{recipient ?? address}</p>
          </div>
          {sourcing}
        </section>
      )}
      <div className="mt-4 flex items-center justify-end gap-2">
        {reviewing && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => setReviewed(undefined)}
            disabled={isLoading}
            className="mr-auto"
          >
            <ArrowLeftIcon />
            Back to edit
          </Button>
        )}
        <ExecuteTransactionButton
          key={reviewing ? 'confirm' : 'review'}
          type="button"
          targetChainId={market.morphoBlue.chain.id}
          onClick={reviewing ? onConfirm : () => setReviewed(context)}
          isLoading={isLoading}
          disabled={disabled}
          variant="primary"
          className="min-w-32"
        >
          {reviewing ? (
            action
          ) : (
            <span className="inline-flex items-center gap-2">
              Review {label}
              <ArrowRightIcon />
            </span>
          )}
        </ExecuteTransactionButton>
      </div>
    </>
  );
}

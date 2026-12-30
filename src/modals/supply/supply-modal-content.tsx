import { useCallback } from 'react';
import { ExecuteTransactionButton } from '@/components/ui/ExecuteTransactionButton';
import { IconSwitch } from '@/components/ui/icon-switch';
import { RefetchIcon } from '@/components/ui/refetch-icon';
import Input from '@/components/Input/Input';
import { useSupplyMarket } from '@/hooks/useSupplyMarket';
import { formatBalance } from '@/utils/balance';
import { getNativeTokenSymbol } from '@/utils/networks';
import { isWrappedNativeToken } from '@/utils/tokens';
import type { Market } from '@/utils/types';
import { useModal } from '@/hooks/useModal';
import { RiSparklingFill } from 'react-icons/ri';
import { MONARCH_PRIMARY } from '@/constants/chartColors';
import { TokenIcon } from '@/components/shared/token-icon';

type SupplyModalContentProps = {
  market: Market;
  onClose: () => void;
  refetch: () => void;

  // should still be trigger when amount > max balance, to show preview
  onAmountChange?: (amount: bigint | undefined) => void;
};

export function SupplyModalContent({ onClose, market, refetch, onAmountChange }: SupplyModalContentProps): JSX.Element {
  const { open: openModal } = useModal();

  const onSuccess = useCallback(() => {
    onClose();
    refetch();
  }, [onClose, refetch]);

  // Use the hook to handle all supply logic
  const {
    supplyAmount,
    setSupplyAmount,
    inputError,
    setInputError,
    useEth,
    setUseEth,
    transaction,
    tokenBalance,
    ethBalance,
    isLoadingPermit2,
    supplyPending,
    supply,
    permit2Unavailable,
    withPermit2,
    onPermit2Change,
    refetch: refetchBalance,
    isRefetchingBalance,
  } = useSupplyMarket(market, onSuccess);
  const availableBalance = (useEth ? ethBalance : tokenBalance) ?? 0n;

  // Handle supply amount change
  const handleSupplyAmountChange = useCallback(
    (amount: bigint) => {
      setSupplyAmount(amount);
      onAmountChange?.(amount);
    },
    [setSupplyAmount, onAmountChange],
  );

  const handleSupply = useCallback(() => {
    void supply();
  }, [supply]);

  return (
    <>
      {!transaction?.isModalVisible && (
        <div className="flex flex-col">
          <div className="space-y-3">
            <div className="mb-3 flex items-center justify-end gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    openModal('bridgeSwap', {
                      defaultTargetToken: {
                        address: market.loanAsset.address,
                        symbol: market.loanAsset.symbol,
                        chainId: market.morphoBlue.chain.id,
                        decimals: market.loanAsset.decimals,
                      },
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs text-secondary transition hover:opacity-70"
                >
                  <span>Swap to {market.loanAsset.symbol}</span>
                  <RiSparklingFill
                    className="h-3 w-3"
                    color={MONARCH_PRIMARY}
                  />
                </button>
                {isWrappedNativeToken(market.loanAsset.address, market.morphoBlue.chain.id) && (
                  <div className="flex items-center gap-2">
                    <div className="text-xs text-secondary">Use {getNativeTokenSymbol(market.morphoBlue.chain.id)}</div>
                    <IconSwitch
                      size="sm"
                      selected={useEth}
                      onChange={setUseEth}
                      thumbIcon={null}
                      classNames={{
                        wrapper: 'w-9 h-4 mr-0',
                        thumb: 'w-3 h-3',
                      }}
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-hovered px-3 py-2.5">
              <p className="mb-1 text-xs font-medium text-secondary">Amount</p>
              <Input
                ariaLabel="Supply amount"
                decimals={market.loanAsset.decimals}
                max={availableBalance}
                setValue={handleSupplyAmountChange}
                setError={(error: string | null) => {
                  if (typeof error === 'string' && !error.includes("You don't have any supplied assets")) {
                    setInputError(error);
                  } else {
                    setInputError(null);
                  }
                }}
                exceedMaxErrMessage={supplyAmount > availableBalance ? 'Insufficient Balance' : undefined}
                value={supplyAmount}
                embedded
                inputClassName="h-12 text-xl"
                endAdornment={
                  <TokenIcon
                    address={market.loanAsset.address}
                    chainId={market.morphoBlue.chain.id}
                    symbol={market.loanAsset.symbol}
                    width={16}
                    height={16}
                  />
                }
              />
              <div className="mt-1 flex items-center justify-end gap-2 text-xs text-secondary">
                <p>
                  Balance: {useEth ? formatBalance(ethBalance ?? 0n, 18) : formatBalance(tokenBalance ?? 0n, market.loanAsset.decimals)}{' '}
                  {useEth ? getNativeTokenSymbol(market.morphoBlue.chain.id) : market.loanAsset.symbol}
                </p>
                <button
                  type="button"
                  onClick={() => void refetchBalance()}
                  className="opacity-50 transition hover:opacity-100"
                  aria-label="Refetch balance"
                >
                  <RefetchIcon isLoading={isRefetchingBalance} />
                </button>
              </div>
              {inputError && !inputError.includes("You don't have any supplied assets") && (
                <p className="mt-1 text-right text-xs text-red-500 transition-opacity duration-200 ease-in-out">{inputError}</p>
              )}
            </div>
          </div>
          {onPermit2Change && (
            <div className="mt-3 flex items-center justify-end gap-2 text-xs text-secondary">
              Use Permit2
              <IconSwitch
                size="sm"
                aria-label="Use Permit2 for this supply"
                selected={withPermit2}
                onChange={onPermit2Change}
                disabled={supplyPending}
                thumbIcon={null}
              />
            </div>
          )}
          {permit2Unavailable && (
            <p
              role="alert"
              className="mt-3 text-xs text-secondary"
            >
              Permit2 signing is unavailable. You can approve just this amount of {market.loanAsset.symbol} in a separate transaction that
              costs gas.
            </p>
          )}
          <div className="mt-4 flex justify-end">
            <ExecuteTransactionButton
              type="button"
              targetChainId={market.morphoBlue.chain.id}
              onClick={handleSupply}
              isLoading={isLoadingPermit2 || supplyPending}
              disabled={inputError !== null || !supplyAmount || supplyAmount > availableBalance}
              variant="primary"
              className="min-w-32"
            >
              {permit2Unavailable ? 'Supply without Permit2' : 'Supply'}
            </ExecuteTransactionButton>
          </div>
        </div>
      )}
    </>
  );
}

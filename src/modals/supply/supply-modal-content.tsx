import { useCallback } from 'react';
import { IconSwitch } from '@/components/ui/icon-switch';
import { RefetchIcon } from '@/components/ui/refetch-icon';
import Input from '@/components/Input/Input';
import { useSupplyMarket } from '@/hooks/useSupplyMarket';
import { useAppSettings } from '@/stores/useAppSettings';
import { formatBalance } from '@/utils/balance';
import { getNativeTokenSymbol } from '@/utils/networks';
import { isWrappedNativeToken } from '@/utils/tokens';
import type { Market } from '@/utils/types';
import { ReviewAction } from './review-action';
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
  const { usePermit2: usePermit2Setting } = useAppSettings();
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
    isApproved,
    permit2Authorized,
    isLoadingPermit2,
    supplyPending,
    approveAndSupply,
    signAndSupply,
    refetch: refetchBalance,
    isRefetchingBalance,
  } = useSupplyMarket(market, onSuccess);

  // Handle supply amount change
  const handleSupplyAmountChange = useCallback(
    (amount: bigint) => {
      setSupplyAmount(amount);
      onAmountChange?.(amount);
    },
    [setSupplyAmount, onAmountChange],
  );

  // Handle supply execution
  const handleSupply = useCallback(() => {
    if ((!permit2Authorized && !useEth) || (!usePermit2Setting && !isApproved)) {
      void approveAndSupply();
    } else {
      void signAndSupply();
    }
  }, [permit2Authorized, useEth, usePermit2Setting, isApproved, approveAndSupply, signAndSupply]);
  const amountInputClassName =
    'h-12 rounded-md bg-surface px-3 py-2 text-xl font-medium tabular-nums focus-visible:ring-2 focus-visible:ring-primary';

  return (
    <>
      {!transaction?.isModalVisible && (
        <div className="flex flex-col">
          <ReviewAction
            market={market}
            action="Supply"
            amount={supplyAmount}
            symbol={useEth ? getNativeTokenSymbol(market.morphoBlue.chain.id) : market.loanAsset.symbol}
            disabled={inputError !== null || !supplyAmount || supplyAmount > (useEth ? (ethBalance ?? 0n) : (tokenBalance ?? 0n))}
            isLoading={isLoadingPermit2 || supplyPending}
            onConfirm={handleSupply}
          >
            <div className="space-y-3">
              <div className="mb-3 flex items-center justify-end gap-3 px-1">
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
                  max={useEth ? (ethBalance ?? 0n) : (tokenBalance ?? 0n)}
                  setValue={handleSupplyAmountChange}
                  setError={(error: string | null) => {
                    if (typeof error === 'string' && !error.includes("You don't have any supplied assets")) {
                      setInputError(error);
                    } else {
                      setInputError(null);
                    }
                  }}
                  exceedMaxErrMessage={
                    supplyAmount && supplyAmount > (useEth ? (ethBalance ?? 0n) : (tokenBalance ?? 0n)) ? 'Insufficient Balance' : undefined
                  }
                  value={supplyAmount}
                  inputClassName={amountInputClassName}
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
          </ReviewAction>
        </div>
      )}
    </>
  );
}

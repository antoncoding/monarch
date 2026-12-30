// Import the necessary hooks
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import { type Address, encodeFunctionData, getAddress, isAddress, zeroAddress } from 'viem';
import { useConnection, useSwitchChain } from 'wagmi';
import morphoAbi from '@/abis/morpho';
import { publicAllocatorAbi } from '@/abis/public-allocator';
import Input from '@/components/Input/Input';
import { ExecuteTransactionButton } from '@/components/ui/ExecuteTransactionButton';
import { isUnsupportedWalletMethod, toUserFacingTransactionErrorMessage } from '@/utils/transaction-errors';
import { getWalletConnectMethods, RECONNECT_WALLET_MESSAGE } from '@/utils/wallet-session';
import { useStyledToast } from '@/hooks/useStyledToast';
import { useTransactionWithToast } from '@/hooks/useTransactionWithToast';
import { useTransactionTracking } from '@/hooks/useTransactionTracking';
import { formatBalance, formatReadable, min } from '@/utils/balance';
import { getMorphoAddress } from '@/utils/morpho';
import { PUBLIC_ALLOCATOR_ADDRESSES } from '@/constants/public-allocator';
import type { SupportedNetworks } from '@/utils/networks';
import type { Market, MarketPosition } from '@/utils/types';
import type { LiquiditySourcingResult } from '@/hooks/useMarketLiquiditySourcing';
import { TokenIcon } from '@/components/shared/token-icon';

export type WithdrawStepType = 'sourcing' | 'withdrawing';

const WITHDRAW_STEPS_WITH_SOURCING = [
  { id: 'sourcing', title: 'Source Liquidity', description: 'Moving liquidity via the Public Allocator' },
  { id: 'withdrawing', title: 'Withdraw', description: 'Withdrawing assets from the market' },
];

const WITHDRAW_STEPS_DIRECT = [{ id: 'withdrawing', title: 'Withdraw', description: 'Withdrawing assets from the market' }];

type WithdrawPhase = 'idle' | 'sourcing' | 'withdrawing';

type WithdrawModalContentProps = {
  position?: MarketPosition | null;
  market?: Market;
  onClose: () => void;
  refetch: () => void;
  onAmountChange?: (amount: bigint) => void;
  liquiditySourcing?: LiquiditySourcingResult;
};

export function WithdrawModalContent({
  position,
  market,
  onClose,
  refetch,
  onAmountChange,
  liquiditySourcing,
}: WithdrawModalContentProps): JSX.Element {
  const toast = useStyledToast();
  const [inputError, setInputError] = useState<string | null>(null);
  const [withdrawAmount, setWithdrawAmount] = useState<bigint>(BigInt(0));
  const [withdrawPhase, setWithdrawPhase] = useState<WithdrawPhase>('idle');
  const [showRecipientInput, setShowRecipientInput] = useState(false);
  const [recipientInput, setRecipientInput] = useState('');

  // Transaction tracking for ProcessModal
  const tracking = useTransactionTracking('withdraw');

  // Notify parent component when withdraw amount changes
  const handleWithdrawAmountChange = useCallback(
    (amount: bigint) => {
      setWithdrawAmount(amount);
      onAmountChange?.(amount);
    },
    [onAmountChange],
  );
  const { address: account, chainId, connector } = useConnection();
  const { mutateAsync: switchChainAsync } = useSwitchChain();
  const normalizedRecipientInput = recipientInput.trim();

  const recipientAddress = useMemo(() => {
    if (!account) return null;
    if (!normalizedRecipientInput || !isAddress(normalizedRecipientInput)) return account;
    return getAddress(normalizedRecipientInput);
  }, [account, normalizedRecipientInput]);

  const invalidRecipient = !!normalizedRecipientInput && (!isAddress(normalizedRecipientInput) || normalizedRecipientInput === zeroAddress);
  // Prefer the market prop (which has fresh state) over position.market
  const activeMarket = market ?? position?.market;

  // Compute effective max amount with PA extra liquidity
  const marketLiquidity = BigInt(activeMarket?.state.liquidityAssets ?? 0);
  const extraLiquidity = liquiditySourcing?.totalAvailableExtraLiquidity ?? 0n;
  const effectiveLiquidity = marketLiquidity + extraLiquidity;
  const supplyAssets = BigInt(position?.state.supplyAssets ?? 0);
  const effectiveMax = position ? min(supplyAssets, effectiveLiquidity) : 0n;

  // Whether this withdraw needs PA sourcing
  const needsSourcing = withdrawAmount > marketLiquidity && withdrawAmount > 0n && liquiditySourcing?.canSourceLiquidity;

  // ── Transaction hook for sourcing step (Step 1) ──
  const { isConfirming: isSourceConfirming, sendTransactionAsync: sendSourceTxAsync } = useTransactionWithToast({
    toastId: 'source-liquidity-withdraw',
    pendingText: 'Sourcing Liquidity',
    successText: 'Liquidity Sourced',
    errorText: 'Failed to source liquidity',
    chainId,
    pendingDescription: 'Moving liquidity via the Public Allocator...',
    successDescription: 'Liquidity is now available. Proceeding to withdraw...',
    onSuccess: () => {
      // After sourcing succeeds, automatically trigger withdraw
      tracking.update('withdrawing');
      setWithdrawPhase('withdrawing');
    },
  });

  // ── Transaction hook for withdraw step (Step 2 or direct) ──
  const { isConfirming: isWithdrawConfirming, sendTransactionAsync: sendWithdrawTxAsync } = useTransactionWithToast({
    toastId: 'withdraw',
    pendingText: activeMarket
      ? `Withdrawing ${formatBalance(withdrawAmount, activeMarket.loanAsset.decimals)} ${activeMarket.loanAsset.symbol}`
      : '',
    successText: activeMarket ? `${activeMarket.loanAsset.symbol} Withdrawn` : '',
    errorText: 'Failed to withdraw',
    chainId,
    pendingDescription: activeMarket ? `Withdrawing from market ${activeMarket.uniqueKey.slice(2, 8)}...` : '',
    successDescription: activeMarket ? `Successfully withdrawn from market ${activeMarket.uniqueKey.slice(2, 8)}` : '',
    onSuccess: () => {
      setWithdrawPhase('idle');
      refetch();
      onClose();
    },
  });

  // ── Execute the withdraw transaction (shared between direct and 2-step flows) ──
  const executeWithdraw = useCallback(async () => {
    if (!activeMarket || !account) return;

    let assetsToWithdraw: string;
    let sharesToWithdraw: string;

    if (position) {
      const isMax = withdrawAmount.toString() === position.state.supplyAssets.toString();
      assetsToWithdraw = isMax ? '0' : withdrawAmount.toString();
      sharesToWithdraw = isMax ? position.state.supplyShares : '0';
    } else {
      assetsToWithdraw = withdrawAmount.toString();
      sharesToWithdraw = '0';
    }

    try {
      await getWalletConnectMethods(connector, activeMarket.morphoBlue.chain.id, account);
      const hash = await sendWithdrawTxAsync({
        account,
        to: getMorphoAddress(activeMarket.morphoBlue.chain.id as SupportedNetworks),
        data: encodeFunctionData({
          abi: morphoAbi,
          functionName: 'withdraw',
          args: [
            {
              loanToken: activeMarket.loanAsset.address as Address,
              collateralToken: activeMarket.collateralAsset.address as Address,
              oracle: activeMarket.oracleAddress as Address,
              irm: activeMarket.irmAddress as Address,
              lltv: BigInt(activeMarket.lltv),
            },
            BigInt(assetsToWithdraw),
            BigInt(sharesToWithdraw),
            account, // onBehalf
            recipientAddress ?? account, // receiver
          ],
        }),
        chainId: activeMarket.morphoBlue.chain.id,
      });
      if (!hash) throw new Error('No transaction hash returned. Check your wallet activity before retrying.');
      // TX submitted — ProcessModal can close, toast tracks confirmation
      tracking.complete();
    } catch (error) {
      tracking.fail();
      setWithdrawPhase('idle');
      // No pending toast exists until the wallet returns a hash.
      toast.error(
        'Withdraw failed',
        isUnsupportedWalletMethod(error, 'eth_sendTransaction')
          ? RECONNECT_WALLET_MESSAGE
          : toUserFacingTransactionErrorMessage(error, 'Check your wallet connection and try again.'),
      );
    }
  }, [account, connector, activeMarket, position, recipientAddress, withdrawAmount, sendWithdrawTxAsync, tracking, toast]);

  // ── Main withdraw handler ──
  const handleWithdraw = useCallback(async () => {
    if (!activeMarket) {
      toast.error('No market', 'Market data not available');
      return;
    }

    if (!account) {
      toast.info('No account connected', 'Please connect your wallet to continue.');
      return;
    }

    const tokenSymbol = activeMarket.loanAsset.symbol;

    if (needsSourcing && liquiditySourcing) {
      // 2-step flow: source liquidity first
      const extraNeeded = withdrawAmount - marketLiquidity;
      const reallocation = liquiditySourcing.computeReallocation(extraNeeded);

      if (!reallocation) {
        toast.error('Cannot source liquidity', 'Unable to find a vault with enough available liquidity.');
        return;
      }

      const allocatorAddress = PUBLIC_ALLOCATOR_ADDRESSES[activeMarket.morphoBlue.chain.id as SupportedNetworks];
      if (!allocatorAddress) {
        toast.error('Not supported', 'Public Allocator is not available on this network.');
        return;
      }

      // Start tracking the 2-step process modal
      tracking.start(
        WITHDRAW_STEPS_WITH_SOURCING,
        {
          title: `Withdraw ${tokenSymbol}`,
          description: 'Source liquidity, then withdraw',
          tokenSymbol,
        },
        'sourcing',
      );

      setWithdrawPhase('sourcing');

      try {
        await switchChainAsync({ chainId: activeMarket.morphoBlue.chain.id });

        // Step 1: Call reallocateTo on the public allocator contract directly
        const sortedWithdrawals = reallocation.withdrawals.map(({ marketParams, amount }) => ({
          marketParams,
          amount,
        }));

        await sendSourceTxAsync({
          to: allocatorAddress,
          data: encodeFunctionData({
            abi: publicAllocatorAbi,
            functionName: 'reallocateTo',
            args: [reallocation.vaultAddress, sortedWithdrawals, reallocation.targetMarketParams],
          }),
          value: reallocation.fee,
          chainId: activeMarket.morphoBlue.chain.id,
        });

        // onSuccess of the source tx hook will set phase to 'withdrawing'
        // and we trigger step 2 from the effect below
      } catch (error) {
        tracking.fail();
        setWithdrawPhase('idle');
        console.error('Error during liquidity sourcing:', error);
        if (error instanceof Error && !error.message.toLowerCase().includes('rejected')) {
          toast.error('Sourcing Failed', 'Failed to source liquidity from the Public Allocator.');
        }
      }
    } else {
      // Direct withdraw (no sourcing needed)
      tracking.start(
        WITHDRAW_STEPS_DIRECT,
        {
          title: `Withdraw ${tokenSymbol}`,
          tokenSymbol,
        },
        'withdrawing',
      );

      await executeWithdraw();
    }
  }, [
    account,
    activeMarket,
    needsSourcing,
    liquiditySourcing,
    withdrawAmount,
    marketLiquidity,
    executeWithdraw,
    sendSourceTxAsync,
    switchChainAsync,
    toast,
    tracking,
  ]);

  const handleWithdrawClick = useCallback(() => {
    void handleWithdraw();
  }, [handleWithdraw]);

  // Auto-trigger step 2 when sourcing completes
  const hasAutoTriggeredRef = useRef(false);
  useEffect(() => {
    if (withdrawPhase === 'withdrawing' && !isWithdrawConfirming && !hasAutoTriggeredRef.current) {
      hasAutoTriggeredRef.current = true;
      void executeWithdraw();
    }
    if (withdrawPhase === 'idle') {
      hasAutoTriggeredRef.current = false;
    }
  }, [withdrawPhase, isWithdrawConfirming, executeWithdraw]);

  // Compute the reallocation plan for display (memoized)
  const reallocationPlan = useMemo(() => {
    if (!needsSourcing || !liquiditySourcing) return null;
    const extraNeeded = withdrawAmount - marketLiquidity;
    return liquiditySourcing.computeReallocation(extraNeeded);
  }, [needsSourcing, liquiditySourcing, withdrawAmount, marketLiquidity]);

  const sourcing = needsSourcing && reallocationPlan && (
    <p className="mt-1 text-right text-xs text-blue-500">
      ⚡ Will source extra liquidity from {reallocationPlan.vaultName}
      {reallocationPlan.fee > 0n && <span className="ml-1 opacity-70">(fee: {formatBalance(reallocationPlan.fee, 18)} ETH)</span>}
    </p>
  );
  const isLoading = tracking.currentStep === 'withdrawing' || isSourceConfirming || isWithdrawConfirming;

  if (!activeMarket) {
    return (
      <div className="flex flex-col items-center justify-center py-8">
        <p className="text-center text-red-500">Market data not available</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="space-y-3">
        <div className="rounded-lg border border-border bg-hovered px-3 py-2.5">
          <p className="mb-1 text-xs font-medium text-secondary">Amount</p>
          <Input
            ariaLabel="Withdrawal amount"
            decimals={activeMarket.loanAsset.decimals}
            max={effectiveMax}
            setValue={handleWithdrawAmountChange}
            setError={setInputError}
            exceedMaxErrMessage={extraLiquidity > 0n ? 'Exceeds available liquidity (incl. PA)' : 'Insufficient Liquidity'}
            error={inputError}
            value={withdrawAmount}
            embedded
            inputClassName="h-12 text-xl"
            endAdornment={
              <TokenIcon
                address={activeMarket.loanAsset.address}
                chainId={activeMarket.morphoBlue.chain.id}
                symbol={activeMarket.loanAsset.symbol}
                width={16}
                height={16}
              />
            }
          />
          <p className="mt-1 text-right text-xs text-secondary">
            Available: {formatReadable(formatBalance(effectiveMax, activeMarket.loanAsset.decimals))} {activeMarket.loanAsset.symbol}
          </p>

          {sourcing}
        </div>

        <div className="rounded-lg border border-border bg-hovered px-3 py-2.5">
          <button
            type="button"
            onClick={() => setShowRecipientInput((current) => !current)}
            className="flex w-full items-center justify-between text-left"
            aria-expanded={showRecipientInput}
          >
            <span className="text-xs font-medium text-secondary">Recipient</span>
            <span className="ml-auto mr-2 truncate text-xs">
              {invalidRecipient
                ? 'Check address'
                : normalizedRecipientInput
                  ? `${normalizedRecipientInput.slice(0, 6)}…${normalizedRecipientInput.slice(-4)}`
                  : 'My wallet'}
            </span>
            <ChevronDownIcon className={`h-4 w-4 text-secondary transition-transform ${showRecipientInput ? 'rotate-180' : ''}`} />
          </button>

          {showRecipientInput && (
            <div className="mt-3">
              <input
                type="text"
                inputMode="text"
                value={recipientInput}
                onChange={(event) => setRecipientInput(event.target.value)}
                aria-label="Withdrawal recipient"
                aria-invalid={invalidRecipient}
                placeholder="0x…"
                className="h-10 w-full rounded border border-border bg-surface px-3 py-2 text-sm outline-hidden focus-visible:border-ring"
              />
              {invalidRecipient && (
                <p
                  role="alert"
                  className="mt-1 text-xs text-red-600 dark:text-red-400"
                >
                  Enter a valid address or clear the field to use your wallet.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="mt-4 flex justify-end">
        <ExecuteTransactionButton
          type="button"
          targetChainId={activeMarket.morphoBlue.chain.id}
          onClick={handleWithdrawClick}
          isLoading={isLoading}
          disabled={!withdrawAmount || withdrawAmount > effectiveMax || !!inputError || invalidRecipient}
          variant="primary"
          className="min-w-32"
        >
          Withdraw
        </ExecuteTransactionButton>
      </div>
    </div>
  );
}

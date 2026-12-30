import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { type Address, encodeFunctionData, erc20Abi, zeroAddress } from 'viem';
import { useQueryClient } from '@tanstack/react-query';
import { useConnection, useBalance, useConfig, useReadContract } from 'wagmi';
import { getConnection } from 'wagmi/actions';
import { waitForTransactionReceiptQueryOptions } from 'wagmi/query';
import morphoBundlerAbi from '@/abis/bundlerV2';
import { useERC20Approval } from '@/hooks/useERC20Approval';
import { usePermit2 } from '@/hooks/usePermit2';
import { useAppSettings } from '@/stores/useAppSettings';
import { useStyledToast } from '@/hooks/useStyledToast';
import { useTransactionWithToast } from '@/hooks/useTransactionWithToast';
import { useUserMarketsCache } from '@/stores/useUserMarketsCache';
import { useTransactionTracking } from '@/hooks/useTransactionTracking';
import { formatBalance } from '@/utils/balance';
import { MIN_SHARES_SLIPPAGE_AMOUNT } from '@/hooks/leverage/math';
import { getBundlerV2, MONARCH_TX_IDENTIFIER } from '@/utils/morpho';
import type { Market } from '@/utils/types';
import { PERMIT2_ADDRESS } from '@/utils/permit2';
import { readSupplyAllowance } from '@/utils/supply-approval';
import { isUnsupportedWalletMethod, toUserFacingTransactionErrorMessage } from '@/utils/transaction-errors';
import { getWalletConnectMethods, RECONNECT_WALLET_MESSAGE } from '@/utils/wallet-session';

export type SupplyStepType = 'approve' | 'signing' | 'supplying';

export type UseSupplyMarketReturn = {
  // State
  supplyAmount: bigint;
  setSupplyAmount: Dispatch<SetStateAction<bigint>>;
  inputError: string | null;
  setInputError: Dispatch<SetStateAction<string | null>>;
  useEth: boolean;
  setUseEth: Dispatch<SetStateAction<boolean>>;

  // Balance data
  tokenBalance: bigint | undefined;
  ethBalance: bigint | undefined;
  isRefetchingBalance: boolean;

  // Transaction state
  isApproved: boolean;
  permit2Authorized: boolean;
  isLoadingPermit2: boolean;
  supplyPending: boolean;

  // Transaction tracking (new unified pattern)
  transaction: ReturnType<typeof import('@/hooks/useTransactionTracking').useTransactionTracking>['transaction'];
  dismiss: () => void;
  currentStep: SupplyStepType;

  // Legacy aliases (for backward compatibility)
  showProcessModal: boolean;
  setShowProcessModal: Dispatch<SetStateAction<boolean>>;

  // Actions
  supply: () => Promise<void>;
  permit2Unavailable: boolean;
  withPermit2: boolean;
  onPermit2Change?: (enabled: boolean) => void;
  refetch: () => void;
};

export function useSupplyMarket(market: Market, onSuccess?: () => void): UseSupplyMarketReturn {
  // State
  const [supplyAmount, setSupplyAmount] = useState<bigint>(BigInt(0));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const [useEth, setUseEth] = useState<boolean>(false);
  const usePermit2Setting = useAppSettings((state) => state.usePermit2);
  const config = useConfig();
  const client = useQueryClient();

  // Transaction tracking (unified pattern)
  const tracking = useTransactionTracking('supply');
  const { start, update, complete, fail, dismiss, transaction, isVisible, currentStep: trackingStep, setModalOpen } = tracking;

  const { address: account, connector } = useConnection();
  const chainId = market.morphoBlue.chain.id;
  // Keep compatibility choices local to this dialog and wallet. Never change the global approval preference.
  const walletKey = `${connector?.uid}:${chainId}:${account}`;
  const [skipPermit2, setSkipPermit2] = useState<{ wallet: string; reason: 'manual' | 'unsupported' }>();
  const canUsePermit2 = !useEth && usePermit2Setting;
  const permit2Unavailable = canUsePermit2 && skipPermit2?.wallet === walletKey && skipPermit2.reason === 'unsupported';
  const withPermit2 = canUsePermit2 && skipPermit2?.wallet !== walletKey;
  const canTogglePermit2 = canUsePermit2 && !permit2Unavailable && connector?.type === 'walletConnect';
  const { batchAddUserMarkets } = useUserMarketsCache(account);
  const toast = useStyledToast();
  const bundlerAddress = getBundlerV2(chainId);
  const isBundlerAddressValid = bundlerAddress !== zeroAddress;
  const bundlerAddressErrorMessage = `No bundler configured for chain ${market.morphoBlue.chain.id}.`;

  // Get token balance
  const {
    data: tokenBalance,
    refetch: refetchToken,
    isFetching: isRefetchingToken,
  } = useReadContract({
    address: market.loanAsset.address as `0x${string}`,
    args: [account as `0x${string}`],
    abi: erc20Abi,
    functionName: 'balanceOf',
    chainId,
    query: {
      enabled: !!account,
    },
  });

  // Get ETH balance
  const {
    data: ethBalance,
    refetch: refetchETH,
    isFetching: isRefetchingEth,
  } = useBalance({
    address: account,
    chainId,
  });

  // Handle Permit2 authorization
  const {
    authorizePermit2,
    permit2Authorized,
    isLoading: isLoadingPermit2,
    signForBundlers,
  } = usePermit2({
    user: account,
    spender: isBundlerAddressValid ? bundlerAddress : undefined,
    token: market.loanAsset.address as `0x${string}`,
    refetchInterval: 10_000,
    chainId,
    tokenSymbol: market.loanAsset.symbol,
    amount: supplyAmount,
  });

  // Handle ERC20 approval
  const { isApproved, submitApproval } = useERC20Approval({
    chainId,
    token: market.loanAsset.address as Address,
    spender: bundlerAddress,
    amount: supplyAmount,
    tokenSymbol: market.loanAsset.symbol,
  });

  const refetch = useCallback(() => {
    void refetchToken();
    void refetchETH();
  }, [refetchETH, refetchToken]);

  // Transaction handler
  const { isConfirming: supplyPending, sendTransactionAsync } = useTransactionWithToast({
    toastId: 'supply',
    pendingText: `Supplying ${formatBalance(supplyAmount, market.loanAsset.decimals)} ${market.loanAsset.symbol}`,
    successText: `${market.loanAsset.symbol} Supplied`,
    errorText: 'Failed to supply',
    chainId,
    pendingDescription: `Supplying to market ${market.uniqueKey.slice(2, 8)}...`,
    successDescription: `Successfully supplied to market ${market.uniqueKey.slice(2, 8)}`,
    onSuccess,
  });

  // Helper to generate steps based on flow type
  const getStepsForFlow = useCallback(
    (isEth: boolean, isPermit2: boolean) => {
      if (isEth) {
        return [{ id: 'supplying', title: 'Confirm Supply', description: 'Confirm transaction in wallet to complete the supply' }];
      }
      if (isPermit2) {
        return [
          {
            id: 'approve',
            title: 'Authorize Permit2',
            description: 'Approve Permit2 in your wallet and wait for on-chain confirmation.',
          },
          { id: 'signing', title: 'Sign message in wallet', description: 'Sign the Permit2 message for this supply.' },
          { id: 'supplying', title: 'Confirm Supply', description: 'Confirm transaction in wallet to complete the supply' },
        ];
      }
      return [
        { id: 'approve', title: 'Approve Token', description: `Approve ${market.loanAsset.symbol} and wait for on-chain confirmation.` },
        { id: 'supplying', title: 'Confirm Supply', description: 'Confirm transaction in wallet to complete the supply' },
      ];
    },
    [market.loanAsset.symbol],
  );

  // Execute supply transaction
  const supply = useCallback(async () => {
    if (!account || !connector || !isBundlerAddressValid || supplyAmount <= 0n) {
      toast.error('Supply Failed', isBundlerAddressValid ? 'Connect your wallet and enter an amount.' : bundlerAddressErrorMessage);
      return;
    }
    const assertWallet = () => {
      const connection = getConnection(config);
      if (
        connection.chainId !== chainId ||
        connection.address?.toLowerCase() !== account.toLowerCase() ||
        connection.connector?.uid !== connector.uid
      ) {
        throw new Error('Wallet or network changed. Review the supply and try again.');
      }
    };

    setIsSubmitting(true);
    try {
      assertWallet();
      const methods = await getWalletConnectMethods(connector, chainId, account);
      if (withPermit2 && methods && !methods.includes('eth_signTypedData_v4')) {
        setSkipPermit2({ wallet: walletKey, reason: 'unsupported' });
        return;
      }

      const approval = {
        chainId,
        token: market.loanAsset.address as Address,
        owner: account,
        spender: withPermit2 ? PERMIT2_ADDRESS : bundlerAddress,
      } as const;
      const needsApproval = !useEth && (await readSupplyAllowance(config, client, approval)) < supplyAmount;
      assertWallet();
      start(
        getStepsForFlow(useEth, withPermit2),
        {
          title: `Supply ${market.loanAsset.symbol}`,
          description: `Supplying to market ${market.uniqueKey.slice(2, 8)}`,
          tokenSymbol: market.loanAsset.symbol,
          amount: supplyAmount,
          marketId: market.uniqueKey,
        },
        needsApproval ? 'approve' : withPermit2 ? 'signing' : 'supplying',
      );

      if (needsApproval) {
        const hash = await (withPermit2 ? authorizePermit2() : submitApproval());
        if (!hash) throw new Error('No approval hash returned. Check your wallet activity before retrying.');

        // Share the toast's receipt query. Wagmi waits for inclusion even with zero extra confirmations.
        const options = waitForTransactionReceiptQueryOptions(config, { hash, chainId, confirmations: 0 });
        try {
          await client.fetchQuery(options);
        } catch (error) {
          fail();
          toast.error('Approval failed', toUserFacingTransactionErrorMessage(error, 'Check the approval in your wallet.'), {
            toastId: 'approve',
          });
          return;
        }
        if ((await readSupplyAllowance(config, client, approval)) < supplyAmount) {
          throw new Error('Token approval was not confirmed. Check the allowance in your wallet.');
        }
      }

      const txs: `0x${string}`[] = [];

      // Supply flow does not need Morpho/Bundler authorization.
      // We only compose transfer funding steps and then call morphoSupply in the same multicall.
      if (useEth) {
        txs.push(
          encodeFunctionData({
            abi: morphoBundlerAbi,
            functionName: 'wrapNative',
            args: [supplyAmount],
          }),
        );
      } else if (withPermit2) {
        assertWallet();
        update('signing');
        let permit;
        try {
          permit = await signForBundlers();
        } catch (error) {
          if (!isUnsupportedWalletMethod(error, 'eth_signTypedData_v4')) throw error;
          fail();
          setSkipPermit2({ wallet: walletKey, reason: 'unsupported' });
          return;
        }
        const { sigs, permitSingle } = permit;

        const tx1 = encodeFunctionData({
          abi: morphoBundlerAbi,
          functionName: 'approve2',
          args: [permitSingle, sigs, false],
        });

        // transferFrom with permit2
        const tx2 = encodeFunctionData({
          abi: morphoBundlerAbi,
          functionName: 'transferFrom2',
          args: [market.loanAsset.address as Address, supplyAmount],
        });

        txs.push(tx1);
        txs.push(tx2);
      } else {
        // For standard ERC20 flow, we only need to transfer the tokens to the bundler
        txs.push(
          encodeFunctionData({
            abi: morphoBundlerAbi,
            functionName: 'erc20TransferFrom',
            args: [market.loanAsset.address as Address, supplyAmount],
          }),
        );
      }

      update('supplying');

      // Asset-based supply keeps the asset amount exact and only needs a minimum-share floor.
      const minSharesSlippageAmount = MIN_SHARES_SLIPPAGE_AMOUNT;
      const morphoSupplyTx = encodeFunctionData({
        abi: morphoBundlerAbi,
        functionName: 'morphoSupply',
        args: [
          {
            loanToken: market.loanAsset.address as Address,
            collateralToken: market.collateralAsset.address as Address,
            oracle: market.oracleAddress as Address,
            irm: market.irmAddress as Address,
            lltv: BigInt(market.lltv),
          },
          supplyAmount,
          BigInt(0),
          minSharesSlippageAmount,
          account,
          '0x', // callback
        ],
      });

      txs.push(morphoSupplyTx);

      // Keep the existing Rabby prompt delay. Approval readiness is checked on-chain above.
      await new Promise((resolve) => setTimeout(resolve, 800));

      assertWallet();
      const hash = await sendTransactionAsync({
        account,
        chainId,
        to: bundlerAddress,
        data: (encodeFunctionData({
          abi: morphoBundlerAbi,
          functionName: 'multicall',
          args: [txs],
        }) + MONARCH_TX_IDENTIFIER) as `0x${string}`,
        value: useEth ? supplyAmount : 0n,
      });

      if (!hash) throw new Error('No transaction hash returned. Check your wallet activity before retrying.');

      batchAddUserMarkets([
        {
          marketUniqueKey: market.uniqueKey,
          chainId,
        },
      ]);

      complete();
    } catch (error) {
      fail();
      toast.error(
        'Supply Failed',
        isUnsupportedWalletMethod(error, 'eth_sendTransaction')
          ? RECONNECT_WALLET_MESSAGE
          : toUserFacingTransactionErrorMessage(error, 'Supply to market failed or cancelled.'),
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [
    account,
    connector,
    chainId,
    config,
    client,
    market,
    supplyAmount,
    useEth,
    withPermit2,
    walletKey,
    authorizePermit2,
    submitApproval,
    signForBundlers,
    sendTransactionAsync,
    toast,
    batchAddUserMarkets,
    start,
    getStepsForFlow,
    update,
    complete,
    fail,
    bundlerAddress,
    bundlerAddressErrorMessage,
    isBundlerAddressValid,
  ]);

  return {
    // State
    supplyAmount,
    setSupplyAmount,
    inputError,
    setInputError,
    useEth,
    setUseEth,

    // Balance data
    tokenBalance,
    ethBalance: ethBalance?.value,
    isRefetchingBalance: isRefetchingToken || isRefetchingEth,
    refetch,

    // Transaction tracking (new unified pattern)
    transaction,
    dismiss,
    currentStep: (trackingStep as SupplyStepType) ?? 'approve',

    // Legacy aliases (for backward compatibility)
    showProcessModal: isVisible,
    setShowProcessModal: setModalOpen,

    // Transaction state
    isApproved,
    permit2Authorized,
    isLoadingPermit2: withPermit2 && isLoadingPermit2,
    supplyPending: isSubmitting || supplyPending,

    // Actions
    supply,
    permit2Unavailable,
    withPermit2,
    onPermit2Change: canTogglePermit2
      ? (enabled) => setSkipPermit2(enabled ? undefined : { wallet: walletKey, reason: 'manual' })
      : undefined,
  };
}

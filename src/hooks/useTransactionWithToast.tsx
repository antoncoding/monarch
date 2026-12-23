import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'react-toastify';
import { useQueryClient } from '@tanstack/react-query';
import type { Hash, TransactionReceipt } from 'viem';
import { useConfig, useSendTransaction, useWaitForTransactionReceipt } from 'wagmi';
import { waitForTransactionReceiptQueryOptions } from 'wagmi/query';
import { StyledToast, TransactionToast } from '@/components/ui/styled-toast';
import { clearStoredReferralCode, getStoredReferralCode } from '@/utils/referrals';
import { toUserFacingTransactionErrorMessage } from '@/utils/transaction-errors';
import { cacheUserTransactionHistoryFromReceipt } from '@/utils/user-transaction-history-cache';
import { getExplorerTxURL } from '../utils/external';
import type { SupportedNetworks } from '../utils/networks';

interface UseTransactionWithToastProps {
  toastId: string;
  pendingText: string;
  successText: string;
  errorText: string;
  chainId?: number;
  pendingDescription?: string;
  successDescription?: string;
  onSuccess?: () => void;
  trackAfterClose?: boolean;
}

const MAX_TOAST_MESSAGE_LENGTH = 160;

const truncateToastMessage = (message: string): string => {
  if (message.length <= MAX_TOAST_MESSAGE_LENGTH) {
    return message;
  }
  return `${message.slice(0, MAX_TOAST_MESSAGE_LENGTH - 3)}...`;
};

export function useTransactionWithToast({
  toastId,
  pendingText,
  successText,
  errorText,
  chainId,
  pendingDescription,
  successDescription,
  onSuccess,
  trackAfterClose = false,
}: UseTransactionWithToastProps) {
  const client = useQueryClient();
  const config = useConfig();
  const handledConfirmationHashRef = useRef<string | null>(null);

  // Use a ref to store the latest onSuccess callback without it being in the dependency array
  // This prevents infinite loops when the callback is recreated on every render
  const onSuccessRef = useRef(onSuccess);

  // Update the ref whenever onSuccess changes
  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  const openExplorer = useCallback(
    (hash?: Hash) => {
      if (hash) window.open(getExplorerTxURL(hash, (chainId ?? 1) as SupportedNetworks), '_blank');
    },
    [chainId],
  );

  const handleConfirmation = useCallback(
    (hash: Hash, receipt: TransactionReceipt) => {
      if (handledConfirmationHashRef.current === hash) {
        return;
      }
      handledConfirmationHashRef.current = hash;

      toast.update(toastId, {
        render: (
          <TransactionToast
            title={`${successText} 🎉`}
            description={successDescription}
            hash={hash}
          />
        ),
        type: 'success',
        onClick: () => openExplorer(hash),
        isLoading: false,
        autoClose: 5000,
        closeButton: true,
      });

      if (chainId) {
        cacheUserTransactionHistoryFromReceipt({
          receipt,
          txHash: hash,
          chainId,
        });

        const referralCode = getStoredReferralCode();
        if (referralCode) {
          void fetch('/api/referrals/attribute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              referredWallet: receipt.from,
              referralCode,
              chainId,
              txHash: hash,
            }),
          })
            .then((response) => {
              if (response.ok) clearStoredReferralCode();
            })
            .catch(() => undefined);
        }
      }

      onSuccessRef.current?.();
    },
    [chainId, openExplorer, successDescription, successText, toastId],
  );

  const handleError = useCallback(
    (error: unknown) => {
      const errorMessage = toUserFacingTransactionErrorMessage(error, 'Transaction failed');

      toast.update(toastId, {
        render: (
          <StyledToast
            title={errorText}
            message={truncateToastMessage(errorMessage)}
          />
        ),
        type: 'error',
        isLoading: false,
        autoClose: 5000,
        closeButton: true,
      });
    },
    [errorText, toastId],
  );

  // A mutation continues after its dialog unmounts. For rebalance, let it own
  // the receipt query and keep the hook below as a passive status observer.
  const {
    data: hash,
    mutate: sendTransaction,
    error: txError,
    mutateAsync: sendTransactionAsync,
  } = useSendTransaction({
    mutation: {
      onSuccess: (submittedHash) => {
        if (!trackAfterClose) return;
        const options = waitForTransactionReceiptQueryOptions(config, { hash: submittedHash, chainId, confirmations: 0 });
        void client.fetchQuery(options).then((result) => handleConfirmation(submittedHash, result), handleError);
      },
    },
  });

  const {
    data: receipt,
    isLoading: isConfirming,
    isSuccess: isConfirmed,
    isError,
    error: receiptError,
  } = useWaitForTransactionReceipt({
    hash,
    chainId,
    confirmations: 0,
    query: { enabled: !trackAfterClose },
  });

  useEffect(() => {
    if (isConfirming) {
      toast.loading(
        <TransactionToast
          title={pendingText}
          description={pendingDescription}
          hash={hash}
        />,
        {
          toastId,
          onClick: () => openExplorer(hash),
          closeButton: true,
        },
      );
    }
  }, [isConfirming, pendingText, pendingDescription, toastId, openExplorer, hash]);

  useEffect(() => {
    if (txError) handleError(txError);
    if (trackAfterClose) return;
    if (isConfirmed && hash && receipt) handleConfirmation(hash, receipt);
    if (isError) handleError(receiptError);
  }, [hash, isConfirmed, isError, txError, receiptError, receipt, trackAfterClose, handleConfirmation, handleError]);

  return { sendTransactionAsync, sendTransaction, isConfirming, isConfirmed };
}

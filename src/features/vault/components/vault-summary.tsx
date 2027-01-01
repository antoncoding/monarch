'use client';

import { type ReactNode } from 'react';
import { type Address } from 'viem';
import { BsArrowDownCircle, BsArrowUpCircle } from 'react-icons/bs';
import { LuCopy } from 'react-icons/lu';
import { RiSparklingFill } from 'react-icons/ri';
import { IndexedBalance } from '@/components/shared/indexed-balance';
import { TokenIcon } from '@/components/shared/token-icon';
import { NetworkIcon } from '@/components/shared/network-icon';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { VaultActionsMenu } from '@/features/autovault/components/vault-detail/vault-header';
import { useStyledToast } from '@/hooks/useStyledToast';
import { getNetworkName, type SupportedNetworks } from '@/utils/networks';
import { getSlicedAddress } from '@/utils/address';
import { formatFullTokenAmount } from '@/utils/token-amount-format';
import type { VaultGovernanceData } from '@/data-sources/morpho-api/vault-governance';
import { feeLabel } from '../utils/fees';
import { formatAssets, type VaultAsset } from '../utils/exposure';

function Metric({
  name,
  children,
  description,
  loading,
}: {
  name: string;
  children: ReactNode;
  description?: ReactNode;
  loading: boolean;
}) {
  const value = <span className="inline-flex items-center gap-1 text-base leading-6 font-medium tabular-nums sm:text-lg">{children}</span>;
  return (
    <div>
      <dt className="text-xs uppercase tracking-wider text-secondary">{name}</dt>
      <dd className="mt-1">
        {loading ? (
          <div className="my-1 h-5 w-14 sm:h-6 sm:w-24 rounded bg-hovered motion-safe:animate-pulse" />
        ) : description ? (
          <Tooltip content={description}>
            <button
              type="button"
              className="cursor-help text-left"
            >
              {value}
            </button>
          </Tooltip>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

type SummaryProps = {
  vaultAddress: Address;
  chainId: SupportedNetworks;
  title: string;
  symbol?: string;
  asset?: VaultAsset;
  totalAssets?: bigint;
  available?: bigint;
  idle?: bigint;
  fees?: VaultGovernanceData;
  feesLoading: boolean;
  rateLabel: string;
  rate: string;
  rateDetail?: string;
  rewards: boolean;
  balance?: bigint;
  isIndexed?: boolean;
  connected: boolean;
  balanceError: boolean;
  balanceLoading: boolean;
  stateLoading: boolean;
  rateLoading: boolean;
  canDeposit: boolean;
  morphoHref?: string;
  onDeposit: () => void;
  onWithdraw: () => void;
  onSettings: () => void;
};

export function VaultSummary(props: SummaryProps) {
  const { chainId, vaultAddress, title, asset, symbol, totalAssets, available, balance, idle } = props;
  const toast = useStyledToast();
  const performance = props.fees?.performanceFee;
  const management = props.fees?.annualManagementFee;
  const assetDetail =
    asset &&
    totalAssets != null &&
    [
      `${formatFullTokenAmount(totalAssets, asset.decimals)} ${asset.symbol}`,
      idle != null && idle > 0n && `${formatAssets(idle, asset)} idle`,
    ]
      .filter(Boolean)
      .join(' · ');
  const withdrawHint = props.connected
    ? props.balanceLoading
      ? 'Checking your shares…'
      : props.balanceError
        ? 'Reload the page to check your balance'
        : balance
          ? available == null
            ? undefined
            : `Vault liquidity: ${formatAssets(available, asset)}. Your limit depends on your shares.`
          : 'This wallet has no vault shares'
    : 'Connect your wallet to withdraw';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(vaultAddress);
      toast.success('Vault address copied', getSlicedAddress(vaultAddress));
    } catch {
      toast.error('Copy the address from the explorer');
    }
  };
  return (
    <section
      className="flex flex-wrap items-center gap-x-4 gap-y-4 rounded-lg border border-border bg-surface p-4 sm:px-6 sm:py-5"
      aria-label="Vault overview"
    >
      <div className="flex w-full min-w-0 items-center gap-3 lg:w-auto lg:flex-1 lg:basis-56">
        {asset && (
          <div className="shrink-0">
            <TokenIcon
              chainId={chainId}
              address={asset.address}
              symbol={asset.symbol}
              width={40}
              height={40}
            />
          </div>
        )}
        <div className="min-w-0">
          <h1 className="py-0! text-xl! leading-tight! break-words sm:text-xl! xl:text-2xl!">{title}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
            <span className="inline-flex items-center gap-1.5">
              <NetworkIcon
                networkId={chainId}
                size={14}
              />
              {getNetworkName(chainId)}
            </span>
            {symbol && <span>{symbol}</span>}
            <button
              type="button"
              className="inline-flex items-center gap-1.5 hover:underline"
              aria-label="Copy vault address"
              title={vaultAddress}
              onClick={copy}
            >
              {getSlicedAddress(vaultAddress)} <LuCopy className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
      <dl className="flex w-full flex-wrap justify-between gap-x-3 gap-y-2 tabular-nums sm:w-auto sm:justify-start sm:gap-x-4 xl:gap-x-6">
        <Metric
          name="Total assets"
          loading={props.stateLoading}
          description={assetDetail}
        >
          {formatAssets(totalAssets, asset, true)}
        </Metric>
        <Metric
          name={props.rateLabel}
          loading={props.rateLoading}
          description={props.rateDetail}
        >
          {props.rate}
          {props.rewards && <RiSparklingFill className="size-3.5 text-monarch-primary" />}
        </Metric>
        {props.feesLoading || (performance === 0 && management === 0) ? (
          <Metric
            name="Vault fees"
            loading={props.feesLoading}
            description="Performance fee 0% · Management fee 0%"
          >
            0%
          </Metric>
        ) : (
          <>
            {performance != null && (
              <Metric
                name="Performance fee"
                loading={false}
                description="Charged on interest earned"
              >
                {feeLabel(performance)}
              </Metric>
            )}
            {management != null && (
              <Metric
                name="Management fee"
                loading={false}
                description="Annual rate on vault assets"
              >
                {feeLabel(management)}
              </Metric>
            )}
          </>
        )}
        {props.connected && (
          <Metric
            name={props.balanceError && !props.isIndexed ? 'Last balance' : 'My balance'}
            loading={props.balanceLoading}
          >
            {props.isIndexed && <IndexedBalance />}
            {formatAssets(balance, asset, true)}
          </Metric>
        )}
      </dl>
      <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto lg:border-l lg:border-border lg:pl-4 xl:pl-6">
        <Button
          variant="primary"
          className="flex-1 px-2.5 sm:flex-initial sm:px-4"
          disabled={!props.canDeposit}
          onClick={props.onDeposit}
        >
          <BsArrowUpCircle />
          Deposit
        </Button>
        <Tooltip content={withdrawHint ?? 'Withdraw from this vault'}>
          <span className="flex-1 sm:flex-initial">
            <Button
              className="w-full px-2.5 sm:px-4"
              disabled={!props.canDeposit || !props.connected || props.balanceLoading || props.balanceError || props.isIndexed || !balance}
              onClick={props.onWithdraw}
            >
              <BsArrowDownCircle />
              Withdraw
            </Button>
          </span>
        </Tooltip>
        <VaultActionsMenu
          vaultAddress={vaultAddress}
          chainId={chainId}
          onSettings={props.onSettings}
          morphoHref={props.morphoHref}
        />
      </div>
    </section>
  );
}

import type { ReactNode } from 'react';
import { formatUnits } from 'viem';
import { MarketIdBadge } from '@/features/markets/components/market-id-badge';
import OracleVendorBadge from '@/features/markets/components/oracle-vendor-badge';
import { TokenIcon } from '@/components/shared/token-icon';
import { useAppSettings } from '@/stores/useAppSettings';
import { getTruncatedAssetName } from '@/utils/oracle';
import type { Market, TokenInfo } from '@/utils/types';

export enum MarketIdentityMode {
  Normal = 'normal',
  Focused = 'focused',
  Minimum = 'minimum',
  Badge = 'badge',
}

export enum MarketIdentityFocus {
  Loan = 'loan',
  Collateral = 'collateral',
}

type MarketIdentityProps = {
  market: Pick<Market, 'uniqueKey' | 'lltv' | 'oracleAddress'> & {
    loanAsset: Pick<TokenInfo, 'address' | 'symbol'>;
    collateralAsset: Pick<TokenInfo, 'address' | 'symbol'> | null;
  };
  constrained?: boolean;
  chainId: number;
  mode?: MarketIdentityMode;
  focus?: MarketIdentityFocus;
  showLltv?: boolean;
  showOracle?: boolean;
  showId?: boolean;
  iconSize?: number;
  showExplorerLink?: boolean;
  wide?: boolean;
};

// Minimum mode identifies a single asset. A Midnight market has one such
// identity for each accepted collateral, each with its own oracle and LLTV.
export function MarketAssetIdentity({
  token,
  chainId,
  lltv,
  oracle,
  iconSize = 18,
  role = 'Collateral Asset',
  showExplorerLink = false,
  wide = false,
  id,
}: {
  token: Pick<TokenInfo, 'address' | 'symbol'> | null;
  chainId: number;
  lltv?: string | bigint;
  oracle?: ReactNode;
  iconSize?: number;
  role?: 'Loan Asset' | 'Collateral Asset';
  showExplorerLink?: boolean;
  wide?: boolean;
  id?: ReactNode;
}) {
  const label = token?.symbol ?? 'Idle Market';
  return (
    <div className={wide ? 'flex w-full min-w-0 items-center gap-2 max-[360px]:gap-1' : 'flex items-center gap-2'}>
      {id}
      <div className={wide ? 'flex min-w-0 flex-1 items-center gap-1.5' : 'flex items-center gap-2'}>
        {token && (
          <div className="shrink-0">
            <TokenIcon
              address={token.address}
              chainId={chainId}
              symbol={token.symbol}
              width={iconSize}
              height={iconSize}
              customTooltipTitle={token.symbol}
              customTooltipDetail={`${role} in this market`}
              showExplorerLink={showExplorerLink}
            />
          </div>
        )}
        <span
          className={wide ? 'truncate text-sm max-[360px]:text-xs' : 'whitespace-nowrap text-sm'}
          title={label}
        >
          {wide ? label : getTruncatedAssetName(label)}
        </span>
      </div>
      {lltv != null && (
        <span
          className={
            wide
              ? 'w-10 shrink-0 text-right text-xs text-secondary tabular-nums @max-xl:w-auto @4xl:w-14'
              : 'whitespace-nowrap rounded bg-hovered px-1.5 py-0.5 text-xs font-medium text-secondary'
          }
          title={`${formatUnits(BigInt(lltv), 16)}% LLTV`}
        >
          {formatUnits(BigInt(lltv), 16)}%<span className={wide ? '@xl:sr-only' : undefined}> LLTV</span>
        </span>
      )}
      {oracle && <div className={wide ? 'flex min-w-8 shrink-0 justify-center @xl:ml-1 @4xl:ml-3' : undefined}>{oracle}</div>}
    </div>
  );
}

export function MarketIdentity({
  market,
  chainId,
  mode = MarketIdentityMode.Focused,
  focus = MarketIdentityFocus.Loan,
  showLltv = true,
  showOracle = true,
  showId = false,
  constrained = false,
  iconSize = 20,
  showExplorerLink = false,
  wide = false,
}: MarketIdentityProps) {
  const showFullTokenSymbols = useAppSettings((state) => state.showFullTokenSymbols);
  const shouldShowFullSymbols =
    constrained || (showFullTokenSymbols && mode !== MarketIdentityMode.Minimum && mode !== MarketIdentityMode.Badge);
  const collateralAsset = market.collateralAsset ?? null;
  if (mode === MarketIdentityMode.Minimum) {
    const isLoan = focus === MarketIdentityFocus.Loan;
    return (
      <MarketAssetIdentity
        token={isLoan ? market.loanAsset : collateralAsset}
        chainId={chainId}
        role={isLoan ? 'Loan Asset' : 'Collateral Asset'}
        iconSize={iconSize}
        wide={wide}
        showExplorerLink={showExplorerLink}
        id={
          showId && (
            <MarketIdBadge
              marketId={market.uniqueKey}
              chainId={chainId}
              showLink={false}
            />
          )
        }
        lltv={showLltv ? market.lltv : undefined}
        oracle={
          showOracle && (
            <OracleVendorBadge
              oracleAddress={market.oracleAddress}
              chainId={chainId}
              showBreakdown={showExplorerLink}
            />
          )
        }
      />
    );
  }

  const lltv = formatUnits(BigInt(market.lltv), 16);
  const loanSymbol = shouldShowFullSymbols ? market.loanAsset.symbol : getTruncatedAssetName(market.loanAsset.symbol);
  const collateralSymbol = collateralAsset
    ? shouldShowFullSymbols
      ? collateralAsset.symbol
      : getTruncatedAssetName(collateralAsset.symbol)
    : 'Idle Market';

  // Badge mode: show ID - icon - LLTV% or just symbol
  if (mode === MarketIdentityMode.Badge) {
    return (
      <div className="flex items-center gap-1.5">
        <MarketIdBadge
          marketId={market.uniqueKey}
          chainId={chainId}
          showLink={false}
        />
        {collateralAsset ? (
          <>
            <TokenIcon
              address={collateralAsset.address}
              chainId={chainId}
              symbol={collateralAsset.symbol}
              width={16}
              height={16}
              customTooltipTitle={collateralAsset.symbol}
              customTooltipDetail="Collateral Asset in this market"
            />
            <span className="text-xs opacity-70">{lltv}%</span>
          </>
        ) : (
          <span className="text-xs">{collateralSymbol}</span>
        )}
      </div>
    );
  }

  const tokenStack = (
    <div className="flex items-center flex-shrink-0">
      {focus === MarketIdentityFocus.Loan ? (
        <>
          {collateralAsset && (
            <div>
              <TokenIcon
                address={collateralAsset.address}
                chainId={chainId}
                symbol={collateralAsset.symbol}
                width={iconSize}
                height={iconSize}
                customTooltipTitle={collateralAsset.symbol}
                customTooltipDetail="Collateral Asset in this market"
                showExplorerLink={showExplorerLink}
              />
            </div>
          )}
          <div className={collateralAsset ? '-ml-1' : ''}>
            <TokenIcon
              address={market.loanAsset.address}
              chainId={chainId}
              symbol={market.loanAsset.symbol}
              width={iconSize}
              height={iconSize}
              customTooltipTitle={market.loanAsset.symbol}
              customTooltipDetail="Loan Asset in this market"
              showExplorerLink={showExplorerLink}
            />
          </div>
        </>
      ) : (
        <>
          <div>
            <TokenIcon
              address={market.loanAsset.address}
              chainId={chainId}
              symbol={market.loanAsset.symbol}
              width={iconSize}
              height={iconSize}
              customTooltipTitle={market.loanAsset.symbol}
              customTooltipDetail="Loan Asset in this market"
              showExplorerLink={showExplorerLink}
            />
          </div>
          {collateralAsset && (
            <div className="-ml-1">
              <TokenIcon
                address={collateralAsset.address}
                chainId={chainId}
                symbol={collateralAsset.symbol}
                width={iconSize}
                height={iconSize}
                customTooltipTitle={collateralAsset.symbol}
                customTooltipDetail="Collateral Asset in this market"
                showExplorerLink={showExplorerLink}
              />
            </div>
          )}
        </>
      )}
    </div>
  );

  // Focused mode: show both tokens with focus styling (always loan first)
  if (mode === MarketIdentityMode.Focused) {
    const isLoanFocused = focus === MarketIdentityFocus.Loan;

    if (wide) {
      return (
        <div className="flex items-center justify-between w-full">
          <div className="flex items-center gap-3">
            {showId && (
              <MarketIdBadge
                marketId={market.uniqueKey}
                chainId={chainId}
                showLink={true}
              />
            )}
            {tokenStack}
            <div className="flex items-center gap-2">
              <span className={`whitespace-nowrap ${isLoanFocused ? 'text-sm' : 'text-xs text-secondary'}`}>{loanSymbol}</span>
              {collateralAsset ? (
                <>
                  <span className="text-xs text-secondary">/</span>
                  <span className={`whitespace-nowrap ${isLoanFocused ? 'text-xs text-secondary' : 'text-sm'}`}>{collateralSymbol}</span>
                </>
              ) : (
                <span className={`whitespace-nowrap ${isLoanFocused ? 'text-xs text-secondary' : 'text-sm'}`}>{collateralSymbol}</span>
              )}
            </div>
          </div>
          {showLltv && <span className="rounded bg-hovered px-1.5 py-0.5 text-xs font-medium text-secondary">{lltv}% LLTV</span>}
          {showOracle && (
            <OracleVendorBadge
              oracleAddress={market.oracleAddress}
              chainId={chainId}
              useTooltip
              showText={false}
            />
          )}
        </div>
      );
    }

    return (
      <div className={constrained ? 'flex min-w-0 items-center gap-2 @max-[16rem]:gap-1' : 'flex items-center gap-3'}>
        {showId && (
          <MarketIdBadge
            marketId={market.uniqueKey}
            chainId={chainId}
            showLink={true}
          />
        )}
        {tokenStack}
        <div className={constrained ? 'flex min-w-0 flex-1 items-center gap-1.5 @max-[16rem]:gap-1' : 'flex items-center gap-2'}>
          <span
            title={market.loanAsset.symbol}
            className={`${constrained ? 'max-w-20 truncate @max-[19rem]:hidden' : 'whitespace-nowrap'} ${isLoanFocused ? 'text-sm' : 'text-xs text-secondary'}`}
          >
            {loanSymbol}
          </span>
          {collateralAsset && (
            <span className={constrained ? 'text-xs text-secondary @max-[19rem]:hidden' : 'text-xs text-secondary'}>/</span>
          )}
          <span
            title={collateralAsset?.symbol}
            className={`${constrained ? 'min-w-0 flex-1 truncate' : 'whitespace-nowrap'} ${isLoanFocused ? 'text-xs text-secondary' : 'text-sm'}`}
          >
            {collateralSymbol}
          </span>
          {showLltv && (
            <span
              className={`shrink-0 whitespace-nowrap rounded bg-hovered px-1.5 py-0.5 text-xs font-medium text-secondary ${constrained ? '@max-[16rem]:px-1' : ''}`}
            >
              {lltv}% LLTV
            </span>
          )}
          {showOracle && (
            <OracleVendorBadge
              oracleAddress={market.oracleAddress}
              chainId={chainId}
              showBreakdown={showExplorerLink}
              useTooltip
              showText={false}
            />
          )}
        </div>
      </div>
    );
  }

  // Normal mode: show both tokens equally (no styling difference)
  if (wide) {
    return (
      <div className="flex items-center justify-between w-full">
        <div className="flex items-center gap-3">
          {showId && (
            <MarketIdBadge
              marketId={market.uniqueKey}
              chainId={chainId}
              showLink={false}
            />
          )}
          {tokenStack}
          <div className="flex items-center gap-2">
            <span className="text-sm whitespace-nowrap">{loanSymbol}</span>
            {collateralAsset ? (
              <span className="text-sm whitespace-nowrap">/ {collateralSymbol}</span>
            ) : (
              <span className="text-sm whitespace-nowrap">{collateralSymbol}</span>
            )}
          </div>
        </div>
        {showLltv && <span className="rounded bg-hovered px-1.5 py-0.5 text-xs font-medium text-secondary">{lltv}% LLTV</span>}
        {showOracle && (
          <OracleVendorBadge
            oracleAddress={market.oracleAddress}
            chainId={chainId}
            useTooltip
            showText={false}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      {showId && (
        <MarketIdBadge
          marketId={market.uniqueKey}
          chainId={chainId}
          showLink={false}
        />
      )}
      {tokenStack}
      <div className="flex items-center gap-2">
        <span className="text-sm whitespace-nowrap">{loanSymbol}</span>
        {collateralAsset ? (
          <span className="text-sm whitespace-nowrap">/ {collateralSymbol}</span>
        ) : (
          <span className="text-sm whitespace-nowrap">{collateralSymbol}</span>
        )}
        {showLltv && <span className="rounded bg-hovered px-1.5 py-0.5 text-xs font-medium text-secondary">{lltv}% LLTV</span>}
        {showOracle && (
          <OracleVendorBadge
            oracleAddress={market.oracleAddress}
            chainId={chainId}
            useTooltip
            showText={false}
          />
        )}
      </div>
    </div>
  );
}

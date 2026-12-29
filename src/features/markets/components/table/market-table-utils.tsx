import { ArrowDownIcon, ArrowUpIcon, ExternalLinkIcon } from '@radix-ui/react-icons';
import { TableHead, TableCell } from '@/components/ui/table';
import { TokenIcon } from '@/components/shared/token-icon';
import { EstimatedValueTooltip } from '@/components/shared/estimated-value-tooltip';
import { useAppSettings } from '@/stores/useAppSettings';
import { formatBalance, formatReadable } from '@/utils/balance';
import { getAssetURL } from '@/utils/external';
import type { SortColumn } from '../constants';

type HTSortableProps = {
  label: string | React.ReactNode;
  sortColumn: SortColumn;
  targetColumn: SortColumn;
  titleOnclick: (column: number) => void;
  sortDirection: number;
  showDirection?: boolean;
};

export function HTSortable({ label, sortColumn, titleOnclick, sortDirection, targetColumn, showDirection = true }: HTSortableProps) {
  const sortingCurrent = sortColumn === targetColumn;

  return (
    <TableHead
      className={`px-2 py-1 ${sortingCurrent ? 'text-primary' : ''}`}
      aria-sort={showDirection && sortingCurrent ? (sortDirection === 1 ? 'ascending' : 'descending') : undefined}
      onClick={() => titleOnclick(targetColumn)}
      style={{ padding: '0.5rem' }}
    >
      <div className="flex items-center justify-center gap-1 font-normal hover:cursor-pointer whitespace-nowrap">
        <div>{label}</div>
        {showDirection && (sortingCurrent ? sortDirection === 1 ? <ArrowUpIcon /> : <ArrowDownIcon /> : null)}
      </div>
    </TableHead>
  );
}

export function TDAsset({ asset, chainId, symbol, dataLabel }: { asset: string; chainId: number; symbol: string; dataLabel?: string }) {
  const showFullTokenSymbols = useAppSettings((state) => state.showFullTokenSymbols);
  const displayedSymbol = showFullTokenSymbols || symbol.length <= 8 ? symbol : `${symbol.slice(0, 7)}…`;

  return (
    <TableCell
      data-label={dataLabel ?? symbol}
      className="z-50"
      style={{ minWidth: '9px' }}
    >
      <div className="flex items-center justify-center gap-1 whitespace-nowrap">
        <TokenIcon
          address={asset}
          chainId={chainId}
          width={16}
          height={16}
          symbol={symbol}
          renderTrigger={(icon) => (
            <a
              className="group flex items-center gap-1 no-underline hover:underline"
              title={symbol}
              href={getAssetURL(asset, chainId)}
              target="_blank"
              onClick={(e) => e.stopPropagation()}
              rel="noopener"
            >
              {icon}
              <p className="text-sm whitespace-nowrap">{displayedSymbol}</p>
              <p className="opacity-0 group-hover:opacity-100">
                <ExternalLinkIcon className="h-3 w-3" />
              </p>
            </a>
          )}
        />
      </div>
    </TableCell>
  );
}

export function MarketUsdValue({ assets, usd, isEstimated }: { assets: string; usd: number | null; isEstimated: boolean }) {
  // Indexed rows use zero until a price arrives. Only a zero token balance
  // establishes zero dollars without a quote.
  if (assets === '0') return '$0.00';
  if (usd == null || !Number.isFinite(usd) || usd <= 0) return '—';
  return (
    <EstimatedValueTooltip
      isEstimated={isEstimated}
      detail="Estimated using the token’s peg."
    >
      ${formatReadable(usd)}
    </EstimatedValueTooltip>
  );
}

export function TDTotalSupplyOrBorrow({
  dataLabel,
  assetsUSD,
  assets,
  decimals,
  symbol,
  isEstimated = false,
  valueClassName,
}: {
  dataLabel: string;
  assetsUSD: number;
  assets: string;
  decimals: number;
  symbol: string;
  isEstimated?: boolean;
  valueClassName?: string;
}) {
  return (
    <TableCell
      data-label={dataLabel}
      className="z-50"
      style={{ minWidth: '120px' }}
    >
      <p className="z-50">
        <span className={valueClassName}>
          <MarketUsdValue
            assets={assets}
            usd={assetsUSD}
            isEstimated={isEstimated}
          />
        </span>
      </p>
      <p className="z-50">
        <span className={valueClassName ?? 'opacity-70'}>{`${formatReadable(formatBalance(assets, decimals))} ${symbol}`}</span>
      </p>
    </TableCell>
  );
}

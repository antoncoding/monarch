import Link from 'next/link';
import { ChevronDownIcon, ExternalLinkIcon } from '@radix-ui/react-icons';
import { type Address, keccak256 } from 'viem';
import type { VaultOverviewAdapter } from '@/data-sources/morpho-api/vault-overview';
import type { CapData } from '@/hooks/useVaultV2Data';
import { getSlicedAddress } from '@/utils/address';
import { getExplorerURL } from '@/utils/external';
import type { SupportedNetworks } from '@/utils/networks';
import { formatFullTokenAmount } from '@/utils/token-amount-format';
import { type VaultCapTarget, decodeVaultCapTarget } from '../utils/cap-target';
import { adapterKind, formatAssets, percentage, type VaultAsset } from '../utils/exposure';
import type { LimitChange } from '../utils/pending-changes';
import { durationLabel } from '../utils/timelocks';
import { Collateral } from './vault-position-parts';

const WAD = 10n ** 18n;

export function adapterLabel(address: Address, adapters?: VaultOverviewAdapter[]) {
  const adapter = adapters?.find((a) => a.address === address.toLowerCase());
  const name = adapter && adapterKind(adapter);
  return !name || name === 'Other adapters' ? 'Adapter' : `${name} adapter`;
}

const limitLabels: Record<VaultCapTarget['type'], string> = {
  'midnight-family': 'Raise Midnight market family limits',
  market: 'Raise Blue market limits',
  collateral: 'Raise collateral limits across markets',
  duration: 'Raise Midnight duration limits',
  adapter: 'Raise adapter limits',
  unknown: 'Raise custom limits',
};

export function groupLimits(changes: LimitChange[]) {
  const groups = new Map<string, { change: LimitChange; target: VaultCapTarget }[]>();
  for (const change of changes) {
    const target = decodeVaultCapTarget(change.idData);
    const heading = limitLabels[target.type];
    const group = groups.get(heading) ?? [];
    group.push({ change, target });
    groups.set(heading, group);
  }
  return [...groups];
}

function labelFor(target: VaultCapTarget, adapters?: VaultOverviewAdapter[]) {
  switch (target.type) {
    case 'midnight-family':
      return { title: '', tokens: target.collaterals.map((c) => c.token) };
    case 'market':
      return { title: `${percentage(target.marketParams.lltv, WAD)} LLTV`, tokens: [target.marketParams.collateralToken] };
    case 'collateral':
      return { title: '', tokens: [target.collateralToken] };
    case 'duration':
      return { title: `Midnight · ${durationLabel(target.seconds)} or longer`, tokens: [] };
    case 'adapter':
      return { title: adapterLabel(target.adapterAddress, adapters), tokens: [] };
    default:
      return { title: 'Custom limit', tokens: [] };
  }
}

function currentLimit(change: LimitChange, target: VaultCapTarget, adapters?: VaultOverviewAdapter[], caps?: CapData) {
  if ('adapterAddress' in target) {
    const adapter = adapters?.find((a) => a.address === target.adapterAddress.toLowerCase());
    if (target.type === 'adapter' && adapter) return adapter;
    if (target.type === 'market') {
      const market = adapter?.markets.find((m) => m.marketId === target.marketId);
      if (market) return market;
    }
  }
  if (!caps) return;
  const cap = [...caps.collateralCaps, ...caps.marketCaps, ...caps.adapterCaps].find((c) => c.idParams.toLowerCase() === change.idData);
  if (cap && /^\d+$/.test(cap.absoluteCap) && /^\d+$/.test(cap.relativeCap))
    return { absoluteCap: BigInt(cap.absoluteCap), relativeCapWad: BigInt(cap.relativeCap) };
}

export function PendingLimit({
  change,
  target,
  asset,
  chainId,
  adapters,
  caps,
}: {
  change: LimitChange;
  target: VaultCapTarget;
  asset?: VaultAsset;
  chainId: SupportedNetworks;
  adapters?: VaultOverviewAdapter[];
  caps?: CapData;
}) {
  const { title, tokens } = labelFor(target, adapters);
  const previous = currentLimit(change, target, adapters, caps);
  const fullAmount = (value: bigint) => (asset ? `${formatFullTokenAmount(value, asset.decimals)} ${asset.symbol}` : '–');
  const identity = 'adapterAddress' in target ? target.adapterAddress : keccak256(change.idData);
  return (
    <details className="group/limit">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-2.5 text-sm hover:bg-hovered/50 [&::-webkit-details-marker]:hidden">
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-medium">
            {tokens.length
              ? tokens.slice(0, 2).map((token) => (
                  <Collateral
                    key={token}
                    address={token}
                    chainId={chainId}
                  />
                ))
              : title}
            {tokens.length > 2 && <span className="text-xs text-secondary">+{tokens.length - 2}</span>}
          </span>
          {title && <span className="text-xs text-secondary">{tokens.length ? title : getSlicedAddress(identity)}</span>}
        </span>
        <span className="grid shrink-0 justify-items-end gap-0.5 tabular-nums">
          {change.amount != null && <span className="font-medium">{formatAssets(change.amount, asset, true)}</span>}
          {change.share != null && (
            <span className={change.amount != null ? 'text-xs text-secondary' : 'font-medium'}>
              {percentage(change.share, WAD)} of vault
            </span>
          )}
        </span>
        <ChevronDownIcon className="size-4 shrink-0 text-secondary group-open/limit:rotate-180" />
      </summary>
      <div className="mb-3 grid gap-2 border-l border-border pl-3 text-sm">
        {change.amount != null && (
          <p className="break-words">
            <span className="mr-2 text-secondary">Amount limit</span>
            {previous?.absoluteCap != null && <>{fullAmount(previous.absoluteCap)} → </>}
            {fullAmount(change.amount)}
          </p>
        )}
        {change.share != null && (
          <p>
            <span className="mr-2 text-secondary">Vault share limit</span>
            {previous?.relativeCapWad != null && <>{percentage(previous.relativeCapWad, WAD)} → </>}
            {percentage(change.share, WAD)}
          </p>
        )}
        {target.type === 'market' && (
          <Link
            className="inline-flex items-center gap-1 text-xs hover:underline"
            href={`/market/${chainId}/${target.marketId}`}
            prefetch={false}
          >
            Blue market {getSlicedAddress(target.marketId)} <ExternalLinkIcon />
          </Link>
        )}
        {'adapterAddress' in target && (
          <a
            href={getExplorerURL(target.adapterAddress, chainId)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs hover:underline"
          >
            Adapter {getSlicedAddress(target.adapterAddress)} <ExternalLinkIcon />
          </a>
        )}
        {target.type === 'midnight-family' &&
          target.collaterals.map((c) => (
            <a
              key={c.token}
              href={getExplorerURL(c.token, chainId)}
              className="inline-flex items-center gap-2 text-xs hover:underline"
              target="_blank"
              rel="noreferrer"
            >
              <Collateral
                address={c.token}
                chainId={chainId}
              />
              {percentage(c.lltv, WAD)} LLTV <ExternalLinkIcon />
            </a>
          ))}
        {target.type === 'collateral' && (
          <a
            href={getExplorerURL(target.collateralToken, chainId)}
            className="inline-flex items-center gap-1 text-xs hover:underline"
            target="_blank"
            rel="noreferrer"
          >
            Token {getSlicedAddress(target.collateralToken)} <ExternalLinkIcon />
          </a>
        )}
        {(target.type === 'midnight-family' || target.type === 'unknown') && (
          <span className="break-all text-xs text-secondary">
            Limit ID <span className="select-all font-mono">{keccak256(change.idData)}</span>
          </span>
        )}
      </div>
    </details>
  );
}

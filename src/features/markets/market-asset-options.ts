import { toChainAssetKey } from '@/utils/chain-asset-key';
import { getMarketIdentityKey } from '@/utils/market-identity';
import { isBlockedMarketToken } from '@/utils/markets';
import { getNetworkName } from '@/utils/networks';
import type { ERC20Token } from '@/utils/tokens';
import type { Market } from '@/utils/types';
import { getMarketFilterAssetSelectionKey, isHiddenMarketAsset } from './market-filter-selection';

// https://www.circle.com/blog/native-usdc-now-available-on-polygon-pos
// Display the bridge name without treating this contract as native or changing its risk status.
const polygonBridgedUsdc = toChainAssetKey('0x2791bca1f2de4661ed88a30c99a7a9449aa84174', 137);

export type MarketAssetVisibility = 'checking' | 'known' | 'all';

type AssetOption = {
  id: string;
  label: string;
  img?: string;
  addressHint?: string;
  count?: number;
  selected: boolean;
  unknown: boolean;
};

export function getMarketAssetOptions(
  tokens: ERC20Token[],
  markets: Market[],
  side: 'loanAsset' | 'collateralAsset',
  selected: string[],
  visibility: MarketAssetVisibility,
) {
  const deployments = new Map<string, { count: number; symbol: string }>();
  const seenMarkets = new Set<string>();
  for (const market of markets) {
    const chainId = market.morphoBlue.chain.id;
    const marketId = getMarketIdentityKey(chainId, market.uniqueKey);
    if (seenMarkets.has(marketId)) continue;
    seenMarkets.add(marketId);
    const { address, symbol } = market[side];
    const key = toChainAssetKey(address, chainId);
    const entry = deployments.get(key);
    if (entry) entry.count++;
    else if (!isHiddenMarketAsset(key) && !isBlockedMarketToken(address)) deployments.set(key, { count: 1, symbol });
  }

  const options = new Map<string, AssetOption>();
  const selectedIds = new Set(selected);
  // Only the registry may group deployments across chains. A symbol or logo is not an identity.
  for (const token of tokens) {
    const id = getMarketFilterAssetSelectionKey(token);
    if (!id || options.has(id)) continue;
    let count = 0;
    for (const key of id.split('|')) {
      count += deployments.get(key)?.count ?? 0;
      deployments.delete(key);
    }
    const active = selectedIds.has(id);
    if (count || active) options.set(id, { id, label: token.symbol, img: token.img, count, selected: active, unknown: false });
  }

  if (visibility === 'all') {
    for (const [id, { symbol, count }] of deployments) {
      const name = id === polygonBridgedUsdc ? 'USDC.e' : symbol;
      const label = name.length > 10 ? `${name.slice(0, 10)}...` : name;
      options.set(id, { id, label, count, selected: selectedIds.has(id), unknown: true });
    }
  }

  // Saved selections can outlive registry entries. Keep them removable while metadata loads.
  for (const id of selected) {
    if (!options.has(id)) {
      options.set(id, { id, label: `${id.slice(0, 6)}…${id.split('-')[0].slice(-4)}`, count: 0, selected: true, unknown: true });
    }
  }
  const rows = [...options.values()];
  // The table temporarily relaxes guards while metadata loads. Keep known tokens
  // selectable in registry order, without ranking or counting unchecked markets.
  if (visibility === 'checking') return rows.map((row) => ({ ...row, count: undefined }));

  const labels = new Set<string>();
  const duplicates = new Set<string>();
  for (const { label } of rows) {
    if (labels.has(label)) duplicates.add(label);
    labels.add(label);
  }
  for (const row of rows) {
    if (row.unknown && row.count && duplicates.has(row.label)) {
      const [address, chainId] = row.id.split('-');
      row.addressHint = `…${address.slice(-4)} · ${getNetworkName(Number(chainId)) ?? chainId}`;
    }
  }
  return rows.sort(
    (a, b) =>
      Number(a.unknown) - Number(b.unknown) ||
      (b.count ?? 0) - (a.count ?? 0) ||
      a.label.localeCompare(b.label) ||
      a.id.localeCompare(b.id),
  );
}

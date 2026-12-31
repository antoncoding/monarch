import { UNLISTED_USDC_LOOKALIKES } from '@/constants/markets';
import { toChainAssetKey } from '@/utils/chain-asset-key';
import type { SupportedNetworks } from '@/utils/supported-networks';
import { type ERC20Token, supportedTokens, type UnknownERC20Token } from '@/utils/tokens';

export type MarketFilterAsset = ERC20Token | UnknownERC20Token;

const hiddenAssets = new Set(UNLISTED_USDC_LOOKALIKES.map(({ address, chainId }) => toChainAssetKey(address, chainId)));
export const isHiddenMarketAsset = (key: string) => hiddenAssets.has(key);

export type MarketFilterTokenSelector =
  | {
      address: string;
      chainId: SupportedNetworks;
      kind: 'chain-address';
    }
  | {
      kind: 'symbol';
      symbol: string;
    };

export const getMarketFilterAssetSelectionKey = (token: MarketFilterAsset): string => {
  const keys = token.networks.map((network) => toChainAssetKey(network.address, network.chain.id));
  return [...new Set(keys)].join('|');
};

// Only the local registry defines multi-chain tokens. The old picker also
// grouped unrelated deployments by symbol, even when each appeared just once.
export function migrateMarketAssetSelections(selections: string[]) {
  const registryGroups = new Set(supportedTokens.map(getMarketFilterAssetSelectionKey));
  const migrated = new Set<string>();
  for (const selection of selections) {
    const keys = selection.split('|').filter((key) => !isHiddenMarketAsset(key));
    const group = keys.join('|');
    if (registryGroups.has(group)) migrated.add(group);
    else for (const key of keys) migrated.add(key);
  }
  return [...migrated];
}

export const marketFilterSelectionIncludesAsset = (selectionKey: string, address: string, chainId: number): boolean => {
  return selectionKey.split('|').includes(toChainAssetKey(address, chainId));
};

const matchesTokenSelector = (token: MarketFilterAsset, selector: MarketFilterTokenSelector): boolean => {
  if (selector.kind === 'symbol') {
    return token.symbol.toLowerCase() === selector.symbol;
  }

  return token.networks.some((network) => network.chain.id === selector.chainId && network.address.toLowerCase() === selector.address);
};

export const resolveMarketFilterTokenSelectors = (selectors: MarketFilterTokenSelector[], items: MarketFilterAsset[]): string[] => {
  const selectedKeys = new Set<string>();

  for (const selector of selectors) {
    for (const item of items) {
      if (matchesTokenSelector(item, selector)) {
        selectedKeys.add(getMarketFilterAssetSelectionKey(item));
      }
    }
  }

  return [...selectedKeys];
};

import { UNLISTED_USDC_LOOKALIKES } from '@/constants/markets';
import { toChainAssetKey } from '@/utils/chain-asset-key';
import type { SupportedNetworks } from '@/utils/supported-networks';
import { type ERC20Token, supportedTokens, type UnknownERC20Token } from '@/utils/tokens';

// Keep the explicit choices small even when the list contains hundreds of assets.
// Inverted selections also apply to options that arrive after the user clicks Invert.
export type MarketSelection<T> = { values: T[]; inverted: boolean };

export function marketSelection<T>(values: T[] = [], inverted = false): MarketSelection<T> {
  return { values: [...new Set(values)], inverted: values.length > 0 && inverted };
}

export function toggleSelection<T>({ values, inverted }: MarketSelection<T>, value: T) {
  return marketSelection(values.includes(value) ? values.filter((item) => item !== value) : [...values, value], inverted);
}

export function invertSelection<T>({ values, inverted }: MarketSelection<T>) {
  return { values, inverted: values.length > 0 && !inverted };
}

export function matchesSelection<T>({ values, inverted }: MarketSelection<T>, value: T) {
  return !values.length || values.includes(value) !== inverted;
}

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

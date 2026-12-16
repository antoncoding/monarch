import type { CustomRpcUrls } from '@/stores/useCustomRpc';
import { getMarketIdentityKey } from '@/utils/market-identity';
import type { Market } from '@/utils/types';
import { fetchMonarchMarketsByIds } from './monarch-api/markets';
import { fetchMorphoMarketsByIds } from './morpho-api/market';

// Wallet discovery and vault caps already provide exact market IDs. Fetch
// those together and ask Morpho only for pairs the indexer could not resolve.
export const fetchMarketShells = async (
  marketInfos: { chainId: number; marketUniqueKey: string }[],
  customRpcUrls: CustomRpcUrls,
): Promise<Market[]> => {
  let markets: Market[] = [];
  try {
    markets = await fetchMonarchMarketsByIds(marketInfos, customRpcUrls);
  } catch (error) {
    console.warn('[Markets] Failed to fetch Monarch market shells:', error);
  }

  const foundKeys = new Set(markets.map((market) => getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey)));
  const missing = marketInfos.filter((market) => !foundKeys.has(getMarketIdentityKey(market.chainId, market.marketUniqueKey)));
  try {
    markets.push(...(await fetchMorphoMarketsByIds(missing)));
  } catch (error) {
    if (markets.length === 0) throw error;
    console.warn('[Markets] Failed to fetch fallback market shells:', error);
  }
  return markets;
};

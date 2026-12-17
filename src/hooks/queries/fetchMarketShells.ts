import { supportsMorphoApiChainId } from '@/config/dataSources';
import { fetchMonarchMarketsByIds } from '@/data-sources/monarch-api';
import { fetchMorphoMarketsByIds } from '@/data-sources/morpho-api/market';
import type { CustomRpcUrls } from '@/stores/useCustomRpc';
import { getMarketIdentityKey } from '@/utils/market-identity';
import type { Market } from '@/utils/types';

// A single indexed lookup lets all requested markets share one token resolution.
// The fallback may only fill missing chain/market pairs, never replace an indexed row.
export async function fetchMarketShells(
  marketKeys: { chainId: number; marketUniqueKey: string }[],
  customRpcUrls: CustomRpcUrls,
  signal: AbortSignal,
): Promise<Map<string, Market>> {
  const missing = new Map(marketKeys.map((market) => [getMarketIdentityKey(market.chainId, market.marketUniqueKey), market]));
  const markets = new Map<string, Market>();
  function append(rows: Market[]) {
    for (const market of rows) {
      const key = getMarketIdentityKey(market.morphoBlue.chain.id, market.uniqueKey);
      if (missing.delete(key)) markets.set(key, market);
    }
  }
  try {
    append(await fetchMonarchMarketsByIds(marketKeys, customRpcUrls, signal));
  } catch (error) {
    signal.throwIfAborted();
    console.warn('Failed to fetch Monarch market shells:', error);
  }

  if (!missing.size) return markets;
  try {
    const fallback = await fetchMorphoMarketsByIds([...missing.values()], signal);
    append(fallback.filter((market) => typeof market.uniqueKey === 'string' && supportsMorphoApiChainId(market.morphoBlue?.chain?.id)));
  } catch (error) {
    signal.throwIfAborted();
    if (!markets.size) throw error;
    console.warn('Failed to fetch fallback market shells:', error);
  }
  return markets;
}

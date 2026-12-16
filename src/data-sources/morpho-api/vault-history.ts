import { formatUnits } from 'viem';
import { z } from 'zod';
import { supportsMorphoApi } from '@/config/dataSources';
import type { SupportedNetworks } from '@/utils/networks';
import type { ChartTimeframe } from '@/stores/useMarketDetailChartState';
import { morphoReadApiFetcher } from './fetchers';

const DAY = 86_400;
// The REST lookback determines both the range and the trailing APY window.
const windows = {
  '1d': ['one_day', DAY],
  '7d': ['seven_days', DAY],
  '30d': ['thirty_days', 7 * DAY],
  '3m': ['ninety_days', 30 * DAY],
  '6m': ['one_year', 30 * DAY],
} as const;

const history = z.object({ data: z.array(z.unknown()) });
const timestamp = z.number().int().positive();
const amount = z.string().regex(/^\d+$/);
const statePoint = z.object({ timestamp, total_assets: amount, share_price_ray: amount });
const apyPoint = z.object({ timestamp, apy: z.number().finite() });

type Point = { timestamp: number; value: number };
const byTime = (left: Point, right: Point) => left.timestamp - right.timestamp;

export async function fetchMorphoVaultV2History({
  vaultAddress,
  chainId,
  timeframe,
  startTimestamp,
  endTimestamp,
  assetDecimals,
}: {
  vaultAddress: string;
  chainId: SupportedNetworks;
  timeframe: ChartTimeframe;
  startTimestamp: number;
  endTimestamp: number;
  assetDecimals: number;
}) {
  if (!supportsMorphoApi(chainId)) return null;
  const [lookback, nativeApyLookbackSeconds] = windows[timeframe];
  const path = `/v0/vaults-v2/${chainId}:${vaultAddress.toLowerCase()}`;
  const read = async (metric: 'state' | 'apy') => {
    const payload = await morphoReadApiFetcher(`${path}/${metric}/history`, new URLSearchParams({ lookback }));
    return history.parse(payload).data;
  };
  const [state, apy] = await Promise.allSettled([read('state'), read('apy')]);
  if (state.status === 'rejected' && apy.status === 'rejected') throw state.reason;
  const nativeApy: Point[] = [];
  const sharePrice: Point[] = [];
  const totalAssets: Point[] = [];
  for (const item of state.status === 'fulfilled' ? state.value : []) {
    const row = statePoint.safeParse(item);
    if (!row.success) continue;
    const point = row.data;
    if (point.timestamp < startTimestamp || point.timestamp > endTimestamp) continue;
    totalAssets.push({ timestamp: point.timestamp, value: Number(formatUnits(BigInt(point.total_assets), assetDecimals)) });
    sharePrice.push({ timestamp: point.timestamp, value: Number(formatUnits(BigInt(point.share_price_ray), 27)) });
  }
  for (const item of apy.status === 'fulfilled' ? apy.value : []) {
    const row = apyPoint.safeParse(item);
    if (!row.success || row.data.timestamp < startTimestamp || row.data.timestamp > endTimestamp) continue;
    nativeApy.push({ timestamp: row.data.timestamp, value: row.data.apy });
  }
  return {
    nativeApy: nativeApy.sort(byTime),
    nativeApyLookbackSeconds,
    sharePrice: sharePrice.sort(byTime),
    totalAssets: totalAssets.sort(byTime),
  };
}

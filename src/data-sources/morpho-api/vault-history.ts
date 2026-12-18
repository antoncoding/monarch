import { formatUnits } from 'viem';
import { computeAnnualizedApyFromValueGrowth } from '@/utils/rateMath';
import { z } from 'zod';
import { supportsMorphoApi } from '@/config/dataSources';
import type { SupportedNetworks } from '@/utils/networks';
import type { ChartTimeframe } from '@/stores/useMarketDetailChartState';
import { morphoReadApiFetcher } from './fetchers';

const DAY = 86_400;
export const VAULT_APY_WINDOW = 6 * 3600;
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
const byTime = (left: { timestamp: number }, right: { timestamp: number }) => left.timestamp - right.timestamp;

function parseApyPoints(data: unknown[]) {
  const points = data.flatMap((item) => {
    const point = apyPoint.safeParse(item);
    return point.success ? [point.data] : [];
  });
  if (data.length && !points.length) throw new Error('Invalid vault APY history');
  return points;
}

export async function fetchCurrentVaultApy(chainId: SupportedNetworks, address: string, signal?: AbortSignal): Promise<number | null> {
  const path = `/v0/vaults-v2/${chainId}:${address.toLowerCase()}/apy/history`;
  const response = await morphoReadApiFetcher(path, new URLSearchParams({ lookback: 'six_hours' }), signal);
  return parseApyPoints(history.parse(response).data).sort(byTime).at(-1)?.apy ?? null;
}

export async function fetchMorphoVaultV2History({
  vaultAddress,
  chainId,
  timeframe,
  startTimestamp,
  endTimestamp,
  assetDecimals,
  signal,
}: {
  signal?: AbortSignal;
  vaultAddress: string;
  chainId: SupportedNetworks;
  timeframe: ChartTimeframe;
  startTimestamp: number;
  endTimestamp: number;
  assetDecimals: number;
}) {
  if (!supportsMorphoApi(chainId)) return null;
  const [lookback, nativeApyLookbackSeconds] = windows[timeframe];
  const hourly = timeframe === '1d' || timeframe === '7d';
  const path = `/v0/vaults-v2/${chainId}:${vaultAddress.toLowerCase()}`;
  const read = async (metric: 'state' | 'apy') => {
    const payload = await morphoReadApiFetcher(
      `${path}/${metric}/history`,
      new URLSearchParams({ lookback: hourly && metric === 'state' ? 'seven_days' : lookback }),
      signal,
    );
    return history.parse(payload).data;
  };
  // Hourly prices already contain the full six-hour return inputs. Only
  // request a second series if those inputs cannot supply the chart.
  const state = await read('state').catch(() => []);
  signal?.throwIfAborted();
  const nativeApy: Point[] = [];
  const hourlyPrices = new Map<number, number>();
  const sharePrice: Point[] = [];
  const totalAssets: Point[] = [];
  for (const item of state) {
    const row = statePoint.safeParse(item);
    if (!row.success) continue;
    const point = row.data;
    const price = Number(formatUnits(BigInt(point.share_price_ray), 27));
    if (hourly) hourlyPrices.set(point.timestamp, price);
    if (point.timestamp < startTimestamp || point.timestamp > endTimestamp) continue;
    totalAssets.push({ timestamp: point.timestamp, value: Number(formatUnits(BigInt(point.total_assets), assetDecimals)) });
    sharePrice.push({ timestamp: point.timestamp, value: price });
  }
  // The old chart used a trailing six-hour return. Only hourly state
  // history has pairs that can reproduce that window exactly.
  const sixHourRates: Point[] = [];
  for (const point of sharePrice) {
    const pastValue = hourlyPrices.get(point.timestamp - VAULT_APY_WINDOW);
    if (!pastValue) continue;
    const value = computeAnnualizedApyFromValueGrowth({ pastValue, currentValue: point.value, periodSeconds: VAULT_APY_WINDOW });
    if (value !== null) sixHourRates.push({ timestamp: point.timestamp, value });
  }
  if (sixHourRates.length < 2) {
    const apy = await read('apy')
      .then(parseApyPoints)
      .catch((error: unknown) => {
        signal?.throwIfAborted();
        if (sharePrice.length < 2) throw error;
        return [];
      });
    for (const point of apy) {
      if (point.timestamp < startTimestamp || point.timestamp > endTimestamp) continue;
      nativeApy.push({ timestamp: point.timestamp, value: point.apy });
    }
  }
  return {
    nativeApy: (sixHourRates.length >= 2 ? sixHourRates : nativeApy).sort(byTime),
    nativeApyLookbackSeconds: sixHourRates.length >= 2 ? VAULT_APY_WINDOW : nativeApyLookbackSeconds,
    sharePrice: sharePrice.sort(byTime),
    totalAssets: totalAssets.sort(byTime),
  };
}

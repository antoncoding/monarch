import { unstable_cache } from 'next/cache';
import { fetchRobinhoodStockTokens } from '@/data-sources/robinhood-api/assets';

// Cache validated results. An upstream outage must not replace the last successful catalog.
const getCachedTokens = unstable_cache(fetchRobinhoodStockTokens, ['robinhood-stock-tokens:v1'], { revalidate: 1800 });

export async function GET() {
  try {
    return Response.json(await getCachedTokens(), { headers: { 'Cache-Control': 'public, max-age=300' } });
  } catch {
    return Response.json({ error: 'Robinhood Stock Token catalog unavailable.' }, { status: 502 });
  }
}

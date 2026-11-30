import { z } from 'zod';
import { SupportedNetworks } from '@/utils/supported-networks';

const ROBINHOOD_ASSETS_URL = 'https://api.robinhood.com/rhj/assets';
const ROBINHOOD_ASSETS_TIMEOUT_MS = 8_000;

const addressSchema = z
  .string()
  .regex(/^0x[0-9a-f]{40}$/i)
  .transform((address) => address.toLowerCase());
export const robinhoodStockTokensSchema = z.array(
  z.object({
    address: addressSchema,
    symbol: z.string().trim().min(1),
    decimals: z.number().int().min(0).max(255),
    logoUrl: z.string().url().startsWith('https://'),
  }),
);

type RobinhoodStockToken = z.infer<typeof robinhoodStockTokensSchema>[number];
const upstreamAssetSchema = z.object({
  tokenSymbol: robinhoodStockTokensSchema.element.shape.symbol,
  tokenDecimals: robinhoodStockTokensSchema.element.shape.decimals,
  logoUrl: robinhoodStockTokensSchema.element.shape.logoUrl,
  status: z.enum(['ASSET_STATUS_ACTIVE', 'ASSET_STATUS_INACTIVE', 'ASSET_STATUS_UNSPECIFIED']),
  deployments: z.array(z.object({ contractAddress: addressSchema, chainId: z.number().int() })),
});
const upstreamSchema = z.object({ assets: z.array(upstreamAssetSchema) });

/** Returns canonical active Robinhood Chain deployments. Request failures and malformed catalogs reject. */
export async function fetchRobinhoodStockTokens(): Promise<RobinhoodStockToken[]> {
  const response = await fetch(ROBINHOOD_ASSETS_URL, {
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(ROBINHOOD_ASSETS_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Robinhood Stock Token API returned ${response.status}.`);

  const { assets } = upstreamSchema.parse(await response.json());
  const tokens = new Map<string, RobinhoodStockToken>();
  for (const { status, deployments, tokenSymbol, tokenDecimals, logoUrl } of assets) {
    if (status !== 'ASSET_STATUS_ACTIVE') continue;

    for (const { chainId, contractAddress } of deployments) {
      if (chainId !== SupportedNetworks.Robinhood || tokens.has(contractAddress)) continue;
      tokens.set(contractAddress, { address: contractAddress, symbol: tokenSymbol, decimals: tokenDecimals, logoUrl });
    }
  }

  if (tokens.size === 0) throw new Error('Robinhood Stock Token API returned no active Robinhood Chain tokens.');
  return [...tokens.values()];
}

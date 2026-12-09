import { z } from 'zod';
import { isBlockedMarketToken } from '@/utils/markets';
import { getMonarchApiAuthHeaders } from '@/utils/monarchApiAuth';
import { getViemChain, isSupportedChain } from '@/utils/networks';
import { infoToKey, type ERC20Token } from '@/utils/tokens';
import { DATA_API_BASE_URL } from '@/utils/urls';

const listedToken = z.object({
  chainId: z.number().int(),
  address: z.string().regex(/^0x[0-9a-f]{40}$/i),
  decimals: z.number().int().min(0).max(255),
  symbol: z.string().trim().min(1),
  logoURI: z.string().url().startsWith('https://').nullable(),
  isMorphoListed: z.literal(true),
});
const catalogSchema = z.object({ updatedAt: z.number().int().positive(), tokens: z.array(z.unknown()) });
export type ListedTokenCatalog = { updatedAt: number; tokens: z.infer<typeof listedToken>[] };

/** Empty lists are valid. A failed request or malformed envelope is unavailable. */
export async function fetchListedTokens(): Promise<ListedTokenCatalog> {
  if (!DATA_API_BASE_URL) throw new Error('Token catalog API is not configured.');
  const response = await fetch(`${DATA_API_BASE_URL}/v1/tokens/listed`, {
    headers: getMonarchApiAuthHeaders(),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Listed token request failed: ${response.status}`);
  const { updatedAt, tokens } = catalogSchema.parse(await response.json());
  const valid = tokens.flatMap((token) => {
    const result = listedToken.safeParse(token);
    return result.success ? [result.data] : [];
  });
  if (tokens.length && !valid.length) throw new Error('Invalid listed token catalog.');
  return { updatedAt, tokens: valid };
}

export function addListedTokens(existing: ERC20Token[], catalog?: ListedTokenCatalog): ERC20Token[] {
  if (!catalog?.tokens.length) return existing;
  const known = new Set(existing.flatMap((token) => token.networks.map((n) => infoToKey(n.address, n.chain.id))));
  const additions: ERC20Token[] = [];
  for (const token of catalog.tokens) {
    const key = infoToKey(token.address, token.chainId);
    if (!isSupportedChain(token.chainId) || isBlockedMarketToken(token.address) || known.has(key)) continue;
    known.add(key);
    additions.push({
      symbol: token.symbol,
      decimals: token.decimals,
      networks: [{ chain: getViemChain(token.chainId), address: token.address }],
      img: token.logoURI ?? undefined,
      source: 'morpho',
    });
  }
  return [...existing, ...additions];
}

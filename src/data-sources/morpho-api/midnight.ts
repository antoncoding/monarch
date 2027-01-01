import type { Address, Hex } from 'viem';
import { z } from 'zod';
import { fetchMorphoList, morphoReadApiFetcher } from './fetchers';

const address = z
  .string()
  .regex(/^0x[0-9a-f]{40}$/i)
  .transform((value) => value.toLowerCase() as Address);
const id = z
  .string()
  .regex(/^0x[0-9a-f]{64}$/i)
  .transform((value) => value.toLowerCase() as Hex);
const uint = z
  .string()
  .regex(/^\d{1,78}$/)
  .transform(BigInt);
const chain = z.number().int().positive().safe();
const timestamp = z.number().int().nonnegative().safe();
const identity = z.object({
  chain_id: chain,
  market_id: id,
  market_family_id: id,
  loan_token: address,
  maturity: timestamp,
});

function marketIdentity(row: z.infer<typeof identity>) {
  return {
    chainId: row.chain_id,
    marketId: row.market_id,
    marketFamilyId: row.market_family_id,
    loanToken: row.loan_token,
    maturity: row.maturity,
  };
}

const position = identity
  .extend({
    user_address: address,
    created_at: timestamp,
    type: z.enum(['lend', 'borrow', 'collateral_only']),
    credit: uint,
    // Average cost of the open lots, WAD-scaled on top of loan-token decimals.
    // https://docs.morpho.org/api/midnight/positions/list-positions/
    cost_basis: uint.nullish(),
    pending_fee: uint,
    debt: uint,
    loss_factor: uint,
    effective_apr: z.number().finite().nullable(),
    collaterals: z.array(z.object({ token: address, amount: uint })),
  })
  .refine((row) => row.pending_fee <= row.credit, 'Midnight fee exceeds credit')
  .transform((row) => ({
    ...marketIdentity(row),
    userAddress: row.user_address,
    createdAt: row.created_at,
    type: row.type,
    credit: row.credit,
    costBasisWad: row.cost_basis ?? null,
    pendingFee: row.pending_fee,
    // The indexed credit already reflects losses. Face value is neither NAV nor immediately available liquidity.
    netCredit: row.credit - row.pending_fee,
    debt: row.debt,
    lossFactor: row.loss_factor,
    effectiveApr: row.effective_apr,
    collaterals: row.collaterals,
  }));

const market = identity
  .extend({
    listed: z.boolean(),
    enter_gate: address,
    liquidator_gate: address,
    rcf_threshold: uint,
    lend_depth: uint.nullable(),
    borrow_depth: uint.nullable(),
    collaterals: z.array(z.object({ token: address, lltv: uint, liquidation_cursor: uint, oracle: address })),
  })
  .transform((row) => ({
    ...marketIdentity(row),
    listed: row.listed,
    enterGate: row.enter_gate,
    liquidatorGate: row.liquidator_gate,
    rcfThreshold: row.rcf_threshold,
    lendDepth: row.lend_depth,
    borrowDepth: row.borrow_depth,
    collaterals: row.collaterals.map(({ token, lltv, liquidation_cursor, oracle }) => ({
      token,
      lltv,
      liquidationCursor: liquidation_cursor,
      oracle,
    })),
  }));

export type MidnightPosition = z.infer<typeof position>;
export type MidnightMarket = z.infer<typeof market>;

/** Each Midnight adapter owns its vault's credit. Keep matured, unredeemed positions and unlisted markets. */
export async function fetchMidnightPositions(adapterAddress: string, chainId: number, signal?: AbortSignal): Promise<MidnightPosition[]> {
  const adapter = address.parse(adapterAddress);
  const rows = await fetchMorphoList(
    `/v0/midnight/users/${adapter}/positions`,
    { chain_ids: String(chain.parse(chainId)), limit: '100' },
    signal,
  );
  const positions = new Map<Hex, MidnightPosition>();
  for (const row of rows) {
    const item = position.parse(row);
    if (item.chainId !== chainId || item.userAddress !== adapter) throw new Error('Mismatched Midnight position');
    positions.set(item.marketId, item);
  }
  return Array.from(positions.values());
}

const MARKET_BATCH_SIZE = 100;

/** The list endpoint accepts up to 100 market IDs. Never start an unfiltered read for an empty vault. */
export async function fetchMidnightMarkets(marketIds: readonly string[], chainId: number, signal?: AbortSignal): Promise<MidnightMarket[]> {
  const ids = Array.from(new Set(marketIds.map((key) => id.parse(key))));
  const markets = new Map<Hex, MidnightMarket>();
  for (let start = 0; start < ids.length; start += MARKET_BATCH_SIZE) {
    const batch = ids.slice(start, start + MARKET_BATCH_SIZE);
    const rows = await fetchMorphoList(
      '/v0/midnight/markets',
      { chain_ids: String(chain.parse(chainId)), market_ids: batch.join(','), limit: '100' },
      signal,
    );
    for (const row of rows) {
      const item = market.parse(row);
      if (item.chainId !== chainId || !batch.includes(item.marketId)) throw new Error('Mismatched Midnight market');
      markets.set(item.marketId, item);
    }
  }
  return Array.from(markets.values());
}

const trade = z.object({
  id: z.string().min(1),
  chain_id: chain,
  market_id: id,
  tx_hash: id,
  created_at: timestamp,
  event_type: z.enum(['lend', 'borrow']),
  data: z.object({ account: address, buyer: address, seller: address, assets: uint }),
});
const trades = z.object({ data: z.array(trade.nullable().catch(null)), cursor: z.string().min(1).max(4096).nullable() });
type TradeScope = Pick<MidnightPosition, 'chainId' | 'marketId' | 'userAddress' | 'createdAt'>;

export async function fetchMidnightLends(position: TradeScope, cursor?: string, signal?: AbortSignal) {
  const adapter = address.parse(position.userAddress);
  const params = new URLSearchParams({
    chain_ids: String(position.chainId),
    market_ids: id.parse(position.marketId),
    event_types: 'lend',
    created_at_gte: String(timestamp.parse(position.createdAt)),
    limit: '6',
  });
  if (cursor) params.set('cursor', cursor);
  const page = trades.parse(await morphoReadApiFetcher(`/v0/midnight/users/${adapter}/transactions`, params, signal));
  if (page.cursor === cursor || (!page.data.length && page.cursor)) throw new Error('Midnight trade history did not advance');
  const seen = new Set<string>();
  const valid = page.data.filter((row) => row != null);
  if (page.data.length && !valid.length) throw new Error('Invalid Midnight trade history');
  const rows = valid.map((row) => {
    if (
      seen.has(row.id) ||
      row.event_type !== 'lend' ||
      row.chain_id !== position.chainId ||
      row.market_id !== position.marketId ||
      row.created_at < position.createdAt ||
      row.data.account !== adapter ||
      row.data.buyer !== adapter
    )
      throw new Error('Unexpected Midnight lending event');
    seen.add(row.id);
    return { id: row.id, hash: row.tx_hash, timestamp: row.created_at, counterparty: row.data.seller, amount: row.data.assets };
  });
  return { rows, next: page.cursor ?? undefined, incomplete: valid.length !== page.data.length };
}

export type MidnightLend = Awaited<ReturnType<typeof fetchMidnightLends>>['rows'][number];

// A seller may be exiting existing credit. Only call it a borrower when Morpho
// also indexes a borrow leg for that exact log. One bounded check per visible
// page, never a market history scan or a request for each trade.
export async function fetchMatchedBorrows(position: TradeScope, lends: MidnightLend[], signal?: AbortSignal) {
  if (!lends.length) return [];
  const times = lends.map((l) => l.timestamp);
  const params = new URLSearchParams({
    chain_ids: String(position.chainId),
    event_types: 'borrow',
    created_at_gte: String(Math.min(...times)),
    created_at_lte: String(Math.max(...times)),
    limit: '100',
  });
  const page = trades.parse(await morphoReadApiFetcher(`/v0/midnight/markets/${id.parse(position.marketId)}/transactions`, params, signal));
  return lends
    .filter((lend) => {
      const log = lend.id.match(/^(.+):\d+$/)?.[1];
      return (
        log &&
        page.data.some(
          (row) =>
            row?.event_type === 'borrow' &&
            row.chain_id === position.chainId &&
            row.market_id === position.marketId &&
            row.created_at === lend.timestamp &&
            row.tx_hash === lend.hash &&
            row.id.match(/^(.+):\d+$/)?.[1] === log &&
            row.data.account === lend.counterparty &&
            row.data.seller === lend.counterparty &&
            row.data.buyer === position.userAddress,
        )
      );
    })
    .map((lend) => lend.id);
}

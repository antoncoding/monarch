import type { QueryClient } from '@tanstack/react-query';
import { type Address, erc20Abi } from 'viem';
import type { Config } from 'wagmi';
import { readContractQueryOptions } from 'wagmi/query';

type SupplyAllowance = {
  chainId: number;
  token: Address;
  owner: Address;
  spender: Address;
};

// Recheck at submission, including after a failed confirmation read. A cached
// zero must not trigger another approval if the previous one was mined.
export async function readSupplyAllowance(config: Config, client: QueryClient, { chainId, token, owner, spender }: SupplyAllowance) {
  try {
    return await client.fetchQuery({
      ...readContractQueryOptions(config, { chainId, address: token, abi: erc20Abi, functionName: 'allowance', args: [owner, spender] }),
      staleTime: 0,
      retry: false,
    });
  } catch {
    throw new Error('Could not verify the token allowance. Check your network and try again.');
  }
}

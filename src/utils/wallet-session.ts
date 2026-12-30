import type EthereumProvider from '@walletconnect/ethereum-provider';
import type { Address } from 'viem';
import type { Connector } from 'wagmi';

export const RECONNECT_WALLET_MESSAGE = 'Disconnect and reconnect your wallet on this network to enable transactions.';

// Inspect the approved session, not the optional methods requested by the dapp.
// Passing a chain ID to getProvider would itself trigger a WalletConnect chain switch.
export async function getWalletConnectMethods(connector: Connector | undefined, chainId: number, account: Address) {
  if (connector?.type !== 'walletConnect') return undefined;

  const provider = (await connector.getProvider()) as EthereumProvider | undefined;
  const session = provider?.session;
  const chain = `eip155:${chainId}`;
  const namespace = session?.namespaces?.[chain] ?? session?.namespaces?.eip155;
  if (
    !namespace ||
    (session?.expiry !== undefined && session.expiry <= Date.now() / 1000) ||
    !namespace.accounts?.some((entry) => entry.toLowerCase() === `${chain}:${account.toLowerCase()}`) ||
    !namespace.methods?.includes('eth_sendTransaction')
  ) {
    throw new Error(RECONNECT_WALLET_MESSAGE);
  }
  return namespace.methods;
}

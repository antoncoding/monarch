import { createPublicClient, type PublicClient, type Transport } from 'viem';
import { arbitrum, base, etherlink, mainnet, monad, optimism, polygon, unichain } from 'viem/chains';
import { getDefaultRPC, getViemChain, SupportedNetworks, hyperEvm, katana, robinhood } from './networks';
import { createReadQueue } from './read-queue';
import { createRpcTransport } from './rpc-transport';

// Default clients (cached)
let defaultClients: Partial<Record<SupportedNetworks, PublicClient>> = {};

// Initialize default clients
const initializeDefaultClients = () => {
  if (Object.keys(defaultClients).length === 0) {
    defaultClients = {
      [SupportedNetworks.Mainnet]: createPublicClient({
        chain: mainnet,
        transport: createRpcTransport(SupportedNetworks.Mainnet, getDefaultRPC(SupportedNetworks.Mainnet)),
      }),
      [SupportedNetworks.Optimism]: createPublicClient({
        chain: optimism,
        transport: createRpcTransport(SupportedNetworks.Optimism, getDefaultRPC(SupportedNetworks.Optimism)),
      }) as PublicClient,
      [SupportedNetworks.Base]: createPublicClient({
        chain: base,
        transport: createRpcTransport(SupportedNetworks.Base, getDefaultRPC(SupportedNetworks.Base)),
      }) as PublicClient,
      [SupportedNetworks.Polygon]: createPublicClient({
        chain: polygon,
        transport: createRpcTransport(SupportedNetworks.Polygon, getDefaultRPC(SupportedNetworks.Polygon)),
      }),
      [SupportedNetworks.Unichain]: createPublicClient({
        chain: unichain,
        transport: createRpcTransport(SupportedNetworks.Unichain, getDefaultRPC(SupportedNetworks.Unichain)),
      }) as PublicClient,
      [SupportedNetworks.Arbitrum]: createPublicClient({
        chain: arbitrum,
        transport: createRpcTransport(SupportedNetworks.Arbitrum, getDefaultRPC(SupportedNetworks.Arbitrum)),
      }) as PublicClient,
      [SupportedNetworks.Etherlink]: createPublicClient({
        chain: etherlink,
        transport: createRpcTransport(SupportedNetworks.Etherlink, getDefaultRPC(SupportedNetworks.Etherlink)),
      }) as PublicClient,
      [SupportedNetworks.HyperEVM]: createPublicClient({
        chain: hyperEvm,
        transport: createRpcTransport(SupportedNetworks.HyperEVM, getDefaultRPC(SupportedNetworks.HyperEVM)),
      }) as PublicClient,
      [SupportedNetworks.Monad]: createPublicClient({
        chain: monad,
        transport: createRpcTransport(SupportedNetworks.Monad, getDefaultRPC(SupportedNetworks.Monad)),
      }) as PublicClient,
      [SupportedNetworks.Robinhood]: createPublicClient({
        chain: robinhood,
        transport: createRpcTransport(SupportedNetworks.Robinhood, getDefaultRPC(SupportedNetworks.Robinhood)),
      }) as PublicClient,
      [SupportedNetworks.Katana]: createPublicClient({
        chain: katana,
        transport: createRpcTransport(SupportedNetworks.Katana, getDefaultRPC(SupportedNetworks.Katana)),
      }) as PublicClient,
    };
  }
};

// Create a client with custom RPC URL
function createClientWithCustomRpc(chainId: SupportedNetworks, rpcUrl: string): PublicClient {
  const chain = getViemChain(chainId);
  if (!chain) {
    throw new Error(`Unsupported chainId: ${chainId}`);
  }

  return createPublicClient({
    chain,
    transport: createRpcTransport(chainId, rpcUrl),
  }) as PublicClient;
}

// Get client with optional custom RPC URL
export const getClient = (chainId: SupportedNetworks, customRpcUrl?: string): PublicClient => {
  if (customRpcUrl) {
    return createClientWithCustomRpc(chainId, customRpcUrl);
  }

  initializeDefaultClients();
  const client = defaultClients[chainId];
  if (!client) {
    throw new Error(`Unsupported chainId: ${chainId}`);
  }
  return client;
};

// The default 1 KiB limit splits fixed-size snapshot calls every 15 positions.
export const POSITION_MULTICALL_BYTES = 8 * 1024;

// Only position analytics share this queue. Signing, simulations and transaction
// receipts still use their own transports. Queue each physical call, including
// chunks that viem creates internally for a large multicall.
export const analyticsReads = createReadQueue(6, 100);

export const getAnalyticsClient = (chainId: SupportedNetworks, customRpcUrl: string | undefined, signal: AbortSignal): PublicClient => {
  const transport: Transport = (config) => {
    const rpc = createRpcTransport(chainId, customRpcUrl || getDefaultRPC(chainId))(config);
    return {
      ...rpc,
      request: (args, options) => analyticsReads(() => rpc.request(args, { ...options, retryCount: 0 }), signal),
    };
  };
  return createPublicClient({ chain: getViemChain(chainId), transport }) as PublicClient;
};

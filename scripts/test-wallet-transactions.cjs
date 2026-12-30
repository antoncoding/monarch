// biome-ignore-all lint/style/noDoneCallback: node:test passes TestContext, not a completion callback.
'use strict';
require('tsx/cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { toast } = require('react-toastify');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { createConfig, WagmiProvider } = require('wagmi');
const { walletConnect } = require('wagmi/connectors');
const { connect, disconnect } = require('wagmi/actions');
const { createClient, custom, decodeFunctionData, erc20Abi, maxUint256 } = require('viem');
const { mainnet } = require('viem/chains');

globalThis.React = React;
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  configurable: true,
});
for (const extension of ['.png', '.svg', '.webp', '.jpg']) {
  require.extensions[extension] = (module) => {
    // biome-ignore lint/suspicious/noExportsInTest: Image stub for transitive Next.js imports.
    module.exports = { src: '/test-image.png', width: 16, height: 16 };
  };
}
const { useSupplyMarket } = require('../src/hooks/useSupplyMarket');
const { WithdrawModalContent } = require('../src/modals/supply/withdraw-modal-content');
const { PERMIT2_ADDRESS } = require('../src/utils/permit2');
const { useTransactionProcessStore } = require('../src/stores/useTransactionProcessStore');
const { isUnsupportedWalletMethod } = require('../src/utils/transaction-errors');
const { getWalletConnectMethods } = require('../src/utils/wallet-session');
const { getBundlerV2 } = require('../src/utils/morpho');

const account = `0x${'ab'.repeat(20)}`;
const token = `0x${'22'.repeat(20)}`;
const hash = `0x${'33'.repeat(32)}`;
const market = {
  morphoBlue: { chain: { id: 1 } },
  uniqueKey: hash,
  loanAsset: { address: token, symbol: 'USDC', decimals: 6 },
  collateralAsset: { address: `0x${'44'.repeat(20)}` },
  lltv: '800000000000000000',
  irmAddress: `0x${'55'.repeat(20)}`,
  oracleAddress: `0x${'66'.repeat(20)}`,
  state: { liquidityAssets: '5000000' },
};
const send = 'eth_sendTransaction';
const sign = 'eth_signTypedData_v4';
const accounts = [`eip155:1:${account}`];

async function wallet(t, { methods = [send, sign], allowance = maxUint256, error, standard = false, initialAllowance = 0n } = {}) {
  const requests = [];
  const receipt = Promise.withResolvers();
  // Exercise Wagmi and WalletConnect's Ethereum and Universal providers.
  // Only the session peer and on-chain RPC are offline doubles.
  const storage = new Map();
  const session = { topic: 'offline', namespaces: { eip155: { methods, accounts, events: [] } } };
  const peer = Object.assign(new EventEmitter(), {
    core: {
      projectId: 'offline',
      relayer: { connected: true },
      storage: {
        getItem: async (key) => storage.get(key),
        setItem: async (key, value) => storage.set(key, value),
        removeItem: async (key) => storage.delete(key),
        getKeys: async () => [...storage.keys()],
      },
    },
    session: { getAll: () => [], get: () => session },
    pairing: { getAll: () => [] },
    connect: async ({ optionalNamespaces }) => {
      assert.ok(optionalNamespaces.eip155.methods.includes(sign));
      assert.ok(optionalNamespaces.eip155.methods.includes(send));
      return { approval: async () => session };
    },
    disconnect: async () => {},
    async request({ request: { method, params }, chainId, topic }) {
      assert.equal(chainId, 'eip155:1');
      assert.equal(topic, session.topic);
      requests.push({ method, params });
      if (error) throw error;
      if (method === sign) return `0x${'11'.repeat(65)}`;
      return hash;
    },
  });
  const connector = walletConnect({ projectId: 'offline', client: peer, showQrModal: false });
  const read = t.mock.fn(async () => (requests.length ? allowance : initialAllowance));
  const wait = t.mock.fn(() => receipt.promise);
  const config = createConfig({
    chains: [{ ...mainnet, rpcUrls: { default: { http: ['https://rpc.invalid'] } } }],
    connectors: [connector],
    ssr: true,
    storage: null,
    client: ({ chain }) =>
      createClient({
        chain,
        transport: custom({ request: () => assert.fail('Unexpected RPC') }),
      }).extend(() => ({ waitForTransactionReceipt: wait, readContract: read })),
  });
  await connect(config, { connector: config.connectors[0] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(() => client.clear());
  const notify = t.mock.method(toast, 'error', () => {});
  function render(Probe) {
    renderToString(
      React.createElement(WagmiProvider, { config }, React.createElement(QueryClientProvider, { client }, React.createElement(Probe))),
    );
  }
  let supply;
  render(function Supply() {
    const hook = useSupplyMarket(market);
    if (hook.supplyAmount === 0n) hook.setSupplyAmount(1000000n);
    if (standard && hook.withPermit2) hook.onPermit2Change(false);
    supply = hook.supply;
    return null;
  });
  return { config, requests, receipt, read, wait, notify, render, supply };
}

test('slow mainnet approval must be mined and verified before a signature or supply', async (t) => {
  const { requests, receipt, read, wait, supply } = await wallet(t);
  const pending = supply();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    requests.map((r) => r.method),
    [send],
  );
  const approval = requests[0].params[0];
  assert.equal(approval.to.toLowerCase(), token);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: approval.data }).args, [PERMIT2_ADDRESS, maxUint256]);
  assert.equal(wait.mock.callCount(), 1);
  assert.equal(read.mock.callCount(), 1);
  receipt.resolve({ transactionHash: hash, status: 'success' });
  await pending;
  assert.equal(read.mock.callCount(), 2);
  const check = read.mock.calls[1].arguments[0];
  assert.equal(check.address, token);
  assert.equal(check.args[0].toLowerCase(), account);
  assert.equal(check.args[1], PERMIT2_ADDRESS);
  assert.deepEqual(
    requests.map((r) => r.method),
    [send, sign, send],
  );
  assert.equal(requests[2].params[0].to.toLowerCase(), getBundlerV2(1).toLowerCase());
  const signed = JSON.parse(requests[1].params[1]);
  assert.equal(signed.domain.chainId, 1);
  assert.equal(signed.message.spender.toLowerCase(), getBundlerV2(1).toLowerCase());
  assert.equal(BigInt(signed.message.details.amount), 1000000n);
});

test('failed approval, insufficient allowance or disconnect stops before signing', async (t) => {
  for (const scenario of ['failed', 'insufficient', 'disconnected']) {
    const { requests, receipt, supply, config } = await wallet(t, { allowance: scenario === 'insufficient' ? 999999n : maxUint256 });
    const pending = supply();
    await new Promise((resolve) => setImmediate(resolve));
    if (scenario === 'disconnected') await disconnect(config);
    if (scenario === 'failed') receipt.reject(new Error('Approval reverted'));
    else receipt.resolve({ status: 'success', transactionHash: hash });
    await pending;
    assert.deepEqual(
      requests.map((r) => r.method),
      [send],
    );
    assert.equal(useTransactionProcessStore.getState().hasActiveTransactions(), false);
  }
});

test('no Permit2 authorization or automatic alternative transaction if signing is unavailable', async (t) => {
  const { supply, requests, notify } = await wallet(t, { methods: [send] });
  await supply();
  assert.deepEqual(requests, []);
  assert.equal(notify.mock.callCount(), 0);
});

test('WalletConnect checks approved accounts, chain-specific methods and expiry without switching', async () => {
  const session = { namespaces: { eip155: { methods: [send, sign], accounts }, 'eip155:1': { methods: [send], accounts } } };
  const connector = {
    type: 'walletConnect',
    getProvider: async (...args) => {
      assert.equal(args.length, 0);
      return { session };
    },
  };
  assert.deepEqual(await getWalletConnectMethods(connector, 1, account), [send]);
  await assert.rejects(getWalletConnectMethods(connector, 8453, account), /reconnect/);
  await assert.rejects(getWalletConnectMethods(connector, 1, token), /reconnect/);
  session.expiry = 1;
  await assert.rejects(getWalletConnectMethods(connector, 1, account), /reconnect/);
  assert.equal(await getWalletConnectMethods({ type: 'injected' }, 1, account), undefined);
});

test('typed data method failures are distinct from a refusal, timeout or transaction failure', () => {
  const message = 'The method "eth_signTypedData_v4" does not exist / is not available.';
  assert.equal(isUnsupportedWalletMethod(new Error(message), sign), true);
  assert.equal(isUnsupportedWalletMethod({ cause: { code: -32601 } }, sign), true);
  assert.equal(isUnsupportedWalletMethod({ message, cause: { code: 4001 } }, sign), false);
  assert.equal(isUnsupportedWalletMethod(new Error('Request timed out'), sign), false);
  assert.equal(isUnsupportedWalletMethod(new Error('eth_sendTransaction not available'), sign), false);
});

test('withdrawal without a hash shows the error and clears progress', async (t) => {
  const { render, notify, requests } = await wallet(t, { error: { code: 4001, message: 'User rejected the request.' } });
  let submit;
  render(function Withdraw() {
    const form = WithdrawModalContent({ market, position: { market, state: { supplyShares: '50000000', supplyAssets: '5000000' } } });
    function visit(element) {
      if (!React.isValidElement(element)) return;
      if (element.props.ariaLabel === 'Withdrawal amount' && !element.props.value) element.props.setValue(1000000n);
      if (element.props.children === 'Withdraw') submit = element.props.onClick;
      React.Children.forEach(element.props.children, visit);
    }
    visit(form);
    return null;
  });
  submit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    requests.map((r) => r.method),
    [send],
  );
  assert.equal(useTransactionProcessStore.getState().hasActiveTransactions(), false);
  assert.equal(notify.mock.callCount(), 1);
  assert.match(notify.mock.calls[0].arguments[0].props.message, /rejected/i);
});

test('the local WalletConnect opt-out approves only the requested amount for Bundler V2', async (t) => {
  const { requests, receipt, read, supply } = await wallet(t, { standard: true, allowance: 1000000n });
  const pending = supply();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  const spender = getBundlerV2(1);
  const approval = decodeFunctionData({ abi: erc20Abi, data: requests[0].params[0].data });
  assert.equal(approval.functionName, 'approve');
  assert.deepEqual(approval.args, [spender, 1000000n]);
  receipt.resolve({ status: 'success', transactionHash: hash });
  await pending;
  assert.equal(read.mock.calls[1].arguments[0].args[0].toLowerCase(), account);
  assert.equal(read.mock.calls[1].arguments[0].args[1], spender);
  assert.deepEqual(
    requests.map((r) => r.method),
    [send, send],
  );
  const bundler = require('../src/abis/bundlerV2').default;
  const {
    args: [calls],
  } = decodeFunctionData({ abi: bundler, data: requests[1].params[0].data });
  assert.deepEqual(
    calls.map((data) => decodeFunctionData({ abi: bundler, data }).functionName),
    ['erc20TransferFrom', 'morphoSupply'],
  );
});

test('failed allowance verification stops the flow and retry rechecks before approving again', async (t) => {
  const { requests, receipt, read, supply, notify } = await wallet(t, { standard: true });
  read.mock.mockImplementationOnce(async () => {
    throw Object.assign(new Error('eth_call is not available'), { code: -32601 });
  }, 1);
  receipt.resolve({ status: 'success', transactionHash: hash });
  await supply();
  assert.equal(requests.length, 1);
  assert.match(notify.mock.calls[0].arguments[0].props.message, /verify the token allowance/);
  await supply();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].params[0].to.toLowerCase(), getBundlerV2(1).toLowerCase());
});

test('an exact Permit2 allowance skips approval and signature failure never sends a transaction', async (t) => {
  for (const code of [-32601, 4001]) {
    const error = {
      code,
      message: code === 4001 ? 'User rejected the request.' : 'the method eth_signTypedData_v4 does not exist/is not available',
    };
    const { requests, supply, notify } = await wallet(t, { initialAllowance: 1000000n, error });
    await supply();
    assert.deepEqual(
      requests.map((r) => r.method),
      [sign],
    );
    assert.equal(useTransactionProcessStore.getState().hasActiveTransactions(), false);
    assert.equal(notify.mock.callCount(), code === 4001 ? 1 : 0);
  }
});

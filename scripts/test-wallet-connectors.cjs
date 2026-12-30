// biome-ignore-all lint/style/noDoneCallback: node:test passes TestContext, not a completion callback.
'use strict';
require('tsx/cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');

for (const extension of ['.png', '.svg', '.webp', '.jpg']) {
  require.extensions[extension] = (module) => {
    // biome-ignore lint/suspicious/noExportsInTest: Image stub for transitive Next.js imports.
    module.exports = { src: '/test-image.png', width: 16, height: 16 };
  };
}

// Load the real config in a separate process before any server-side RainbowKit imports.
test('RainbowKit loads the Wagmi catalog and shares the QR provider with custom wallets', async (t) => {
  // RainbowKit selects mock connectors on the server. Exercise the browser configuration offline.
  globalThis.window = Object.assign(new EventTarget(), {
    location: new URL('https://monarch.invalid/'),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator,
  });
  window.parent = window;
  t.after(() => {
    globalThis.window = undefined;
  });
  const { EthereumProvider } = await import('@walletconnect/ethereum-provider');
  t.mock.method(EthereumProvider, 'init', async () => Object.assign(new EventEmitter(), { events: new EventEmitter() }));
  // The ESM import also catches missing named exports such as gemini at build time.
  await import('@rainbow-me/rainbowkit/wallets');
  const { wagmiConfig } = require('../src/config/wagmi');
  const connectors = wagmiConfig.connectors.filter((c) => c.type === 'walletConnect' && !c.rkDetails.isWalletConnectModalConnector);
  assert.ok(connectors.some((c) => c.rkDetails.id === 'walletConnect'));
  assert.ok(connectors.some((c) => c.rkDetails.id === 'safe-walletconnect'));
  const providers = await Promise.all(connectors.map((c) => c.getProvider()));
  assert.equal(new Set(providers).size, 1);
});

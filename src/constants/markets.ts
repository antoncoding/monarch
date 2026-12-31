export const DEFAULT_MIN_SUPPLY_USD = 1000;
export const DEFAULT_MIN_LIQUIDITY_USD = 10_000;

// APY values are stored as decimals: 1 = 100%, 5 = 500%.
// The default lock guard only hides clearly frozen markets with absurd APY.
// ETH-pegged loan markets get a tighter guard because several locked WETH
// markets sit around 200%, which is far below the generic 500% cutoff but
// still not a useful live market signal.
export const LOCKED_MARKET_APY_THRESHOLDS = {
  default: 5,
  ethPegLoanAsset: 1,
} as const;

export const LOCKED_MARKET_APY_THRESHOLD = LOCKED_MARKET_APY_THRESHOLDS.default;

// Unlisted USDC lookalikes observed on Ethereum, Unichain and Base.
// Check deployments against https://developers.circle.com/stablecoins/usdc-contract-addresses
// Keep Polygon's legacy PoS bridge separate from both these addresses and native USDC.
export const UNLISTED_USDC_LOOKALIKES = [
  { chainId: 1, address: '0x59d5c6f5fdf8fa53c6fe44bb053b41ab1eaaaa23' },
  { chainId: 1, address: '0xb6a9c3375b3a57da78f7c467bd7b91cb8665a61e' },
  { chainId: 1, address: '0xcbfb9b444d9735c345df3a0f66cd89bd741692e9' },
  { chainId: 130, address: '0x050e9ed7b8187b6d298a90b110bbe3dbbcf54ca6' },
  { chainId: 130, address: '0xddf8b45fbc386001ec686836e417d5af8d68e6c1' },
  { chainId: 130, address: '0xef65eb962403b9d016c0fd914e0f17980a1936f8' },
  { chainId: 130, address: '0x3a9c7b18f62e3f2a6e66a89d8720cbd0ce27c4fc' },
  { chainId: 130, address: '0xc22c8ee9b25632492cf6c3bf720caf681fa1f593' },
  { chainId: 8453, address: '0xe722bb8cf375b700bd8e77c172880c6821587688' },
  { chainId: 8453, address: '0xb48bcf35acd74e69bbdef17cdbea9de9983e786b' },
  { chainId: 8453, address: '0x5f5913aa5e21b1be4f2f4855da708e3f8dec1447' },
  { chainId: 8453, address: '0x79ee72cd7fee8d0395f75921bbaa55952feea7f0' },
];

import { type Chain, arbitrum, base, etherlink, mainnet, monad, optimism, polygon, unichain } from 'viem/chains';
import { toChainAssetKey } from './chain-asset-key';
import { getWrappedNativeToken, hyperEvm, katana, robinhood } from './networks';

export type TokenSource = 'local' | 'external' | 'morpho' | 'unknown';

export type SingleChainERC20Basic = {
  symbol: string;
  decimals: number;
  address: string;
};

// A token can be linked to a loose reference asset. USD, ETH, and BTC currently
// have price fallback sources; the broader enum is also used to explain oracle
// path assumptions when scanner feeds use an anchor symbol instead of the token.
export enum TokenPeg {
  USD = 'USD',
  ETH = 'ETH',
  BTC = 'BTC',
  XRP = 'XRP',
  HYPE = 'HYPE',
}

export type ERC20Token = {
  symbol: string;
  img: string | undefined;
  decimals: number;
  networks: { chain: Chain; address: string }[];
  protocol?: {
    name: string;
  };
  isFactoryToken?: boolean;
  source?: TokenSource;

  // Not a hard-peg guarantee. It may backfill market USD values only when a
  // supported reference price exists, and it may label oracle path assumptions.
  peg?: TokenPeg;
};

export type UnknownERC20Token = {
  symbol: string;
  img: undefined;
  decimals: number;
  networks: { chain: Chain; address: string }[];
  isUnknown?: boolean;
  source?: TokenSource;
};

const MORPHO_TOKEN_BASE = '0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842';
const MORPHO_TOKEN_MAINNET = '0x58D97B57BB95320F9a05dC918Aef65434969c2B2';
const MORPHO_LEGACY = '0x9994E35Db50125E0DF82e4c2dde62496CE330999';

const supportedTokens = [
  {
    symbol: 'USDC',
    img: require('../imgs/tokens/usdc.svg') as string,
    decimals: 6,
    networks: [
      { chain: mainnet, address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
      { chain: base, address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
      { chain: polygon, address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359' },
      { chain: optimism, address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85' },
      {
        chain: unichain,
        address: '0x078d782b760474a361dda0af3839290b0ef57ad6',
      },
      {
        chain: arbitrum,
        address: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      },
      { chain: etherlink, address: '0x796Ea11Fa2dD751eD01b53C372fFDB4AAa8f00F9' },
      {
        chain: hyperEvm,
        address: '0xb88339cb7199b77e23db6e890353e22632ba630f',
      },
      { chain: monad, address: '0x754704bc059f8c67012fed69bc8a327a5aafb603' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDT',
    img: require('../imgs/tokens/usdt.webp') as string,
    decimals: 6,
    networks: [
      { chain: mainnet, address: '0xdac17f958d2ee523a2206206994597c13d831ec7' },
      { chain: polygon, address: '0xc2132d05d31c914a87c6611c10748aeb04b58e8f' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'XSGD',
    img: require('../imgs/tokens/xsgd.svg') as string,
    decimals: 6,
    networks: [{ chain: base, address: '0x0A4C9cb2778aB3302996A34BeFCF9a8Bc288C33b' }],
    protocol: {
      name: 'StraitsX',
    },
  },
  {
    symbol: 'eUSD',
    img: require('../imgs/tokens/eusd.png') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xA0d69E286B938e21CBf7E51D71F6A4c8918f482F' },
      { chain: base, address: '0xCfA3Ef56d303AE4fAabA0592388F19d7C3399FB4' },
    ],
    protocol: {
      name: 'Reserve',
      isProxy: true,
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDA',
    img: require('../imgs/tokens/usda.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x0000206329b97DB379d5E1Bf586BbDB969C63274' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USD0',
    img: require('../imgs/tokens/usd0.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x73A15FeD60Bf67631dC6cd7Bc5B6e8da8190aCF5' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'yoUSD',
    img: require('../imgs/tokens/yousd.svg') as string,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0x0000000f2eB9f69274678c76222B35eEc7588a65' }],
    protocol: {
      name: 'YO',
      isProxy: true,
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USD0++',
    img: require('../imgs/tokens/usd0pp.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x35D8949372D46B7a3D5A56006AE77B215fc69bC0' }],
    protocol: {
      name: 'Usual',
      isProxy: true,
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDG',
    img: require('../imgs/tokens/usdg.svg') as string,
    decimals: 6,
    networks: [{ chain: robinhood, address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168' }],
    protocol: {
      name: 'Paxos',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'CASHCAT',
    img: require('../imgs/tokens/cashcat.png') as string,
    decimals: 18,
    networks: [{ chain: robinhood, address: '0x020bfC650A365f8BB26819deAAbF3E21291018b4' }],
  },
  {
    symbol: 'syrupUSDG',
    img: require('../imgs/tokens/syrupusdg.svg') as string,
    decimals: 6,
    networks: [{ chain: robinhood, address: '0x40858070814a57FdF33a613ae84fE0a8b4a874f7' }],
    protocol: {
      name: 'Maple',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'spUSDG',
    img: require('../imgs/tokens/spusdg.png') as string,
    decimals: 6,
    networks: [{ chain: robinhood, address: '0xde770c84FE66E063336b31737cFE9790f18c4087' }],
    protocol: {
      name: 'Spark',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USD1',
    img: require('../imgs/tokens/usd1.webp') as string,
    decimals: 6,
    networks: [{ chain: monad, address: '0x111111d2bf19e43c34263401e0cad979ed1cdb61' }],
    protocol: {
      name: 'World Liberty Financial',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'hyUSD',
    img: require('../imgs/tokens/hyusd.svg') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0xCc7FF230365bD730eE4B352cC2492CEdAC49383e' }],
    protocol: {
      name: 'Resolve',
      isProxy: true,
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'crvUSD',
    img: require('../imgs/tokens/crvusd.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xf939E0A03FB07F59A73314E73794Be0E57ac1b4E' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDe',
    img: require('../imgs/tokens/usde.png') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3' },
      { chain: robinhood, address: '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDtb',
    img: require('../imgs/tokens/usdtb.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xc139190f447e929f090edeb554d95abb8b18ac1c' }],
    protocol: {
      name: 'Ethena',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'AA_FalconXUSDC',
    img: require('../imgs/tokens/aa-falconxusdc.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xc26a6fa2c37b38e549a4a1807543801db684f99c' }],
    protocol: {
      name: 'MEV Capital',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'sUSDe',
    img: require('../imgs/tokens/susde.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497' }],
  },
  {
    symbol: 'FRAX',
    img: require('../imgs/tokens/frax.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x853d955acef822db058eb8505911ed77f175b99e' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'PYUSD',
    img: require('../imgs/tokens/pyusd.png') as string,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0x6c3ea9036406852006290770bedfcaba0e23a0e8' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'tGBP',
    img: require('../imgs/tokens/tgbp.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x27f6c8289550fce67f6b50bed1f519966afe5287' }],
  },
  {
    symbol: 'PST',
    img: require('../imgs/tokens/pst.svg') as string,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0x22aE3D9a738471f405169Af055d31c687087d4c7' }],
  },
  {
    symbol: 'aUSD',
    img: require('../imgs/tokens/aUSD.webp') as string,
    decimals: 6,
    networks: [
      { chain: mainnet, address: '0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a' },
      { chain: monad, address: '0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a' },
    ],
    protocol: {
      name: 'Agora',
      isProxy: true,
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'sUSDS',
    img: require('../imgs/tokens/susds.svg') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD' },
      { chain: base, address: '0x5875eee11cf8398102fdad704c9e96607675467a' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDS',
    img: require('../imgs/tokens/usds.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xdC035D45d973E3EC169d2276DDab16f1e407384F' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'wUSDM',
    img: require('../imgs/tokens/wusdm.png') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0x57F5E098CaD7A3D1Eed53991D4d66C45C9AF7812' },
      { chain: base, address: '0x57F5E098CaD7A3D1Eed53991D4d66C45C9AF7812' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'mF-ONE',
    img: require('../imgs/tokens/mfone.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x238a700eD6165261Cf8b2e544ba797BC11e466Ba' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'sPinto',
    img: require('../imgs/tokens/sPinto.svg') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0x00b174d66adA7d63789087F50A9b9e0e48446dc1' }],
  },
  {
    symbol: 'AVLT',
    img: require('../imgs/tokens/avlt.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x74db7a52773a52699dbc0c01b1254e5301e3e119' }],
  },
  {
    symbol: 'EURe',
    img: require('../imgs/tokens/eure.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x3231Cb76718CDeF2155FC47b5286d82e6eDA273f' }],
  },
  {
    symbol: 'EURC',
    img: require('../imgs/tokens/eurc.png') as string,
    decimals: 6,
    networks: [
      { chain: mainnet, address: '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c' },
      { chain: base, address: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42' },
    ],
  },
  {
    symbol: 'EURCV',
    img: require('../imgs/tokens/eurcv.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x5F7827FDeb7c20b443265Fc2F40845B715385Ff2' }],
  },
  {
    symbol: 'ARGt',
    img: require('../imgs/tokens/argt.png') as string,
    decimals: 18,
    networks: [{ chain: arbitrum, address: '0x59863989d080B22476DB95656d0C3CC18be92214' }],
  },
  {
    symbol: 'BRAt',
    img: require('../imgs/tokens/brat.svg') as string,
    decimals: 18,
    networks: [{ chain: arbitrum, address: '0xc4ed6aba5373d78e160f4df39e011f078be54df8' }],
  },
  {
    symbol: 'COLt',
    img: require('../imgs/tokens/colt.svg') as string,
    decimals: 18,
    networks: [{ chain: arbitrum, address: '0xa16d5db80a45157e0e451750b81ff0cc0b61d558' }],
  },
  {
    symbol: 'CHLt',
    img: require('../imgs/tokens/chlt.svg') as string,
    decimals: 18,
    networks: [{ chain: arbitrum, address: '0xe8dbc4680235ccaeff48e4c0b0eaceebb89e5e17' }],
  },
  {
    symbol: 'PERt',
    img: require('../imgs/tokens/pert.svg') as string,
    decimals: 18,
    networks: [{ chain: arbitrum, address: '0x899438713f62b04d6cd8e8709986f7256fb6e3d9' }],
  },
  {
    symbol: 'BOLt',
    img: require('../imgs/tokens/bolt.svg') as string,
    decimals: 18,
    networks: [{ chain: arbitrum, address: '0x1edf5e61b6a4fe19fef3a695328f61aaa07728ea' }],
  },
  {
    symbol: 'MEXt',
    img: require('../imgs/tokens/mext.svg') as string,
    decimals: 18,
    networks: [{ chain: arbitrum, address: '0xb96aa6babccd738d6644add4912fe5efbebf5a25' }],
  },
  {
    symbol: 'EUTBL',
    img: require('../imgs/tokens/eutbl.webp') as string,
    decimals: 5,
    networks: [
      { chain: mainnet, address: '0xa0769f7A8fC65e47dE93797b4e21C073c117Fc80' },
      { chain: arbitrum, address: '0xcbeb19549054cc0a6257a77736fc78c367216ce7' },
    ],
  },
  {
    symbol: 'WETH',
    img: require('../imgs/tokens/weth.webp') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' },
      { chain: base, address: '0x4200000000000000000000000000000000000006' },
      {
        chain: unichain,
        address: '0x4200000000000000000000000000000000000006',
      },
      {
        chain: optimism,
        address: '0x4200000000000000000000000000000000000006',
      },
      {
        chain: arbitrum,
        address: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1',
      },
      { chain: etherlink, address: '0xfc24f770F94edBca6D6f885E12d4317320BcB401' },
      // wrapped eth on polygon, defined here as it will not be interpreted as "WETH Contract"
      // which is determined by isWETH function
      // This is solely for displaying and linking to eth.
      { chain: polygon, address: '0x7ceb23fd6bc0add59e62ac25578270cff1b9f619' },
      { chain: monad, address: '0xEE8c0E9f1BFFb4Eb878d8f15f368A02a35481242' },
      { chain: robinhood, address: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73' },
    ],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'WPOL',
    img: require('../imgs/tokens/wpol.webp') as string,
    decimals: 18,
    networks: [{ chain: polygon, address: '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270' }],
  },
  {
    symbol: 'WXTZ',
    img: undefined,
    decimals: 18,
    networks: [{ chain: etherlink, address: '0xc9B53AB2679f573e480d01e0f49e2B5CFB7a3EAb' }],
  },
  {
    symbol: 'sDAI',
    img: require('../imgs/tokens/sdai.svg') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0x83F20F44975D03b1b09e64809B757c47f942BEeA' },
      { chain: base, address: '0x99ac4484e8a1dbd6a185380b3a811913ac884d87' },
    ],
  },
  {
    symbol: 'PT-reUSD-25JUN2026',
    img: require('../imgs/tokens/pt-reusd.svg') as string,
    decimals: 6,
    networks: [
      {
        chain: mainnet,
        address: '0x3EAA0F0f0A5d3D595ae4e4b0D27f439d01c3E7b2',
      },
    ],
  },
  {
    symbol: 'wstETH',
    img: require('../imgs/tokens/wsteth.webp') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0' },
      { chain: base, address: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452' },
      {
        chain: arbitrum,
        address: '0x5979D7b546E38E414F7E9822514be443A4800529',
      },
      {
        chain: optimism,
        address: '0x1F32b1c2345538c0c6f582fCB022739c4A194Ebb',
      },
      { chain: monad, address: '0x10Aeaf63194db8d453d4D85a06E5eFE1dd0b5417' },
      {
        chain: unichain,
        address: '0xc02fe7317d4eb8753a02c35fe019786854a92001',
      },
    ],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'cbETH',
    img: require('../imgs/tokens/cbeth.png') as string,
    decimals: 18,
    networks: [{ address: '0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22', chain: base }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'DAI',
    img: require('../imgs/tokens/dai.webp') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0x6B175474E89094C44Da98b954EedeAC495271d0F' },
      { chain: base, address: '0x50c5725949a6f0c72e6c4a641f24049a917db0cb' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'gtWETH',
    img: undefined,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x2371e134e3455e0593363cBF89d3b6cf53740618' }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'XPC',
    img: undefined,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0xCE8e559Ac89c2bDC97Bdb5F58705c54dB9cB77dC' }],
  },
  {
    symbol: 'osETH',
    img: require('../imgs/tokens/oseth.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xf1C9acDc66974dFB6dEcB12aA385b9cD01190E38' }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'WBTC',
    img: require('../imgs/tokens/wbtc.png') as string,
    decimals: 8,
    networks: [
      { chain: mainnet, address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' },
      { chain: polygon, address: '0x1bfd67037b42cf73acf2047067bd4f2c47d9bfd6' },
      { chain: optimism, address: '0x68f180fcCe6836688e9084f035309E29Bf0A2095' },
      { chain: etherlink, address: '0xbFc94CD2B1E55999Cfc7347a9313e88702B83d0F' },
      {
        chain: unichain,
        address: '0x927B51f251480a681271180DA4de28D44EC4AfB8',
      },
      {
        chain: arbitrum,
        address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f',
      },
      { chain: monad, address: '0x0555E30da8f98308EdB960aa94C0Db47230d2B9c' },
    ],
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'kBTC',
    img: require('../imgs/tokens/kbtc.png') as string,
    decimals: 8,
    networks: [{ chain: mainnet, address: '0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98' }],
    protocol: {
      name: 'Kraken',
    },
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'cbBTC',
    img: require('../imgs/tokens/cbbtc.webp') as string,
    decimals: 8,
    networks: [
      { chain: mainnet, address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf' },
      { chain: base, address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf' },
      { chain: monad, address: '0xd18b7EC58Cdf4876f6AfEbd3eD1730E4Ce10414b' },
    ],
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'mHyperBTC',
    img: require('../imgs/tokens/mhyperbtc.png') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xC8495EAFf71D3A563b906295fCF2f685b1783085' },
      { chain: monad, address: '0xf7Cf282eC810fDed974F99c0163E792f432892BC' },
    ],
    protocol: {
      name: 'Midas',
    },
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'mGLO',
    img: require('../imgs/tokens/mglo.png') as string,
    decimals: 18,
    networks: [
      { chain: base, address: '0xFCc9Cc1209651Ed8867332d6F664CF82743A2584' },
      { chain: robinhood, address: '0xFEd493F38c1aAcb4EA4e6A11F8b9287849EE0096' },
    ],
    protocol: {
      name: 'Midas',
    },
  },
  {
    symbol: 'nvPRIME',
    img: require('../imgs/tokens/nvprime.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xC360e625F19A7ea47e47810B13E386221d5187D1' }],
    protocol: {
      name: 'Nuva',
    },
  },
  {
    symbol: 'mWIN',
    img: require('../imgs/tokens/mwin.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x4E72025984424E52838cf8953E2863eFf036B67A' }],
    protocol: {
      name: 'Midas',
    },
  },
  {
    symbol: 'mBASIS',
    img: require('../imgs/tokens/mbasis.png') as string,
    decimals: 18,
    networks: [{ chain: etherlink, address: '0x2247B5A46BB79421a314aB0f0b67fFd11dd37Ee4' }],
    protocol: {
      name: 'Midas',
    },
  },
  {
    symbol: 'xU3O8',
    img: require('../imgs/tokens/xu3o8.png') as string,
    decimals: 18,
    networks: [{ chain: etherlink, address: '0x79052ab3c166d4899a1e0dd033ac3b379af0b1fd' }],
    protocol: {
      name: 'Midas',
    },
  },
  {
    symbol: 'XAUE',
    img: require('../imgs/tokens/xaue.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xd5d6840ed95f58faf537865dca15d5f99195f87a' }],
    protocol: {
      name: 'Aurise Foundation',
    },
  },
  {
    symbol: 'XAUt',
    img: require('../imgs/tokens/xaut.svg') as string,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0x68749665ff8d2d112fa859aa293f07a622782f38' }],
    protocol: {
      name: 'Tether',
    },
  },
  {
    symbol: 'mMEV',
    img: require('../imgs/tokens/mmev.svg') as string,
    decimals: 18,
    networks: [{ chain: etherlink, address: '0x5542F82389b76C23f5848268893234d8A63fd5c8' }],
    protocol: {
      name: 'Midas',
    },
  },
  {
    symbol: 'mTBILL',
    img: require('../imgs/tokens/mtbill.png') as string,
    decimals: 18,
    networks: [{ chain: etherlink, address: '0xDD629E5241CbC5919847783e6C96B2De4754e438' }],
    protocol: {
      name: 'Midas',
    },
  },
  {
    symbol: 'tBTC',
    img: require('../imgs/tokens/tbtc.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x18084fbA666a33d37592fA2633fD49a74DD93a88' }],
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'lBTC',
    img: require('../imgs/tokens/lbtc.webp') as string,
    decimals: 8,
    networks: [
      { chain: mainnet, address: '0x8236a87084f8B84306f72007F36F2618A5634494' },
      { chain: base, address: '0xecAc9C5F704e954931349Da37F60E39f515c11c1' },
    ],
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'eBTC',
    img: require('../imgs/tokens/ebtc.webp') as string,
    decimals: 8,
    networks: [{ chain: mainnet, address: '0x657e8C867D8B37dCC18fA4Caead9C45EB088C642' }],
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'rsETH',
    img: require('../imgs/tokens/rseth.png') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xA1290d69c65A6Fe4DF752f95823fae25cB99e5A7' },
      {
        chain: unichain,
        address: '0xc3eACf0612346366Db554C991D7858716db09f58',
      },
    ],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'MKR',
    img: require('../imgs/tokens/mkr.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2' }],
  },
  {
    symbol: 'weETH',
    img: require('../imgs/tokens/weeth.webp') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xCd5fE23C85820F7B72D0926FC9b05b43E359b7ee' },
      { chain: base, address: '0x04C0599Ae5A44757c0af6F9eC3b93da8976c150A' },
      {
        chain: unichain,
        address: '0x7DCC39B4d1C53CB31e1aBc0e358b43987FEF80f7',
      },
      { chain: katana, address: '0x9893989433e7a383Cb313953e4c2365107dc19a7' },
    ],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'apxETH',
    img: require('../imgs/tokens/apxeth.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x9Ba021B0a9b958B5E75cE9f6dff97C7eE52cb3E6' }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'bsdETH',
    img: require('../imgs/tokens/bsdETH.svg') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0xCb327b99fF831bF8223cCEd12B1338FF3aA322Ff' }],
    protocol: {
      name: 'Reserve',
      isProxy: true,
    },
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'ETH+',
    img: require('../imgs/tokens/eth+.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xE72B141DF173b999AE7c1aDcbF60Cc9833Ce56a8' }],
    protocol: {
      name: 'Reserve',
      isProxy: true,
    },
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'LDO',
    img: require('../imgs/tokens/ldo.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32' }],
  },
  {
    symbol: 'rETH',
    img: require('../imgs/tokens/reth.webp') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xae78736Cd615f374D3085123A210448E74Fc6393' },
      { chain: base, address: '0xB6fe221Fe9EeF5aBa221c348bA20A1Bf5e73624c' },
    ],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'ezETH',
    img: require('../imgs/tokens/ezeth.webp') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xbf5495Efe5DB9ce00f80364C8B423567e58d2110' },
      { chain: base, address: '0x2416092f143378750bb29b79eD961ab195CcEea5' },
      {
        chain: unichain,
        address: '0x2416092f143378750bb29b79eD961ab195CcEea5',
      },
    ],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'ynETHx',
    img: require('../imgs/tokens/ynethx.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x657d9ABA1DBb59e53f9F3eCAA878447dCfC96dCb' }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'ynUSDx',
    img: require('../imgs/tokens/ynusdx.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x3DB228FE836D99Ccb25Ec4dfdC80ED6d2CDdCB4b' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'ynRWAx',
    img: require('../imgs/tokens/ynrwax.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x01Ba69727E2860b37bc1a2bd56999c1aFb4C15D8' }],
  },
  {
    symbol: 'thBILL',
    img: require('../imgs/tokens/thbill.svg') as string,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0x5FA487BCa6158c64046B2813623e20755091DA0b' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'stEUR',
    img: require('../imgs/tokens/steur.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x004626A008B1aCdC4c74ab51644093b155e59A23' }],
  },
  {
    symbol: 'CRV',
    img: require('../imgs/tokens/crv.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xD533a949740bb3306d119CC777fa900bA034cd52' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'DEGEN',
    img: require('../imgs/tokens/degen.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed' }],
  },
  {
    symbol: 'LINK',
    img: require('../imgs/tokens/link.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x514910771AF9Ca656af840dff83E8264EcF986CA' }],
  },
  {
    symbol: 'wstLINK',
    img: require('../imgs/tokens/wstlink.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x911D86C72155c33993d594B0Ec7E6206B4C803da' }],
    protocol: {
      name: 'stake.link',
    },
  },
  {
    symbol: 'USYC',
    img: require('../imgs/tokens/usyc.png') as string,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0x136471a34f6ef19fE571EFFC1CA711fdb8E49f2b' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDz',
    img: require('../imgs/tokens/usdz.png') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0xA469B7Ee9ee773642b3e93E842e5D9b5BaA10067' },
      { chain: base, address: '0x04D5ddf5f3a8939889F11E97f8c4BB48317F1938' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'syrupUSDC',
    img: require('../imgs/tokens/syrupUSDC.svg') as string,
    decimals: 6,
    networks: [
      {
        chain: arbitrum,
        address: '0x41CA7586cC1311807B4605fBB748a3B8862b42b5',
      },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'pmUSD',
    img: require('../imgs/tokens/pmusd.svg') as string,
    decimals: 18,
    networks: [
      {
        chain: mainnet,
        address: '0xc0c17dd08263c16f6b64e772fb9b723bf1344ddf',
      },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USP',
    img: require('../imgs/tokens/usp.svg') as string,
    decimals: 18,
    networks: [
      {
        chain: mainnet,
        address: '0x098697bA3Fee4eA76294C5d6A466a4e3b3E95FE6',
      },
    ],
    protocol: {
      name: 'Piku',
    },
  },
  {
    symbol: 'StockMarketTRBasisTrade',
    img: require('../imgs/tokens/stockMarketTRBasisTrade.svg') as string,
    decimals: 18,
    networks: [
      {
        chain: mainnet,
        address: '0x827Ce7E8e35861D9Ac7fE002755767b695A5594a',
      },
    ],
    protocol: {
      name: 'Piku',
    },
  },
  {
    symbol: 'CarryTradeUSDTRYLeverage',
    img: require('../imgs/tokens/carryTradeUSDTRYLeverage.svg') as string,
    decimals: 18,
    networks: [
      {
        chain: mainnet,
        address: '0x2bf11d2E04Bc40daa95c24B8b90EC4F5c57Dd326',
      },
    ],
    protocol: {
      name: 'Piku',
    },
  },
  {
    symbol: 'aFXArbUSDTRY',
    img: require('../imgs/tokens/aFXArbUSDTRY.svg') as string,
    decimals: 6,
    networks: [
      {
        chain: mainnet,
        address: '0x99351BaEd3d8aB544CCb08aF96A105910fdA71E7',
      },
    ],
    protocol: {
      name: 'Piku',
    },
  },
  {
    symbol: 'wUSDL',
    img: require('../imgs/tokens/wusdl.webp') as string,
    decimals: 6,
    networks: [{ chain: mainnet, address: '0x7751E2F4b8ae93EF6B79d86419d42FE3295A4559' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'sUSDD',
    img: require('../imgs/tokens/susdd.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xC5d6A7B61d18AfA11435a889557b068BB9f29930' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'sUSDC',
    img: require('../imgs/tokens/susdc.svg') as string,
    decimals: 18,
    networks: [{ chain: optimism, address: '0xCF9326e24EBfFBEF22ce1050007A43A3c0B6DB55' }],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'pufETH',
    img: require('../imgs/tokens/pufETH.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xD9A442856C234a39a81a089C06451EBAa4306a72' }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'rswETH',
    img: require('../imgs/tokens/rsweth.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xFAe103DC9cf190eD75350761e95403b7b8aFa6c0' }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'UNI',
    img: require('../imgs/tokens/uni.webp') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984' },
      {
        chain: unichain,
        address: '0x8f187aa05619a017077f5308904739877ce9ea21',
      },
    ],
  },
  {
    symbol: 'FXN',
    img: require('../imgs/tokens/fx.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x365accfca291e7d3914637abf1f7635db165bb09' }],
  },
  {
    symbol: 'AERO',
    img: require('../imgs/tokens/AERO.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0x940181a94A35A4569E4529A3CDfB74e38FD98631' }],
  },
  {
    // Resolv
    symbol: 'RLP',
    img: require('../imgs/tokens/rlp.svg') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x4956b52aE2fF65D74CA2d61207523288e4528f96' }],
  },
  {
    // Resolv
    symbol: 'USR',
    img: require('../imgs/tokens/usr.svg') as string,
    decimals: 18,
    networks: [
      { chain: mainnet, address: '0x66a1E37c9b0eAddca17d3662D6c05F4DECf3e110' },
      { chain: base, address: '0x35E5dB674D8e93a03d814FA0ADa70731efe8a4b9' },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'EIGEN',
    img: require('../imgs/tokens/eigen.png') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0xec53bF9167f50cDEB3Ae105f56099aaaB9061F83' }],
  },
  {
    symbol: 'dCOMP',
    img: require('../imgs/oracles/compound.webp') as string,
    decimals: 18,
    networks: [{ chain: mainnet, address: '0x91d14789071e5E195FFC9F745348736677De3292' }],
    protocol: {
      name: 'API3',
    },
  },
  {
    symbol: 'wsuperOETHb',
    img: require('../imgs/tokens/wsuperOETHb.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0x7FcD174E80f264448ebeE8c88a7C4476AAF58Ea6' }],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'uSOL',
    img: require('../imgs/tokens/usol.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0x9B8Df6E244526ab5F6e6400d331DB28C8fdDdb55' }],
  },
  {
    symbol: 'uSui',
    img: require('../imgs/tokens/usui.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0xb0505e5a99abd03d94a1169e638B78EDfEd26ea4' }],
  },
  {
    symbol: 'MaticX',
    img: require('../imgs/tokens/maticx.png') as string,
    decimals: 18,
    networks: [{ chain: polygon, address: '0xfa68fb4628dff1028cfec22b4162fccd0d45efb6' }],
  },
  // rewards
  {
    symbol: 'WELL',
    img: require('../imgs/tokens/well.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0xA88594D404727625A9437C3f886C7643872296AE' }],
  },
  {
    symbol: 'ION',
    img: require('../imgs/tokens/ionic.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0x3eE5e23eEE121094f1cFc0Ccc79d6C809Ebd22e5' }],
  },
  {
    symbol: 'PYTH',
    img: require('../imgs/oracles/pyth.png') as string,
    decimals: 6,
    networks: [{ chain: base, address: '0x4c5d8A75F3762c1561D96f177694f67378705E98' }],
  },
  {
    symbol: 'ARB',
    img: require('../imgs/tokens/arb.png') as string,
    decimals: 18,
    networks: [
      {
        chain: arbitrum,
        address: '0x912CE59144191C1204E64559FE8253a0e49E6548',
      },
    ],
  },
  // hyperEvm
  {
    symbol: 'USD₮0',
    img: require('../imgs/tokens/usdt0.png') as string,
    decimals: 6,
    networks: [
      {
        chain: hyperEvm,
        address: '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb',
      },
      { chain: monad, address: '0xe7cd86e13AC4309349F30B3435a9d337750fC82D' },
      {
        chain: unichain,
        address: '0x9151434b16b9763660705744891fA906F660EcC5',
      },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USR',
    img: require('../imgs/tokens/usr.png') as string,
    decimals: 18,
    networks: [
      {
        chain: hyperEvm,
        address: '0x0aD339d66BF4AeD5ce31c64Bc37B3244b6394A77',
      },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'WHYPE',
    img: require('../imgs/tokens/whype.png') as string,
    decimals: 18,
    networks: [
      {
        chain: hyperEvm,
        address: '0x5555555555555555555555555555555555555555',
      },
    ],
    peg: TokenPeg.HYPE,
  },
  {
    symbol: 'UETH',
    img: require('../imgs/tokens/ueth.svg') as string,
    decimals: 18,
    networks: [
      {
        chain: hyperEvm,
        address: '0xBe6727B535545C67d5cAa73dEa54865B92CF7907',
      },
    ],
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'UBTC',
    img: require('../imgs/tokens/ubtc.png') as string,
    decimals: 8,
    networks: [
      {
        chain: hyperEvm,
        address: '0x9FDBdA0A5e284c32744D2f17Ee5c74B284993463',
      },
    ],
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'cbDOGE',
    img: require('../imgs/tokens/cbdoge.png') as string,
    decimals: 8,
    networks: [{ chain: base, address: '0xcbD06E5A2B0C65597161de254AA074E489dEb510' }],
  },
  {
    symbol: 'cbLTC',
    img: require('../imgs/tokens/cbltc.png') as string,
    decimals: 8,
    networks: [{ chain: base, address: '0xcb17C9Db87B595717C857a08468793f5bAb6445F' }],
  },
  {
    symbol: 'cbXRP',
    img: require('../imgs/tokens/cbxrp.png') as string,
    decimals: 6,
    networks: [{ chain: base, address: '0xcb585250f852C6c6bf90434AB21A00f02833a4af' }],
    peg: TokenPeg.XRP,
  },
  {
    symbol: 'cbADA',
    img: require('../imgs/tokens/cbada.png') as string,
    decimals: 6,
    networks: [{ chain: base, address: '0xcbADA732173e39521CDBE8bf59a6Dc85A9fc7b8c' }],
  },
  {
    symbol: 'cbZEC',
    img: require('../imgs/tokens/cbzec.png') as string,
    decimals: 8,
    networks: [{ chain: base, address: '0xB2000000000000000000008501b13360000cb2EC' }],
  },
  {
    symbol: 'cbHYPE',
    img: require('../imgs/tokens/cbhype.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0xB200000000000000000000451d033a5000cb479e' }],
  },
  {
    symbol: 'GRO',
    img: require('../imgs/tokens/gro.png') as string,
    decimals: 18,
    networks: [{ chain: base, address: '0x3dCce9e05Fc9c30A6a4E9FC1c0ec1Ff15C16e0b5' }],
  },
  {
    symbol: 'MXNB',
    img: require('../imgs/tokens/mxnb.png') as string,
    decimals: 6,
    networks: [{ chain: base, address: '0xF197FFC28c23E0309B5559e7a166f2c6164C80aA' }],
  },
  {
    symbol: 'wstHYPE',
    img: require('../imgs/tokens/wsthype.png') as string,
    decimals: 18,
    networks: [
      {
        chain: hyperEvm,
        address: '0x94e8396e0869c9f2200760af0621afd240e1cf38',
      },
    ],
  },
  {
    symbol: 'kHYPE',
    img: require('../imgs/tokens/khype.svg') as string,
    decimals: 18,
    networks: [
      {
        chain: hyperEvm,
        address: '0xfd739d4e423301ce9385c1fb8850539d657c296d',
      },
    ],
  },
  {
    symbol: 'hbUSDT',
    img: require('../imgs/tokens/hbusdt.svg') as string,
    decimals: 18,
    networks: [
      {
        chain: hyperEvm,
        address: '0x5e105266db42f78fa814322bce7f388b4c2e61eb',
      },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USH',
    img: require('../imgs/tokens/ush.png') as string,
    decimals: 18,
    networks: [
      {
        chain: hyperEvm,
        address: '0x8ff0dd9f9c40a0d76ef1bcfaf5f98c1610c74bd8',
      },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDHL',
    img: require('../imgs/tokens/usdhl.png') as string,
    decimals: 6,
    networks: [
      {
        chain: hyperEvm,
        address: '0xb50a96253abdf803d85efcdce07ad8becbc52bd5',
      },
    ],
    peg: TokenPeg.USD,
  },
  {
    symbol: 'USDH',
    img: require('../imgs/tokens/usdh.svg') as string,
    decimals: 6,
    networks: [
      {
        chain: hyperEvm,
        address: '0x111111a1a0667d36bD57c0A9f569b98057111111',
      },
    ],
    peg: TokenPeg.USD,
  },
  // End of hyperEvm

  // Monad
  {
    symbol: 'aHYPER',
    img: require('../imgs/tokens/ahyper.svg') as string,
    decimals: 6,
    networks: [
      {
        address: '0x7Cd231120a60F500887444a9bAF5e1BD753A5e59',
        chain: monad,
      },
    ],
    protocol: {
      name: 'Accountable',
    },
  },
  {
    symbol: 'mHYPER',
    img: require('../imgs/tokens/mhyper.svg') as string,
    decimals: 18,
    networks: [
      {
        address: '0xd90F6bFEd23fFDE40106FC4498DD2e9EDB95E4e7',
        chain: monad,
      },
    ],
    protocol: {
      name: 'Midas',
    },
  },
  {
    symbol: 'WMON',
    img: require('../imgs/chains/monad.svg') as string,
    decimals: 18,
    networks: [
      {
        address: '0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A', // not used in "reward" as MORPHO_ARBITRUM just yet
        chain: monad,
      },
    ],
  },
  // Katana
  {
    symbol: 'vbETH',
    img: require('../imgs/tokens/weth.webp') as string,
    decimals: 18,
    networks: [
      {
        address: '0xEE7D8BCFb72bC1880D0Cf19822eB0A2e6577aB62',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Vault Bridge',
    },
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'vbUSDC',
    img: require('../imgs/tokens/usdc.svg') as string,
    decimals: 6,
    networks: [
      {
        address: '0x203A662b0BD271A6ed5a60EdFbd04bFce608FD36',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Vault Bridge',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'vbUSDT',
    img: require('../imgs/tokens/usdt.webp') as string,
    decimals: 6,
    networks: [
      {
        address: '0x2DCa96907fde857dd3D816880A0df407eeB2D2F2',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Vault Bridge',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'vbWBTC',
    img: require('../imgs/tokens/wbtc.png') as string,
    decimals: 8,
    networks: [
      {
        address: '0x0913DA6Da4b42f538B445599b46Bb4622342Cf52',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Vault Bridge',
    },
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'AUSD',
    img: require('../imgs/tokens/aUSD.webp') as string,
    decimals: 6,
    networks: [
      {
        address: '0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Agora',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'LBTC',
    img: require('../imgs/tokens/lbtc.webp') as string,
    decimals: 8,
    networks: [
      {
        address: '0xecAc9C5F704e954931349Da37F60E39f515c11c1',
        chain: katana,
      },
    ],
    peg: TokenPeg.BTC,
  },
  {
    symbol: 'KAT',
    img: require('../imgs/tokens/kat.svg') as string,
    decimals: 18,
    networks: [
      {
        address: '0x7F1f4b4b29f5058fA32CC7a97141b8D7e5ABDC2d',
        chain: katana,
      },
    ],
  },
  {
    symbol: 'avKAT',
    img: require('../imgs/tokens/avkat.png') as string,
    decimals: 18,
    networks: [
      {
        address: '0x7231dbaCdFc968E07656D12389AB20De82FbfCeB',
        chain: katana,
      },
    ],
  },
  {
    symbol: 'dUSD',
    img: require('../imgs/tokens/dusd.png') as string,
    decimals: 18,
    networks: [
      {
        address: '0xcA52d08737E6Af8763a2bF6034B3B03868f24DDA',
        chain: katana,
      },
    ],
    protocol: {
      name: 'dTRINITY',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'yvvbETH',
    img: require('../imgs/tokens/weth.webp') as string,
    decimals: 18,
    networks: [
      {
        address: '0xE007CA01894c863d7898045ed5A3B4Abf0b18f37',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Yearn',
    },
    peg: TokenPeg.ETH,
  },
  {
    symbol: 'yvvbUSDC',
    img: require('../imgs/tokens/usdc.svg') as string,
    decimals: 6,
    networks: [
      {
        address: '0x80c34BD3A3569E126e7055831036aa7b212cB159',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Yearn',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'yvvbUSDT',
    img: require('../imgs/tokens/usdt.webp') as string,
    decimals: 6,
    networks: [
      {
        address: '0x9A6bd7B6Fd5C4F87eb66356441502fc7dCdd185B',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Yearn',
    },
    peg: TokenPeg.USD,
  },
  {
    symbol: 'yvvbWBTC',
    img: require('../imgs/tokens/wbtc.png') as string,
    decimals: 8,
    networks: [
      {
        address: '0xAa0362eCC584B985056E47812931270b99C91f9d',
        chain: katana,
      },
    ],
    protocol: {
      name: 'Yearn',
    },
    peg: TokenPeg.BTC,
  },
  // End of Katana
  {
    symbol: 'AAPLc',
    img: require('../imgs/tokens/aaplc.svg') as string,
    decimals: 8,
    networks: [{ chain: base, address: '0xb200000000000000000000c2e324d24d7eecd1fb' }],
  },
  {
    symbol: 'NVDAc',
    img: require('../imgs/tokens/nvdac.svg') as string,
    decimals: 8,
    networks: [{ chain: base, address: '0xb20000000000000000000078ee7ce2fe4908108c' }],
  },
  {
    symbol: 'METAc',
    img: require('../imgs/tokens/metac.svg') as string,
    decimals: 8,
    networks: [{ chain: base, address: '0xb2000000000000000000008bc8786b856e61707c' }],
  },
  // Keep Base SPCXc and Robinhood SPCX separate: they are distinct products with different decimals.
  {
    symbol: 'SPCXc',
    img: require('../imgs/tokens/spcxc.svg') as string,
    decimals: 8,
    networks: [{ chain: base, address: '0xb2000000000000000000007b9fcbd005511acbd5' }],
  },
  {
    symbol: 'SPCX',
    img: require('../imgs/tokens/spcx.png') as string,
    decimals: 18,
    networks: [{ chain: robinhood, address: '0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea' }],
  },
  {
    symbol: 'MORPHO',
    img: require('../imgs/tokens/morpho.svg') as string,
    decimals: 18,
    networks: [
      {
        address: MORPHO_TOKEN_MAINNET,
        chain: mainnet,
      },
      {
        address: MORPHO_TOKEN_BASE,
        chain: base,
      },
      {
        address: '0x40bd670a58238e6e230c430bbb5ce6ec0d40df48', // not used in "reward" as MORPHO_ARBITRUM just yet
        chain: arbitrum,
      },
      {
        address: '0x1e5eFCA3D0dB2c6d5C67a4491845c43253eB9e4e',
        chain: katana,
      },
    ],
  },
  {
    symbol: 'MORPHO*',
    img: require('../imgs/tokens/morpho.svg') as string,
    decimals: 18,
    networks: [
      {
        address: MORPHO_LEGACY,
        chain: mainnet,
      },
    ],
  },
];

const findToken = (address: string, chainId: number) =>
  supportedTokens.find((token) =>
    token.networks.some((network) => network.address.toLowerCase() === address.toLowerCase() && network.chain.id === chainId),
  );

const infoToKey = toChainAssetKey;

const findTokenWithKey = (key: string) => {
  // key: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48-1|0x833589fcd6edb6e08f4c7c32d4f71b54bda02913-8453'
  const subKeys = key.split('|');
  return supportedTokens.find((token) =>
    token.networks.some((network) => infoToKey(network.address, network.chain.id) === subKeys[0].toLowerCase()),
  );
};

const getUniqueTokens = (tokenList: { address: string; chainId: number }[]) =>
  supportedTokens.filter((token) =>
    tokenList.find((item) =>
      token.networks.find((network) => network.address.toLowerCase() === item.address.toLowerCase() && network.chain.id === item.chainId),
    ),
  );

const isWrappedNativeToken = (address: string, chainId: number) => {
  const wrappedToken = getWrappedNativeToken(chainId);
  if (!wrappedToken) return false;
  return address.toLowerCase() === wrappedToken.toLowerCase();
};

// Scam tokens
const blacklistTokens = [
  '0xda1c2c3c8fad503662e41e324fc644dc2c5e0ccd',
  '0x8413d2a624a9fa8b6d3ec7b22cf7f62e55d6bc83',
  '0x4bcaf180df5b13c0441fe41a66e9638a2a410c6d',
];

export {
  supportedTokens,
  isWrappedNativeToken,
  findTokenWithKey,
  findToken,
  getUniqueTokens,
  infoToKey,
  MORPHO_TOKEN_BASE,
  MORPHO_TOKEN_MAINNET,
  MORPHO_LEGACY,
  blacklistTokens,
};

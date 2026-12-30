export type TrustedVault = {
  address: `0x${string}`;
  chainId: number;
  name: string;
  asset: `0x${string}`;
  metadataImage?: string;
  version: 'v1' | 'v2';
};

export const getVaultKey = (address: string, chainId: number) => `${chainId}:${address.toLowerCase()}`;

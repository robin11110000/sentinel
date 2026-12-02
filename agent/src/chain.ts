import { createPublicClient, http, defineChain, type PublicClient } from 'viem';
import { config } from './config.js';

export const hskMainnet = defineChain({
  id: 177,
  name: 'HSK Chain',
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [config.rpc.mainnet] } },
  blockExplorers: { default: { name: 'Blockscout', url: 'https://hashkey.blockscout.com' } },
});

export const hskTestnet = defineChain({
  id: 133,
  name: 'HSK Chain Testnet',
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [config.rpc.testnet] } },
  blockExplorers: { default: { name: 'Blockscout', url: 'https://testnet-explorer.hsk.xyz' } },
});

// The Anvil fork keeps chain id 177 but is served locally.
export const hskFork = defineChain({ ...hskMainnet, rpcUrls: { default: { http: [config.rpc.fork] } } });

/** Where market data is read from: the live chain (paper/live) or the local fork (demo). */
export function marketClient(): PublicClient {
  const chain = config.mode === 'fork' ? hskFork : hskMainnet;
  return createPublicClient({ chain, transport: http(undefined, { timeout: 15_000, retryCount: 2 }) }) as PublicClient;
}

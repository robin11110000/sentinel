// Verifies DEPLOYER_PRIVATE_KEY without printing it: shows only the address and balances.
import { createPublicClient, http, formatEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { config, required } from '../src/config.js';

let raw = required('DEPLOYER_PRIVATE_KEY');
if (!raw.startsWith('0x')) raw = '0x' + raw;
if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) {
  throw new Error('DEPLOYER_PRIVATE_KEY is not a 64-hex-character key (check for spaces, quotes, or a seed phrase pasted by mistake)');
}
const account = privateKeyToAccount(raw as `0x${string}`);
console.log('Deployer address:', account.address);

for (const [name, url] of [['HSK testnet (133)', config.rpc.testnet], ['HSK mainnet (177)', config.rpc.mainnet]] as const) {
  const c = createPublicClient({ transport: http(url) });
  const bal = await c.getBalance({ address: account.address });
  console.log(`${name} balance: ${formatEther(bal)} HSK`);
}

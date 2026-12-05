// Deploy SentinelLog to HSK Chain mainnet (or testnet) and switch Sentinel over to it.
//
//   npm run deploy:mainnet            dry run: shows deployer, balance, estimated cost. Sends nothing.
//   npm run deploy:mainnet -- --yes   deploys (only if the balance covers the cost + buffer)
//
// On success it writes deployments/hsk-mainnet.json and points agent/src/onchainLog.ts at the new
// contract (address, deploy block, default network). Then: npm run build:api, commit, push.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, formatEther, encodeDeployData, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hskMainnet, hskTestnet } from '../agent/src/chain.js';
import { DEFAULT_POLICY, policyHash } from '../agent/src/policy.js';

const net = process.argv.includes('--testnet') ? 'testnet' : 'mainnet';
const send = process.argv.includes('--yes');
const chain = net === 'mainnet' ? hskMainnet : hskTestnet;
const explorer = net === 'mainnet' ? 'https://hashkey.blockscout.com' : 'https://testnet-explorer.hsk.xyz';

async function main() {
  let pk = (process.env.DEPLOYER_PRIVATE_KEY ?? '').trim();
  if (!pk) throw new Error('DEPLOYER_PRIVATE_KEY is not set in .env');
  if (!pk.startsWith('0x')) pk = '0x' + pk;
  const account = privateKeyToAccount(pk as Hex);

  const art = JSON.parse(readFileSync('contracts/out/SentinelLog.sol/SentinelLog.json', 'utf8'));
  const pHash = policyHash(DEFAULT_POLICY);
  const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode.object, args: [account.address, pHash] });

  const pc = createPublicClient({ chain, transport: http() });
  const [balance, gas, fees] = await Promise.all([
    pc.getBalance({ address: account.address }),
    pc.estimateGas({ account: account.address, data }),
    pc.estimateFeesPerGas(),
  ]);
  const cost = gas * fees.maxFeePerGas; // worst case
  const need = (cost * 15n) / 10n + BigInt(0.2e18); // +50% buffer, +0.2 HSK so the first logs can be written

  console.log(`Network:        ${chain.name} (${chain.id})`);
  console.log(`Deployer/agent: ${account.address}`);
  console.log(`Policy hash:    ${pHash}`);
  console.log(`Balance:        ${formatEther(balance)} HSK`);
  console.log(`Deploy cost:    ~${formatEther(cost)} HSK max (${gas} gas)`);
  console.log(`Recommended:    ${formatEther(need)} HSK (deploy + buffer + first logs)`);

  if (balance < need) {
    console.log(`\nNot enough HSK yet: send at least ${formatEther(need - balance)} HSK to ${account.address} on ${chain.name}. Nothing was sent.`);
    process.exitCode = 1;
    return;
  }
  if (!send) {
    console.log('\nDry run OK. Re-run with --yes to deploy.');
    return;
  }

  const wc = createWalletClient({ chain, account, transport: http() });
  const hash = await wc.sendTransaction({ data });
  console.log(`\nDeploy tx: ${explorer}/tx/${hash}`);
  const rc = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== 'success' || !rc.contractAddress) throw new Error(`Deploy failed (status ${rc.status})`);
  const address = rc.contractAddress;
  console.log(`SentinelLog:  ${explorer}/address/${address}  (block ${rc.blockNumber})`);

  writeFileSync(`deployments/hsk-${net}.json`, JSON.stringify({
    network: chain.name, chainId: chain.id,
    SentinelLog: { address, deployTx: hash, deployBlock: String(rc.blockNumber), deployer: account.address, agent: account.address, policyHash: pHash, explorer: `${explorer}/address/${address}` },
  }, null, 2) + '\n');

  if (net === 'mainnet') {
    const f = 'agent/src/onchainLog.ts';
    const src = readFileSync(f, 'utf8')
      .replace(/address: '[^']*', \/\/ MAINNET_LOG_ADDRESS/, `address: '${address}', // MAINNET_LOG_ADDRESS`)
      .replace(/deployBlock: \d+n, \/\/ MAINNET_LOG_BLOCK/, `deployBlock: ${rc.blockNumber}n, // MAINNET_LOG_BLOCK`)
      .replace(/DEFAULT_LOG_NETWORK: LogNetwork = '\w+';/, `DEFAULT_LOG_NETWORK: LogNetwork = 'mainnet';`);
    writeFileSync(f, src);
    console.log(`\nSentinel now logs to mainnet by default (agent/src/onchainLog.ts updated).`);
    console.log('Next: restart the agent, npm run build:api, commit, push.');
  }
}

main().catch((e) => { console.error((e as Error).message); process.exitCode = 1; });

// Sentinel agent loop: one decision cycle per market every INTERVAL seconds.
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { marketClient, hskFork } from './src/chain.js';
import { config } from './src/config.js';
import { Sentinel } from './src/agent.js';
import { policyHash } from './src/policy.js';
import { setOnchainPolicy } from './src/onchainLog.js';

const INTERVAL = Number(process.env.INTERVAL_SEC ?? 60);
const ONCE = process.argv.includes('--once');

// Fork mode trades with Anvil's well-known dev account #0 (fake funds on a local fork only).
const ANVIL_DEV_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const wc = config.mode === 'fork' ? createWalletClient({ chain: hskFork, account: privateKeyToAccount(ANVIL_DEV_KEY), transport: http() }) : undefined;

const agent = new Sentinel(marketClient(), wc);
await agent.init();

const h = policyHash(agent.effective);
try {
  const tx = await setOnchainPolicy(h);
  console.log(tx ? `Policy ${h.slice(0, 10)}… committed on-chain: ${tx}` : `Policy ${h.slice(0, 10)}… already on-chain`);
} catch (e) {
  console.log(`(policy not committed on-chain: ${(e as Error).message.slice(0, 80)})`);
}

const icon = { BUY: '🟢', SELL: '🔵', REFUSE: '🛑', HOLD: '⚪', STOP: '🟥' } as const;
async function tick() {
  const t = Date.now();
  try {
    const recs = await agent.cycle();
    console.log(`\n[${new Date().toISOString()}] cycle (${config.mode}) ${Date.now() - t}ms`);
    for (const r of recs) {
      console.log(` ${icon[r.action]} ${r.headline}`);
      if (r.ai) console.log(`      AI (${r.ai.model}): ${r.ai.decision} — ${r.ai.reason}`);
      if (r.onchainTx) console.log(`      logged on-chain: https://testnet-explorer.hsk.xyz/tx/${r.onchainTx}`);
      if (r.onchainError) console.log(`      on-chain log failed: ${r.onchainError}`);
    }
  } catch (e) {
    console.error('cycle error:', (e as Error).message);
  }
}

await tick();
if (!ONCE) setInterval(tick, INTERVAL * 1000);

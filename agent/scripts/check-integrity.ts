// Runs the integrity engine once against live HSK mainnet data and prints each verdict.
import { marketClient } from '../src/chain.js';
import { MARKETS, readPool, referencePrice, readOracles } from '../src/market.js';
import { evaluate } from '../src/integrity.js';
import { DEFAULT_POLICY } from '../src/policy.js';

const c = marketClient();
const pools = await Promise.all(MARKETS.map((m) => readPool(c, m.name, m.base, { swapLookbackBlocks: 150n })));
const refs = await Promise.all(MARKETS.map((m) => referencePrice(m.asset)));
const oracles = await readOracles(c, pools[0].timestamp);

for (let i = 0; i < MARKETS.length; i++) {
  const v = evaluate(pools[i], refs[i], oracles, DEFAULT_POLICY);
  console.log(`\n${v.summary}`);
  for (const ch of v.checks) console.log(`  ${ch.passed ? '✓' : ch.blocking ? '✗' : '!'} ${ch.name.padEnd(15)} ${ch.reason}`);
}

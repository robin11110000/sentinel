// Prints one full market snapshot: pools, TWAPs, depth, recent swaps, reference prices, oracle freshness.
import { marketClient } from '../src/chain.js';
import { MARKETS, readPool, referencePrice, readOracles } from '../src/market.js';

const c = marketClient();
const t0 = Date.now();
const [pools, refs] = await Promise.all([
  Promise.all(MARKETS.map((m) => readPool(c, m.name, m.base))),
  Promise.all(MARKETS.map((m) => referencePrice(m.asset))),
]);
const oracles = await readOracles(c, pools[0].timestamp);

for (let i = 0; i < MARKETS.length; i++) {
  const p = pools[i];
  const r = refs[i];
  const gap = r.price ? ((p.spot - r.price) / r.price) * 100 : null;
  console.log(`\n=== ${p.market} (block ${p.block}) ===`);
  console.log(`spot ${p.spot.toPrecision(6)} | TWAP 1m ${p.twap[60]?.toPrecision(6)} 5m ${p.twap[300]?.toPrecision(6)} 15m ${p.twap[900]?.toPrecision(6) ?? 'n/a'}`);
  console.log(`reserves ${p.reserves.base.toFixed(4)} base / ${p.reserves.quote.toFixed(0)} USDT | ~1% depth ≈ $${p.depth1pctUsd.toFixed(0)}`);
  console.log(`swaps in lookback: ${p.recentSwaps.length}${p.recentSwaps.length ? `, largest $${Math.max(...p.recentSwaps.map((s) => s.usdSize)).toFixed(0)}` : ''}`);
  console.log(`reference ${r.price?.toPrecision(6) ?? 'UNRELIABLE'} from ${r.usableCount} sources (dispersion ${r.dispersionPct?.toFixed(2) ?? '-'}%) | pool vs ref ${gap?.toFixed(2) ?? '-'}%`);
  for (const s of r.sources) console.log(`   ${s.usable ? '✓' : '✗'} ${s.source.padEnd(15)} ${Number.isFinite(s.price) ? s.price.toPrecision(6) : '-'} ${s.note ?? ''}`);
}
console.log('\n=== On-chain oracles ===');
for (const o of oracles)
  console.log(`${o.fresh ? '✓ fresh' : '✗ STALE'} ${o.name.padEnd(14)} ${o.price ?? '-'}  age ${o.ageSec !== null ? (o.ageSec / 3600).toFixed(1) + 'h' : '-'} (heartbeat ${o.heartbeatSec / 3600}h) ${o.note ?? ''}`);
console.log(`\nSnapshot took ${Date.now() - t0}ms`);

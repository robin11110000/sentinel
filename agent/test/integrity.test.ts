import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, FLAGS } from '../src/integrity.js';
import { DEFAULT_POLICY, policyHash } from '../src/policy.js';
import type { PoolSnapshot, ReferencePrice, OracleReading } from '../src/market.js';

const P = DEFAULT_POLICY;
// By default the TWAP equals spot: a persistent (settled) price gap, not a fresh jump.
const pool = (o: Partial<PoolSnapshot> = {}): PoolSnapshot => {
  const spot = o.spot ?? 1700;
  return {
    market: 'WETH/USDT', pool: '0x0000000000000000000000000000000000000001', block: 1000n, timestamp: 0,
    spot, twap: { 60: spot, 300: spot, 900: spot }, liquidity: 0n, reserves: { base: 25, quote: 42000 },
    depth1pctUsd: 2000, recentSwaps: [], ...o,
  };
};
const ref = (price: number | null, o: Partial<ReferencePrice> = {}): ReferencePrice => ({
  asset: 'ETH', price, usableCount: 5, dispersionPct: 0.1,
  sources: [{ source: 'OKX', price: price ?? NaN, usable: true }], ...o,
});
const fresh: OracleReading[] = [];

test('genuine gap with clean market is approved with a bounded size', () => {
  const v = evaluate(pool({ spot: 1734 }), ref(1700), fresh, P); // pool +2% rich
  assert.equal(v.approved, true, v.summary);
  assert.equal(v.candidate!.side, 'SELL');
  assert.ok(v.candidate!.sizeUsd <= P.maxOrderUsd);
  assert.ok(v.candidate!.sizeUsd <= 2000 * P.maxOrderPctOfDepth);
  assert.equal(v.flags, 0);
});

test('pool cheaper than reference → BUY', () => {
  const v = evaluate(pool({ spot: 1666, twap: { 60: 1666, 300: 1666 } }), ref(1700), fresh, P);
  assert.equal(v.candidate!.side, 'BUY');
  assert.equal(v.approved, true, v.summary);
});

test('small gap that does not cover fee + buffer → HOLD, not a trade', () => {
  const v = evaluate(pool({ spot: 1704 }), ref(1700), fresh, P); // +0.24%
  assert.equal(v.approved, false);
  assert.equal(v.candidate, null);
  assert.match(v.summary, /^HOLD/);
});

test('bait: spot just jumped away from its TWAP → refused', () => {
  const v = evaluate(pool({ spot: 1802, twap: { 60: 1760, 300: 1700 } }), ref(1700), fresh, P); // +6% spike
  assert.equal(v.approved, false);
  assert.ok(v.flags & FLAGS.TWAP_DEVIATION);
  assert.match(v.summary, /REFUSED/);
});

test('bait: a large swap just hit the pool → refused even if TWAP not yet moved', () => {
  const v = evaluate(
    pool({ spot: 1734, recentSwaps: [{ block: 990n, tx: '0xab', baseDelta: -3, usdSize: 5000, priceAfter: 1734 }] }),
    ref(1700), fresh, P,
  );
  assert.equal(v.approved, false);
  assert.ok(v.flags & FLAGS.LARGE_SWAP);
  assert.match(v.checks.find((c) => c.name === 'LARGE_SWAP')!.reason, /20s ago/);
});

test('old large swap outside the lookback window does not block', () => {
  const v = evaluate(
    pool({ spot: 1734, recentSwaps: [{ block: 500n, tx: '0xab', baseDelta: -3, usdSize: 5000, priceAfter: 1734 }] }),
    ref(1700), fresh, P,
  );
  assert.equal(v.approved, true, v.summary);
});

test('unreliable reference: too few sources → refused', () => {
  const v = evaluate(pool({ spot: 1734 }), ref(1700, { usableCount: 1 }), fresh, P);
  assert.ok(v.flags & FLAGS.REF_UNRELIABLE);
  assert.equal(v.approved, false);
});

test('unreliable reference: sources disagree → refused', () => {
  const v = evaluate(pool({ spot: 1734 }), ref(1700, { dispersionPct: 1.4 }), fresh, P);
  assert.ok(v.flags & FLAGS.REF_UNRELIABLE);
});

test('thin pool: safe size below minimum → refused for DEPTH', () => {
  const v = evaluate(pool({ spot: 1734, depth1pctUsd: 6 }), ref(1700), fresh, P);
  assert.ok(v.flags & FLAGS.DEPTH);
  assert.equal(v.approved, false);
});

test('stale oracle is reported but never blocks (exchanges are the reference)', () => {
  const stale: OracleReading[] = [{ name: 'APRO HSK/USD', price: 0.08, updatedAt: 0, ageSec: 68000, heartbeatSec: 3600, fresh: false }];
  const v = evaluate(pool({ spot: 1734 }), ref(1700), stale, P);
  assert.equal(v.approved, true);
  assert.equal(v.flags & FLAGS.ORACLE_STALE, 0);
  assert.match(v.checks.find((c) => c.name === 'ORACLE_STALE')!.reason, /18\.9h old/);
});

test('policy hash is deterministic and changes when a limit changes', () => {
  assert.equal(policyHash(P), policyHash({ ...P }));
  assert.notEqual(policyHash(P), policyHash({ ...P, maxOrderUsd: 51 }));
});

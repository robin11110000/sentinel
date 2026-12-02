import type { PoolSnapshot, ReferencePrice, OracleReading } from './market.js';
import type { Policy } from './policy.js';

/** Must match the FLAG_* constants in contracts/src/SentinelLog.sol */
export const FLAGS = {
  TWAP_DEVIATION: 1 << 0,
  LARGE_SWAP: 1 << 1,
  DEPTH: 1 << 2,
  NO_EDGE: 1 << 3,
  REF_UNRELIABLE: 1 << 4,
  ORACLE_STALE: 1 << 5,
  RISK_LIMIT: 1 << 6,
  AI_SKIP: 1 << 7,
} as const;
export type FlagName = keyof typeof FLAGS;

export interface Check {
  name: FlagName;
  passed: boolean;
  blocking: boolean;
  reason: string; // plain English, with the numbers
}

export interface Candidate {
  market: string;
  side: 'BUY' | 'SELL'; // BUY = buy base from pool (pool cheap); SELL = sell base into pool (pool rich)
  gapPct: number; // (pool − ref) / ref
  sizeUsd: number; // proposed notional after the depth cap
  expectedImpactPct: number;
  expectedNetEdgePct: number;
  expectedProfitUsd: number;
}

export interface Verdict {
  market: string;
  spot: number;
  twap5m: number | null;
  ref: number | null;
  candidate: Candidate | null; // null = no opportunity worth considering
  checks: Check[];
  flags: number; // bitmask of blocking checks that failed
  approved: boolean; // all blocking checks passed and there is a candidate
  summary: string;
}

const pct = (x: number, d = 2) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}%`;
const usd = (x: number) => `$${x.toLocaleString('en-US', { maximumFractionDigits: x < 100 ? 2 : 0 })}`;

/**
 * The integrity engine. Pure function: same inputs → same verdict.
 * The AI never sees a candidate unless this returns approved = true, and cannot change size or side.
 */
export function evaluate(
  pool: PoolSnapshot,
  ref: ReferencePrice,
  oracles: OracleReading[],
  policy: Policy,
): Verdict {
  const checks: Check[] = [];
  const twap5m = pool.twap[300] ?? pool.twap[60] ?? null;

  // 1. Reference reliability — is the "true price" itself trustworthy?
  const refOk = ref.price !== null && ref.usableCount >= policy.minRefSources && (ref.dispersionPct ?? 0) <= policy.maxRefDispersionPct;
  checks.push({
    name: 'REF_UNRELIABLE',
    passed: refOk,
    blocking: true,
    reason: refOk
      ? `Reference ${ref.price!.toPrecision(6)} agreed by ${ref.usableCount} sources (spread ${ref.dispersionPct?.toFixed(2) ?? '0'}%)`
      : ref.usableCount < policy.minRefSources
        ? `Only ${ref.usableCount} trustworthy price source(s) (need ${policy.minRefSources}): ${ref.sources.filter((s) => !s.usable).map((s) => `${s.source} ${s.note}`).join('; ')}`
        : `Price sources disagree by ${ref.dispersionPct?.toFixed(2)}% (max ${policy.maxRefDispersionPct}%)`,
  });

  // 2. Spot vs TWAP — did the price just jump?
  const twapDev = twap5m ? ((pool.spot - twap5m) / twap5m) * 100 : 0;
  const twapOk = twap5m !== null && Math.abs(twapDev) <= policy.maxTwapDeviationPct;
  checks.push({
    name: 'TWAP_DEVIATION',
    passed: twapOk,
    blocking: true,
    reason: twap5m === null
      ? 'No TWAP available for this pool'
      : twapOk
        ? `Spot is ${pct(twapDev)} vs its 5-minute average — price is stable`
        : `Spot is ${pct(twapDev)} vs its 5-minute average — the price just jumped; a real opportunity will still be there after it settles`,
  });

  // 3. Large recent swap — did someone just move this pool?
  const recent = pool.recentSwaps.filter((s) => s.block >= pool.block - BigInt(policy.largeSwapLookbackBlocks));
  const threshold = pool.depth1pctUsd * policy.largeSwapDepthMultiple;
  const big = recent.filter((s) => s.usdSize >= threshold).sort((a, b) => b.usdSize - a.usdSize)[0];
  checks.push({
    name: 'LARGE_SWAP',
    passed: !big,
    blocking: true,
    reason: big
      ? `A ${usd(big.usdSize)} swap hit this pool ${Number(pool.block - big.block) * 2}s ago (${(big.usdSize / pool.depth1pctUsd).toFixed(1)}× the size that moves it 1%) — possible bait`
      : `No price-moving swaps in the last ${policy.largeSwapLookbackBlocks * 2}s (${recent.length} small)`,
  });

  // Oracle freshness — informational (HSK oracles were observed many hours stale)
  const stale = oracles.filter((o) => !o.fresh);
  checks.push({
    name: 'ORACLE_STALE',
    passed: stale.length === 0,
    blocking: false,
    reason: stale.length
      ? `Ignoring stale on-chain oracles: ${stale.map((o) => `${o.name} ${o.ageSec !== null ? (o.ageSec / 3600).toFixed(1) + 'h old' : 'unreadable'}`).join(', ')}`
      : 'On-chain oracles fresh',
  });

  // 4/5. Opportunity economics: size from depth, then edge after fee + impact + buffer
  let candidate: Candidate | null = null;
  if (ref.price) {
    const gapPct = ((pool.spot - ref.price) / ref.price) * 100;
    const side: Candidate['side'] = gapPct < 0 ? 'BUY' : 'SELL';
    const grossEdge = Math.abs(gapPct) - policy.poolFeePct - policy.safetyBufferPct;
    if (grossEdge > 0) {
      // Move the pool at most half-way to the reference; cap by depth and by max order.
      const depthCap = pool.depth1pctUsd * policy.maxOrderPctOfDepth;
      const halfwaySize = pool.depth1pctUsd * (grossEdge / 2);
      const sizeUsd = Math.min(depthCap, halfwaySize, policy.maxOrderUsd);
      const impact = sizeUsd / pool.depth1pctUsd; // % price move caused by our own order
      const netEdge = Math.abs(gapPct) - policy.poolFeePct - impact / 2 - policy.safetyBufferPct;
      candidate = {
        market: pool.market,
        side,
        gapPct,
        sizeUsd,
        expectedImpactPct: impact,
        expectedNetEdgePct: netEdge,
        expectedProfitUsd: (sizeUsd * netEdge) / 100,
      };
    }
    const edgeOk = !!candidate && candidate.expectedNetEdgePct >= policy.minNetEdgePct;
    checks.push({
      name: 'NO_EDGE',
      passed: edgeOk,
      blocking: true,
      reason: candidate
        ? `Pool is ${pct(gapPct)} vs reference → ${candidate.side} ${usd(candidate.sizeUsd)}: net edge ${pct(candidate.expectedNetEdgePct)} after ${policy.poolFeePct}% fee, ${candidate.expectedImpactPct.toFixed(2)}% own impact and ${policy.safetyBufferPct}% buffer (≈ ${usd(candidate.expectedProfitUsd)})${edgeOk ? '' : ` — below the ${policy.minNetEdgePct}% minimum`}`
        : `Pool is ${pct(gapPct)} vs reference — doesn't cover the ${policy.poolFeePct}% fee + ${policy.safetyBufferPct}% buffer`,
    });
    const depthOk = !!candidate && candidate.sizeUsd >= policy.minOrderUsd;
    if (candidate)
      checks.push({
        name: 'DEPTH',
        passed: depthOk,
        blocking: true,
        reason: depthOk
          ? `Order ${usd(candidate.sizeUsd)} is within the pool's depth (1% move ≈ ${usd(pool.depth1pctUsd)})`
          : `Pool too thin: safe order size ${usd(candidate.sizeUsd)} is below the ${usd(policy.minOrderUsd)} minimum`,
      });
  }

  const failed = checks.filter((c) => c.blocking && !c.passed);
  const flags = failed.reduce((f, c) => f | FLAGS[c.name], 0);
  const approved = !!candidate && failed.length === 0;
  const summary = approved
    ? `APPROVED: ${candidate!.side} ${usd(candidate!.sizeUsd)} of ${pool.market} (net edge ${pct(candidate!.expectedNetEdgePct)})`
    : !candidate && failed.every((c) => c.name === 'NO_EDGE')
      ? `HOLD: no opportunity worth taking on ${pool.market}`
      : `REFUSED ${pool.market}: ${failed.map((c) => c.name).join(', ')}`;

  return { market: pool.market, spot: pool.spot, twap5m, ref: ref.price, candidate, checks, flags, approved, summary };
}

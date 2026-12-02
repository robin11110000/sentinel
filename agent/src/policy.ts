import { keccak256, toHex } from 'viem';

/** Every threshold Sentinel uses. Its hash is committed on-chain, so the rules can't change silently. */
export interface Policy {
  version: string;
  // --- integrity: market ---
  maxTwapDeviationPct: number; // spot vs 5-min TWAP — a real opportunity survives a 5-minute wait
  largeSwapLookbackBlocks: number; // HSK: 2s blocks → 150 = 5 min
  largeSwapDepthMultiple: number; // a swap ≥ this × the pool's 1% depth counts as price-moving
  // --- integrity: reference ---
  minRefSources: number;
  maxRefDispersionPct: number;
  // --- economics ---
  poolFeePct: number;
  safetyBufferPct: number;
  minNetEdgePct: number;
  maxOrderPctOfDepth: number; // order size cap as a multiple of the 1%-depth (bounds own price impact)
  maxSlippagePct: number; // min-out tolerance vs on-chain quote (anti-sandwich)
  // --- risk ---
  minOrderUsd: number;
  maxOrderUsd: number;
  maxPositionUsd: Record<string, number>;
  dailyLossLimitUsd: number;
  cooldownSec: number;
  stopLossPct: number;
  allowedMarkets: string[];
}

export const DEFAULT_POLICY: Policy = {
  version: 'sentinel-policy-v1',
  maxTwapDeviationPct: 1.0,
  largeSwapLookbackBlocks: 150,
  largeSwapDepthMultiple: 1.0,
  minRefSources: 2,
  maxRefDispersionPct: 0.5,
  poolFeePct: 0.3,
  safetyBufferPct: 0.2,
  minNetEdgePct: 0.15,
  maxOrderPctOfDepth: 0.5,
  maxSlippagePct: 0.5,
  minOrderUsd: 5,
  maxOrderUsd: 50,
  maxPositionUsd: { 'WHSK/USDT': 100, 'WETH/USDT': 100, 'WBTC/USDT': 100 },
  dailyLossLimitUsd: 10,
  cooldownSec: 300,
  stopLossPct: 3,
  allowedMarkets: ['WHSK/USDT', 'WETH/USDT', 'WBTC/USDT'],
};

/** Deterministic hash of a policy (sorted keys) — matches what is committed on-chain. */
export function policyHash(p: Policy): `0x${string}` {
  const canon = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as any)[k])]))
      : Array.isArray(v) ? v.map(canon) : v;
  return keccak256(toHex(JSON.stringify(canon(p))));
}

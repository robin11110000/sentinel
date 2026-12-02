import { generate, lastModelUsed } from './llm.js';
import type { Verdict } from './integrity.js';

export interface AiReview {
  decision: 'CONFIRM' | 'SKIP';
  reason: string;
  model: string;
}

const SYSTEM = `You are the final review step of Sentinel, a cautious spread-trading agent on HSKSwap (a Uniswap-V3 DEX on HSK Chain).

Context you must use:
- Sentinel's strategy IS the price gap: it trades when the HSKSwap pool price differs from the median of several major exchanges.
- HSKSwap pools are small and thinly traded (often hours between trades), so gaps of 0.5–3% versus exchanges are normal and persistent — they are the opportunity, not a red flag by themselves.
- Sentinel's reference price comes from centralized exchanges. On-chain oracles are deliberately NOT used (they were found stale), so their staleness is irrelevant to this decision.
- A deterministic integrity engine has ALREADY verified: several exchanges agree on the reference, the pool price is stable vs its own 5-minute TWAP (no sudden jump), no large swap hit the pool recently, and the edge covers the 0.3% fee, the order's own price impact and a safety buffer. Hard risk limits already capped the size.

Your job: a sanity check. You may only CONFIRM or SKIP — you cannot change size, side or market.
SKIP only for a concrete inconsistency, e.g.: the side does not match the gap direction (pool above reference must be SELL, below must be BUY); the numbers do not add up; the gap is implausibly large for the asset (e.g. >10% on ETH/BTC); or the expected profit is negative.
Otherwise CONFIRM.
Reply as JSON: {"decision":"CONFIRM"|"SKIP","reason":"<one or two plain-English sentences citing the numbers>"}`;

export async function review(v: Verdict, sizeUsd: number): Promise<AiReview> {
  const evidence = {
    market: v.market,
    proposed: { side: v.candidate!.side, sizeUsd: +sizeUsd.toFixed(2) },
    poolSpot: v.spot,
    pool5mTwap: v.twap5m,
    referencePrice: v.ref,
    gapPct: +v.candidate!.gapPct.toFixed(3),
    expectedNetEdgePct: +v.candidate!.expectedNetEdgePct.toFixed(3),
    expectedProfitUsd: +v.candidate!.expectedProfitUsd.toFixed(3),
    checks: v.checks.filter((c) => c.blocking).map((c) => ({ check: c.name, passed: c.passed, detail: c.reason })),
  };
  try {
    const text = await generate(JSON.stringify(evidence, null, 1), { system: SYSTEM, json: true, timeoutMs: 15000 });
    const j = JSON.parse(text);
    const decision = j.decision === 'CONFIRM' ? 'CONFIRM' : 'SKIP';
    return { decision, reason: String(j.reason ?? '').slice(0, 400), model: lastModelUsed };
  } catch (e) {
    // Fail safe: if the AI is unavailable or replies badly, Sentinel does not trade.
    return { decision: 'SKIP', reason: `AI review unavailable (${(e as Error).message.slice(0, 80)}) — skipping to stay safe`, model: 'none' };
  }
}

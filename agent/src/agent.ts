import type { PublicClient, WalletClient, Address } from 'viem';
import { MARKETS, readPool, referencePrice, readOracles } from './market.js';
import { evaluate, FLAGS, type Verdict } from './integrity.js';
import { DEFAULT_POLICY, policyHash, type Policy } from './policy.js';
import { checkRisk, stopLossCheck, effectivePolicy } from './risk.js';
import { review, type AiReview } from './ai.js';
import { quote, swap, type Quote } from './executor.js';
import { logDecision, evidenceHash, ACTIONS, ACTION_NAMES } from './onchainLog.js';
import { loadState, saveState, appendDecision, rollDay, archiveRun, type AgentState } from './state.js';
import { config } from './config.js';

export interface DecisionRecord {
  ts: number;
  mode: string;
  market: string;
  action: (typeof ACTION_NAMES)[number];
  flags: number;
  headline: string; // one line a human can read
  verdict: Pick<Verdict, 'spot' | 'twap5m' | 'ref' | 'candidate' | 'checks' | 'summary'>;
  risk?: { ok: boolean; reasons: string[]; sizeUsd: number };
  ai?: AiReview;
  fill?: { side: string; baseUnits: number; usdtAmount: number; execPrice: number; edgeUsd: number; tx?: string };
  evidenceHash: `0x${string}`;
  policyHash: `0x${string}`;
  onchainTx?: string | null;
  onchainError?: string;
}

export function initialState(refs: Record<string, number>): AgentState {
  const base: Record<string, number> = {};
  const holdings: AgentState['holdings'] = {};
  for (const m of MARKETS) {
    base[m.name] = 100 / refs[m.name];
    holdings[m.name] = { base: base[m.name], costBasisUsd: 0, acquired: 0 };
  }
  return {
    startedAt: Date.now(),
    usdt: 300,
    holdings,
    initial: { usdt: 300, base, refPrice: refs },
    edgeCapturedUsd: 0,
    realizedLossToday: 0,
    day: new Date().toISOString().slice(0, 10),
    lastTradeAt: {},
    paused: false,
    overrides: {},
  };
}

// Throttle on-chain writes: log a refusal again only if its reason changed or 30 min passed.
const lastOnchain = new Map<string, { key: string; at: number }>();
function shouldLogOnchain(market: string, action: number, flags: number) {
  if (action === ACTIONS.BUY || action === ACTIONS.SELL || action === ACTIONS.STOP) return true;
  if (action === ACTIONS.HOLD) return false;
  const key = `${action}:${flags}`;
  const prev = lastOnchain.get(market);
  return !prev || prev.key !== key || Date.now() - prev.at > 30 * 60_000;
}

export class Sentinel {
  state!: AgentState;
  policy: Policy = DEFAULT_POLICY;
  latest = new Map<string, DecisionRecord>();

  constructor(private pc: PublicClient, private wc?: WalletClient) {}

  private async startPrices() {
    const refs: Record<string, number> = {};
    for (const m of MARKETS) {
      const r = await referencePrice(m.asset);
      const p = await readPool(this.pc, m.name, m.base, { swapLookbackBlocks: 1n });
      refs[m.name] = r.price ?? p.spot;
    }
    return refs;
  }

  async init() {
    const refs = await this.startPrices();
    this.state = loadState(() => initialState(refs));
  }

  /** Paper mode only: start a fresh paper portfolio at today's prices. Owner settings are kept;
   *  the previous state and decision log are archived, not deleted. */
  async resetPaper() {
    if (config.mode !== 'paper') throw new Error('reset is only available in paper mode');
    const refs = await this.startPrices();
    const { overrides, paused } = this.state;
    const archived = archiveRun();
    this.state = { ...initialState(refs), overrides, paused };
    saveState(this.state);
    this.latest.clear();
    return { archived };
  }

  get effective() {
    return effectivePolicy(this.policy, this.state);
  }

  async cycle(): Promise<DecisionRecord[]> {
    rollDay(this.state);
    const pol = this.effective;
    const pHash = policyHash(pol);
    const [pools, refs] = await Promise.all([
      Promise.all(MARKETS.map((m) => readPool(this.pc, m.name, m.base, { swapLookbackBlocks: BigInt(pol.largeSwapLookbackBlocks) }))),
      Promise.all(MARKETS.map((m) => referencePrice(m.asset))),
    ]);
    const oracles = await readOracles(this.pc, pools[0].timestamp);
    const out: DecisionRecord[] = [];

    for (let i = 0; i < MARKETS.length; i++) {
      const m = MARKETS[i];
      const pool = pools[i];
      const ref = refs[i];
      const v = evaluate(pool, ref, oracles, pol);
      const rec: Omit<DecisionRecord, 'evidenceHash'> & { evidenceHash?: `0x${string}` } = {
        ts: Date.now(),
        mode: config.mode,
        market: m.name,
        action: 'HOLD',
        flags: v.flags,
        headline: v.summary,
        verdict: { spot: v.spot, twap5m: v.twap5m, ref: v.ref, candidate: v.candidate, checks: v.checks, summary: v.summary },
        policyHash: pHash,
      };

      let q: Quote | null = null;
      // 0. Stop-loss runs first and never waits for the AI.
      const sl = ref.price ? stopLossCheck(m.name, this.state, pol, ref.price) : { trigger: false, units: 0, reason: '' };
      if (sl.trigger && ref.price) {
        q = await quote(this.pc, m.base as Address, 'SELL', sl.units * ref.price, ref.price, pol.maxSlippagePct);
        await this.fill(rec, q, 'SELL', ref.price, true);
        rec.action = 'STOP';
        rec.flags |= FLAGS.RISK_LIMIT;
        rec.headline = `STOP ${m.name}: ${sl.reason}`;
      } else if (!v.candidate) {
        rec.action = v.flags ? 'REFUSE' : 'HOLD';
      } else if (!v.approved) {
        rec.action = 'REFUSE';
      } else {
        // 1. Hard risk rules
        const risk = checkRisk(v.candidate, this.state, pol, ref.price!);
        rec.risk = risk;
        if (!risk.ok) {
          rec.action = 'REFUSE';
          rec.flags |= FLAGS.RISK_LIMIT;
          rec.headline = `REFUSED ${m.name}: ${risk.reasons[0]}`;
        } else {
          // 2. AI review — can only confirm or skip
          const ai = await review(v, risk.sizeUsd);
          rec.ai = ai;
          if (ai.decision !== 'CONFIRM') {
            rec.action = 'REFUSE';
            rec.flags |= FLAGS.AI_SKIP;
            rec.headline = `SKIPPED ${m.name} by AI: ${ai.reason}`;
          } else {
            // 3. Real on-chain quote, strict min-out, then execute
            q = await quote(this.pc, m.base as Address, v.candidate.side, risk.sizeUsd, ref.price!, pol.maxSlippagePct);
            const ok = await this.fill(rec, q, v.candidate.side, ref.price!, false);
            if (ok) {
              rec.action = v.candidate.side;
              rec.headline = `${v.candidate.side} ${q.baseUnits.toPrecision(4)} ${m.name.split('/')[0]} for ${q.usdtAmount.toFixed(2)} USDT @ ${q.execPrice.toPrecision(6)} (fair ${ref.price!.toPrecision(6)}, edge $${rec.fill!.edgeUsd.toFixed(3)})`;
            } else {
              rec.action = 'REFUSE';
              rec.flags |= FLAGS.DEPTH;
            }
          }
        }
      }

      const evidence = { ...rec, evidenceHash: undefined, onchainTx: undefined };
      rec.evidenceHash = evidenceHash(evidence);
      const action = ACTIONS[rec.action];
      if (shouldLogOnchain(m.name, action, rec.flags)) {
        try {
          rec.onchainTx = await logDecision({
            market: m.name,
            action,
            flags: rec.flags,
            baseDeltaUnits: rec.fill ? (rec.fill.side === 'BUY' ? rec.fill.baseUnits : -rec.fill.baseUnits) : 0,
            refPrice: ref.price,
            poolPrice: rec.fill?.execPrice ?? pool.spot,
            evidenceHash: rec.evidenceHash,
          });
          lastOnchain.set(m.name, { key: `${action}:${rec.flags}`, at: Date.now() });
        } catch (e) {
          rec.onchainError = (e as Error).message.slice(0, 160);
        }
      }
      const done = rec as DecisionRecord;
      appendDecision(done);
      this.latest.set(m.name, done);
      out.push(done);
    }
    saveState(this.state);
    return out;
  }

  /** Paper: fill at the real on-chain quote. Fork/live: send the swap with min-out protection. */
  private async fill(rec: any, q: Quote, side: 'BUY' | 'SELL', fair: number, isStop: boolean): Promise<boolean> {
    let tx: string | undefined;
    let baseUnits = q.baseUnits;
    let usdtAmount = q.usdtAmount;
    if (config.mode !== 'paper') {
      if (!this.wc) throw new Error('wallet required outside paper mode');
      try {
        const r = await swap(this.pc, this.wc, q);
        tx = r.hash;
        if (side === 'BUY') baseUnits = Number(r.amountOut) / Number(q.amountOut) * q.baseUnits;
        else usdtAmount = Number(r.amountOut) / Number(q.amountOut) * q.usdtAmount;
      } catch (e) {
        rec.headline = `REFUSED ${rec.market}: swap would fill below the protected minimum — ${(e as Error).message.slice(0, 80)}`;
        return false;
      }
    }
    const execPrice = usdtAmount / baseUnits;
    const edgeUsd = side === 'BUY' ? (fair - execPrice) * baseUnits : (execPrice - fair) * baseUnits;
    const h = this.state.holdings[rec.market];
    if (side === 'BUY') {
      this.state.usdt -= usdtAmount;
      h.base += baseUnits;
      h.acquired += baseUnits;
      h.costBasisUsd += usdtAmount;
    } else {
      this.state.usdt += usdtAmount;
      h.base -= baseUnits;
      const fromAcquired = Math.min(h.acquired, baseUnits);
      if (fromAcquired > 0 && h.acquired > 0) {
        const cost = (h.costBasisUsd / h.acquired) * fromAcquired;
        const pnl = usdtAmount * (fromAcquired / baseUnits) - cost;
        if (pnl < 0) this.state.realizedLossToday += -pnl;
        h.costBasisUsd -= cost;
        h.acquired -= fromAcquired;
      }
    }
    this.state.edgeCapturedUsd += edgeUsd;
    if (!isStop) this.state.lastTradeAt[rec.market] = Date.now();
    rec.fill = { side, baseUnits, usdtAmount, execPrice, edgeUsd, tx };
    return true;
  }

  /** Portfolio view for chat / dashboard */
  portfolio(refPrices: Record<string, number>) {
    const s = this.state;
    const rows = MARKETS.map((m) => {
      const h = s.holdings[m.name];
      const px = refPrices[m.name] ?? s.initial.refPrice[m.name];
      return { market: m.name, base: h.base, valueUsd: h.base * px, acquired: h.acquired, avgCost: h.acquired ? h.costBasisUsd / h.acquired : null };
    });
    const value = s.usdt + rows.reduce((a, r) => a + r.valueUsd, 0);
    const hodl = s.initial.usdt + MARKETS.reduce((a, m) => a + s.initial.base[m.name] * (refPrices[m.name] ?? s.initial.refPrice[m.name]), 0);
    return { usdt: s.usdt, rows, valueUsd: value, vsHoldUsd: value - hodl, edgeCapturedUsd: s.edgeCapturedUsd, realizedLossToday: s.realizedLossToday, paused: s.paused, overrides: s.overrides };
  }
}

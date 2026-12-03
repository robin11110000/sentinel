// Owner-only endpoints, served ONLY by the local agent process (never deployed to Vercel).
import { MARKETS } from '../agent/src/market.js';
import { generate } from '../agent/src/llm.js';
import { policyHash } from '../agent/src/policy.js';
import { setOnchainPolicy } from '../agent/src/onchainLog.js';
import { saveState, readDecisions } from '../agent/src/state.js';
import type { Sentinel } from '../agent/src/agent.js';
import { readBody, sendJson, type Req, type Res } from './handlers.js';

type Change = Partial<{ maxOrderUsd: number; allowedMarkets: string[]; minNetEdgePct: number; dailyLossLimitUsd: number; cooldownSec: number; stopLossPct: number; paused: boolean }>;

// A change is "looser" if it increases risk. Looser changes need an explicit "confirm".
function looserKeys(agent: Sentinel, ch: Change): string[] {
  const p = agent.effective;
  const out: string[] = [];
  if (ch.maxOrderUsd !== undefined && ch.maxOrderUsd > p.maxOrderUsd) out.push(`max order $${p.maxOrderUsd} → $${ch.maxOrderUsd}`);
  if (ch.dailyLossLimitUsd !== undefined && ch.dailyLossLimitUsd > p.dailyLossLimitUsd) out.push(`daily loss limit $${p.dailyLossLimitUsd} → $${ch.dailyLossLimitUsd}`);
  if (ch.minNetEdgePct !== undefined && ch.minNetEdgePct < p.minNetEdgePct) out.push(`min edge ${p.minNetEdgePct}% → ${ch.minNetEdgePct}%`);
  if (ch.cooldownSec !== undefined && ch.cooldownSec < p.cooldownSec) out.push(`cooldown ${p.cooldownSec}s → ${ch.cooldownSec}s`);
  if (ch.stopLossPct !== undefined && ch.stopLossPct > p.stopLossPct) out.push(`stop-loss ${p.stopLossPct}% → ${ch.stopLossPct}%`);
  if (ch.allowedMarkets && ch.allowedMarkets.some((m) => !p.allowedMarkets.includes(m))) out.push(`add markets ${ch.allowedMarkets.filter((m) => !p.allowedMarkets.includes(m)).join(', ')}`);
  if (ch.paused === false && agent.state.paused) out.push('resume trading');
  return out;
}

// Hard bounds: even the owner's chat can't set absurd values.
function sanitize(ch: any): Change {
  const out: Change = {};
  const num = (v: any, lo: number, hi: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  if (ch.maxOrderUsd !== undefined) out.maxOrderUsd = num(ch.maxOrderUsd, 5, 500);
  if (ch.dailyLossLimitUsd !== undefined) out.dailyLossLimitUsd = num(ch.dailyLossLimitUsd, 1, 200);
  if (ch.minNetEdgePct !== undefined) out.minNetEdgePct = num(ch.minNetEdgePct, 0.05, 5);
  if (ch.cooldownSec !== undefined) out.cooldownSec = num(ch.cooldownSec, 60, 86400);
  if (ch.stopLossPct !== undefined) out.stopLossPct = num(ch.stopLossPct, 0.5, 20);
  if (Array.isArray(ch.allowedMarkets)) out.allowedMarkets = ch.allowedMarkets.filter((m: string) => MARKETS.some((x) => x.name === m));
  if (typeof ch.paused === 'boolean') out.paused = ch.paused;
  for (const k of Object.keys(out) as (keyof Change)[]) if (out[k] === undefined) delete out[k];
  return out;
}

let pending: Change | null = null;

async function apply(agent: Sentinel, ch: Change) {
  const { paused, ...rest } = ch;
  if (paused !== undefined) agent.state.paused = paused;
  agent.state.overrides = { ...agent.state.overrides, ...rest };
  saveState(agent.state);
  let tx: string | null = null;
  try {
    tx = await setOnchainPolicy(policyHash(agent.effective));
  } catch {
    /* on-chain policy commit is best-effort */
  }
  return tx;
}

const OWNER_SYSTEM = `You are Sentinel's owner console. The owner controls a cautious AI trading agent on HSKSwap.
You receive the agent's current state and the owner's message. Reply as JSON:
{"reply":"<concise answer citing real numbers>","change":{...only the settings the owner asked to change, else {}}}
Settable fields: maxOrderUsd (position size per trade, USD), cooldownSec (trade frequency: seconds between trades per market),
minNetEdgePct (risk appetite: higher = pickier), dailyLossLimitUsd, stopLossPct, allowedMarkets (subset of ${MARKETS.map((m) => m.name).join(', ')}), paused (true/false).
Map phrases: "only trade ETH" → allowedMarkets ["WETH/USDT"]; "lower my risk" → smaller maxOrderUsd and higher minNetEdgePct; "trade less often" → larger cooldownSec; "stop"/"pause" → paused true; "resume" → paused false.
For questions (positions, P&L, why it did/didn't trade), answer from the state and recent decisions; do not invent numbers. Max ~120 words.
"edgeCapturedUsd" is an estimate of how much better trades were than the exchange price at the time — not locked-in profit; say so if you mention it.
The "reply" text must be plain sentences (optionally "- " bullet lines), no markdown asterisks or headings.`;

export async function ownerChatHandler(agent: Sentinel, req: Req, res: Res) {
  try {
    const { message } = await readBody(req);
    if (typeof message !== 'string' || !message.trim()) return sendJson(res, 400, { error: 'message required' });

    if (/^\s*(confirm|yes|approve)\b/i.test(message) && pending) {
      const ch = pending;
      pending = null;
      const tx = await apply(agent, ch);
      return sendJson(res, 200, { reply: `Confirmed. Applied ${JSON.stringify(ch)}.${tx ? ` New policy hash committed on-chain: ${tx}` : ''}`, applied: ch, tx });
    }

    const refs: Record<string, number> = {};
    for (const [m, d] of agent.latest) if (d.verdict.ref) refs[m] = d.verdict.ref;
    const context = {
      portfolio: agent.portfolio(refs),
      policy: agent.effective,
      latest: [...agent.latest.values()].map((d) => ({ market: d.market, action: d.action, headline: d.headline, ai: d.ai?.reason })),
      recentTrades: readDecisions(200).filter((d) => d.fill).slice(-10).map((d) => d.headline),
    };
    const text = await generate(`State:\n${JSON.stringify(context, null, 1)}\n\nOwner: ${message}`, { system: OWNER_SYSTEM, json: true, timeoutMs: 20000 });
    let parsed: { reply?: string; change?: any } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { reply: text };
    }
    const ch = sanitize(parsed.change ?? {});
    if (!Object.keys(ch).length) return sendJson(res, 200, { reply: parsed.reply ?? '' });

    const looser = looserKeys(agent, ch);
    if (looser.length) {
      pending = ch;
      // Don't relay the model's wording here — it may claim the change is already done.
      return sendJson(res, 200, { reply: `Not applied yet. This change increases risk: ${looser.join('; ')}.\nReply "confirm" to apply it.`, pending: ch });
    }
    const tx = await apply(agent, ch); // tightening applies immediately
    sendJson(res, 200, { reply: `${parsed.reply ?? ''}\n\nApplied (tighter, no confirmation needed): ${JSON.stringify(ch)}`, applied: ch, tx });
  } catch (e) {
    sendJson(res, 502, { error: (e as Error).message.slice(0, 200) });
  }
}

export function ownerStateHandler(agent: Sentinel, _req: Req, res: Res) {
  const refs: Record<string, number> = {};
  for (const [m, d] of agent.latest) if (d.verdict.ref) refs[m] = d.verdict.ref;
  sendJson(res, 200, {
    mode: process.env.MODE ?? 'paper',
    portfolio: agent.portfolio(refs),
    policy: agent.effective,
    latest: [...agent.latest.values()],
    decisions: readDecisions(60).reverse(),
  });
}

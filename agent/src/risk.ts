import type { Candidate } from './integrity.js';
import type { Policy } from './policy.js';
import type { AgentState } from './state.js';

export interface RiskResult {
  ok: boolean;
  reasons: string[];
  sizeUsd: number; // possibly reduced to fit balances
}

/** Effective policy = defaults + owner's chat overrides (overrides can only be applied through the owner). */
export function effectivePolicy(p: Policy, s: AgentState): Policy {
  return { ...p, ...s.overrides } as Policy;
}

/** Hard-coded risk rules. These sit above the AI and the integrity engine. */
export function checkRisk(c: Candidate, s: AgentState, p: Policy, refPrice: number, now = Date.now()): RiskResult {
  const reasons: string[] = [];
  let size = Math.min(c.sizeUsd, p.maxOrderUsd);

  if (s.paused) reasons.push('Agent is paused by the owner');
  if (!p.allowedMarkets.includes(c.market)) reasons.push(`${c.market} is not in the allowed markets (${p.allowedMarkets.join(', ')})`);

  const last = s.lastTradeAt[c.market] ?? 0;
  const wait = Math.ceil((last + p.cooldownSec * 1000 - now) / 1000);
  if (wait > 0) reasons.push(`Cooldown: last ${c.market} trade was ${Math.round((now - last) / 1000)}s ago (wait ${wait}s more)`);

  if (s.realizedLossToday >= p.dailyLossLimitUsd)
    reasons.push(`Daily loss limit reached ($${s.realizedLossToday.toFixed(2)} ≥ $${p.dailyLossLimitUsd}) — no new trades today`);

  const h = s.holdings[c.market];
  if (c.side === 'SELL') {
    const availUsd = (h?.base ?? 0) * refPrice;
    if (availUsd < size) size = availUsd;
  } else {
    if (s.usdt < size) size = s.usdt;
    const posUsd = (h?.base ?? 0) * refPrice;
    const cap = p.maxPositionUsd[c.market] ?? 0;
    if (posUsd + size > cap) size = Math.max(0, cap - posUsd);
  }
  if (size < p.minOrderUsd) reasons.push(`Not enough ${c.side === 'SELL' ? 'inventory' : 'USDT / position room'} — max $${size.toFixed(2)} < $${p.minOrderUsd} minimum`);

  return { ok: reasons.length === 0, reasons, sizeUsd: size };
}

/** Stop-loss: if units Sentinel bought are now worth stopLossPct less than paid, exit them. */
export function stopLossCheck(market: string, s: AgentState, p: Policy, refPrice: number): { trigger: boolean; units: number; reason: string } {
  const h = s.holdings[market];
  if (!h || h.acquired <= 0 || h.costBasisUsd <= 0) return { trigger: false, units: 0, reason: '' };
  const avgCost = h.costBasisUsd / h.acquired;
  const dd = ((refPrice - avgCost) / avgCost) * 100;
  if (dd <= -p.stopLossPct)
    return { trigger: true, units: h.acquired, reason: `Stop-loss: bought at avg ${avgCost.toPrecision(6)}, now ${refPrice.toPrecision(6)} (${dd.toFixed(2)}% ≤ −${p.stopLossPct}%)` };
  return { trigger: false, units: 0, reason: '' };
}

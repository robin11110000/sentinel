import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Persistent agent state: holdings, cost basis, P&L, cooldowns, owner settings. */
export interface Holding {
  base: number; // units of base asset held
  costBasisUsd: number; // total USD paid for units acquired by Sentinel (for stop-loss)
  acquired: number; // units acquired by Sentinel buys (subset of base)
}

export interface AgentState {
  startedAt: number;
  usdt: number;
  holdings: Record<string, Holding>; // by market name
  initial: { usdt: number; base: Record<string, number>; refPrice: Record<string, number> };
  edgeCapturedUsd: number; // Σ (fair value − execution price) across trades
  realizedLossToday: number;
  day: string; // YYYY-MM-DD (UTC) for the daily loss counter
  lastTradeAt: Record<string, number>;
  paused: boolean;
  overrides: Partial<{ maxOrderUsd: number; allowedMarkets: string[]; minNetEdgePct: number; dailyLossLimitUsd: number; cooldownSec: number; stopLossPct: number }>;
}

const DATA_DIR = process.env.SENTINEL_DATA_DIR ?? join(process.cwd(), 'data');
const STATE_FILE = join(DATA_DIR, `state-${process.env.MODE ?? 'paper'}.json`);
export const DECISIONS_FILE = join(DATA_DIR, `decisions-${process.env.MODE ?? 'paper'}.jsonl`);

export function loadState(init: () => AgentState): AgentState {
  if (existsSync(STATE_FILE)) return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  const s = init();
  saveState(s);
  return s;
}

export function saveState(s: AgentState) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

/** Move the current state and decision log aside (kept, not deleted) so a fresh run can start. */
export function archiveRun(now = Date.now()): string {
  const tag = new Date(now).toISOString().replace(/[:.]/g, '-');
  for (const f of [STATE_FILE, DECISIONS_FILE]) if (existsSync(f)) renameSync(f, f.replace(/(\.jsonl?)$/, `.archived-${tag}$1`));
  return tag;
}

export function appendDecision(record: unknown) {
  mkdirSync(dirname(DECISIONS_FILE), { recursive: true });
  appendFileSync(DECISIONS_FILE, JSON.stringify(record, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) + '\n');
}

export function readDecisions(limit = 200): any[] {
  if (!existsSync(DECISIONS_FILE)) return [];
  const lines = readFileSync(DECISIONS_FILE, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-limit).map((l) => JSON.parse(l));
}

export function rollDay(s: AgentState, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (s.day !== day) {
    s.day = day;
    s.realizedLossToday = 0;
  }
}

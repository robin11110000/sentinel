// Request handlers shared by the Vercel serverless functions (public, read-only)
// and the local agent server (which adds owner-only endpoints).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createPublicClient, http, hexToString, keccak256, toHex } from 'viem';
import { marketClient } from '../agent/src/chain.js';
import { MARKETS, readPool, referencePrice, readOracles } from '../agent/src/market.js';
import { evaluate } from '../agent/src/integrity.js';
import { DEFAULT_POLICY, policyHash } from '../agent/src/policy.js';
import { decisionEvent, logNet, ACTION_NAMES, sentinelLogAbi } from '../agent/src/onchainLog.js';
import { generate } from '../agent/src/llm.js';

export type Req = IncomingMessage & { body?: any };
export type Res = ServerResponse;

export function sendJson(res: Res, status: number, data: unknown, cacheSec = 0) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', cacheSec ? `public, s-maxage=${cacheSec}, stale-while-revalidate=${cacheSec * 2}` : 'no-store');
  res.end(JSON.stringify(data, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

export async function readBody(req: Req): Promise<any> {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.length > 8000) throw new Error('body too large');
  return raw ? JSON.parse(raw) : {};
}

// ---------- Live verdicts (what Sentinel would decide right now) ----------
export async function liveSnapshot() {
  const c = marketClient();
  const pol = DEFAULT_POLICY;
  const [pools, refs] = await Promise.all([
    Promise.all(MARKETS.map((m) => readPool(c, m.name, m.base, { swapLookbackBlocks: BigInt(pol.largeSwapLookbackBlocks) }))),
    Promise.all(MARKETS.map((m) => referencePrice(m.asset))),
  ]);
  const oracles = await readOracles(c, pools[0].timestamp);
  return {
    at: Date.now(),
    block: pools[0].block,
    policy: pol,
    policyHash: policyHash(pol),
    markets: MARKETS.map((m, i) => {
      const v = evaluate(pools[i], refs[i], oracles, pol);
      const p = pools[i];
      return {
        market: m.name,
        asset: m.asset,
        pool: p.pool,
        spot: p.spot,
        twap: p.twap,
        depth1pctUsd: p.depth1pctUsd,
        reservesUsd: p.reserves.quote * 2,
        recentSwaps: p.recentSwaps.length,
        ref: refs[i],
        verdict: { summary: v.summary, approved: v.approved, flags: v.flags, candidate: v.candidate, checks: v.checks },
      };
    }),
    oracles,
  };
}

export async function snapshotHandler(_req: Req, res: Res) {
  try {
    sendJson(res, 200, await liveSnapshot(), 20);
  } catch (e) {
    sendJson(res, 502, { error: (e as Error).message.slice(0, 200) });
  }
}

// ---------- Integrity check for one market (the API other agents call before trading) ----------
// GET /api/check?market=WBTC/USDT   (also accepts WBTC, btc, WBTC-USDT)
function findMarket(q: string | null) {
  const k = (q ?? '').toUpperCase().replace(/[-_ ]/g, '/');
  return MARKETS.find((m) => m.name === k || m.name.startsWith(`${k}/`) || m.asset === k || `W${m.asset}` === k);
}

export async function integrityCheck(market: (typeof MARKETS)[number]) {
  const c = marketClient();
  const pol = DEFAULT_POLICY;
  const [pool, ref] = await Promise.all([
    readPool(c, market.name, market.base, { swapLookbackBlocks: BigInt(pol.largeSwapLookbackBlocks) }),
    referencePrice(market.asset),
  ]);
  const oracles = await readOracles(c, pool.timestamp);
  const v = evaluate(pool, ref, oracles, pol);
  const evidence = { market: market.name, block: String(pool.block), spot: pool.spot, twap: pool.twap, depth1pctUsd: pool.depth1pctUsd, recentSwaps: pool.recentSwaps.length, ref: ref.price, refSources: ref.usableCount };
  // Market-integrity checks only. NO_EDGE is Sentinel's own "worth it for me" test, and
  // non-blocking checks (e.g. ORACLE_STALE) are reported but never fail a market.
  const integrity = v.checks.filter((ch) => ch.blocking && ch.name !== 'NO_EDGE');
  return {
    market: market.name,
    at: Date.now(),
    block: String(pool.block),
    // safe = no sign of manipulation or bad pricing right now. It is not a prediction that a trade will profit.
    safe: integrity.every((ch) => ch.passed),
    failed: integrity.filter((ch) => !ch.passed).map((ch) => ({ check: ch.name, reason: ch.reason })),
    checks: integrity.map((ch) => ({ check: ch.name, passed: ch.passed, reason: ch.reason })),
    notes: v.checks.filter((ch) => !ch.blocking && !ch.passed).map((ch) => ({ check: ch.name, reason: ch.reason })),
    sentinel: { wouldTrade: v.approved, summary: v.summary },
    prices: { pool: pool.spot, reference: ref.price, gapPct: ref.price ? ((pool.spot - ref.price) / ref.price) * 100 : null },
    evidenceHash: keccak256(toHex(JSON.stringify(evidence))),
    policyHash: policyHash(pol),
    evidence,
  };
}

export async function checkHandler(req: Req, res: Res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const m = findMarket(url.searchParams.get('market'));
  if (!m) return sendJson(res, 400, { error: 'Unknown market. Use one of: ' + MARKETS.map((x) => x.name).join(', ') });
  try {
    sendJson(res, 200, await integrityCheck(m), 15);
  } catch (e) {
    sendJson(res, 502, { error: (e as Error).message.slice(0, 200) });
  }
}

// ---------- On-chain decision history (SentinelLog; network from logNet()) ----------
export async function onchainHistory(limit = 60) {
  const net = logNet();
  const LOG_DEPLOY_BLOCK = net.deployBlock;
  const logAddress = () => net.address;
  const c = createPublicClient({ chain: net.chain, transport: http(undefined, { timeout: 15_000 }) });
  const latest = await c.getBlockNumber();
  const logs: any[] = [];
  const CHUNK = 5000n;
  for (let to = latest; to >= LOG_DEPLOY_BLOCK && logs.length < limit; to -= CHUNK) {
    const from = to - CHUNK + 1n > LOG_DEPLOY_BLOCK ? to - CHUNK + 1n : LOG_DEPLOY_BLOCK;
    const chunk = await c.getLogs({ address: logAddress(), event: decisionEvent, fromBlock: from, toBlock: to });
    logs.unshift(...chunk);
    if (from === LOG_DEPLOY_BLOCK) break;
  }
  const [count, head, pHash] = await Promise.all([
    c.readContract({ address: logAddress(), abi: sentinelLogAbi, functionName: 'count' }),
    c.readContract({ address: logAddress(), abi: sentinelLogAbi, functionName: 'head' }),
    c.readContract({ address: logAddress(), abi: sentinelLogAbi, functionName: 'policyHash' }),
  ]);
  const blocks = new Map<bigint, number>();
  const recent = logs.slice(-limit);
  await Promise.all(
    [...new Set(recent.map((l) => l.blockNumber as bigint))].map(async (b) => blocks.set(b, Number((await c.getBlock({ blockNumber: b })).timestamp))),
  );
  return {
    network: net.label,
    chainId: net.chain.id,
    contract: logAddress(),
    explorerBase: net.explorer,
    explorer: `${net.explorer}/address/${logAddress()}`,
    count,
    head,
    policyHash: pHash,
    decisions: recent
      .map((l) => ({
        id: l.args.id,
        market: hexToString(l.args.market, { size: 32 }).replace(/\0/g, ''),
        action: ACTION_NAMES[l.args.action] ?? 'UNKNOWN',
        flags: l.args.flags,
        baseDelta: Number(l.args.amountIn) / 1e18,
        refPrice: Number(l.args.refPriceE8) / 1e8,
        price: Number(l.args.poolPriceE8) / 1e8,
        evidenceHash: l.args.evidenceHash,
        head: l.args.newHead,
        tx: l.transactionHash,
        ts: blocks.get(l.blockNumber) ?? null,
      }))
      .reverse(),
  };
}

export async function historyHandler(_req: Req, res: Res) {
  try {
    sendJson(res, 200, await onchainHistory(), 15);
  } catch (e) {
    sendJson(res, 502, { error: (e as Error).message.slice(0, 200) });
  }
}

// ---------- Public chat: explain decisions (read-only, cannot change anything) ----------
const PUBLIC_CHAT_SYSTEM = `You are Sentinel, an AI trading agent on HSKSwap (HSK Chain) that refuses to be baited.
Answer the visitor's question using ONLY the live evidence and on-chain history provided. Be concise (max ~120 words), plain English, cite the actual numbers.
Explain the integrity checks when relevant: reference price agreement across exchanges, spot vs 5-minute TWAP, large recent swaps, depth/own price impact, edge after the 0.3% fee and buffer, stale on-chain oracles (reported, not trusted).
Important context to stay honest: Sentinel trades only on HSKSwap and has no exchange-side hedge, so a price gap is not locked-in profit. Some gaps (e.g. bridged WBTC trading above BTC) have persisted for weeks, which may reflect bridge or withdrawal frictions rather than a mistake. "Passes all checks" means the market checks pass; the running agent also applies its own position and loss limits. Sentinel runs in paper mode (real quotes, no funds moved).
This is the public read-only view: you cannot change settings or place trades here. If asked to, say the owner controls Sentinel from their own console.
Never invent numbers. If something isn't in the evidence, say so.
Format: plain sentences, optionally a few "- " bullet lines. No headings, no asterisks, no markdown.`;

export async function publicChatHandler(req: Req, res: Res) {
  try {
    const { message } = await readBody(req);
    if (typeof message !== 'string' || !message.trim() || message.length > 500) return sendJson(res, 400, { error: 'message required (max 500 chars)' });
    const [snap, hist] = await Promise.all([liveSnapshot(), onchainHistory(15).catch(() => null)]);
    const context = {
      live: snap.markets.map((m) => ({ market: m.market, spot: m.spot, twap5m: m.twap[300], reference: m.ref.price, referenceSources: m.ref.sources.map((s) => `${s.source}${s.usable ? '' : ' (excluded: ' + s.note + ')'}`), verdict: m.verdict.summary, checks: m.verdict.checks.map((c) => `${c.passed ? 'PASS' : 'FAIL'} ${c.name}: ${c.reason}`) })),
      oracles: snap.oracles.map((o) => `${o.name}: ${o.fresh ? 'fresh' : 'STALE'} ${o.ageSec ? (o.ageSec / 3600).toFixed(1) + 'h old' : ''}`),
      recentOnchainDecisions: hist?.decisions.slice(0, 10).map((d) => `${d.action} ${d.market} ref ${d.refPrice} price ${d.price} tx ${d.tx}`),
    };
    const reply = await generate(`Evidence:\n${JSON.stringify(context, null, 1)}\n\nVisitor question: ${message}`, { system: PUBLIC_CHAT_SYSTEM, timeoutMs: 20000 });
    sendJson(res, 200, { reply: reply.trim() });
  } catch (e) {
    sendJson(res, 502, { error: (e as Error).message.slice(0, 200) });
  }
}

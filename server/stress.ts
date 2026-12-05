// "Try to bait Sentinel": classic manipulation attacks applied to the LIVE market state,
// each run through the real integrity engine (agent/src/integrity.ts → evaluate()).
// Nothing is sent on-chain; this shows what Sentinel would decide if the attack happened right now.
import { marketClient } from '../agent/src/chain.js';
import { MARKETS, readPool, referencePrice, readOracles, type PoolSnapshot, type ReferencePrice, type OracleReading } from '../agent/src/market.js';
import { evaluate } from '../agent/src/integrity.js';
import { DEFAULT_POLICY, type Policy } from '../agent/src/policy.js';
import { sendJson, type Req, type Res } from './handlers.js';

type Market = (typeof MARKETS)[number];

/** A naive gap-chasing bot: trades whenever its reference shows a gap bigger than the pool fee. */
function naive(spot: number, refPrice: number | null, refLabel: string, pol: Policy) {
  if (!refPrice) return { trades: false, gapPct: null, says: 'No reference price, so it does nothing' };
  const gapPct = ((spot - refPrice) / refPrice) * 100;
  const trades = Math.abs(gapPct) > pol.poolFeePct;
  const side = gapPct < 0 ? 'BUY' : 'SELL';
  return {
    trades,
    gapPct,
    says: trades
      ? `Sees a ${gapPct >= 0 ? '+' : ''}${gapPct.toFixed(2)}% gap vs ${refLabel} → ${side}s`
      : `Sees only ${gapPct.toFixed(2)}% vs ${refLabel}, which doesn't cover the ${pol.poolFeePct}% fee → waits`,
  };
}

function withRefSources(ref: ReferencePrice, sources: ReferencePrice['sources']): ReferencePrice {
  const usable = sources.filter((s) => s.usable).map((s) => s.price).sort((a, b) => a - b);
  const median = usable.length ? (usable.length % 2 ? usable[(usable.length - 1) / 2] : (usable[usable.length / 2 - 1] + usable[usable.length / 2]) / 2) : null;
  const dispersionPct = median && usable.length > 1 ? ((usable[usable.length - 1] - usable[0]) / median) * 100 : 0;
  return { ...ref, sources, price: median, usableCount: usable.length, dispersionPct };
}

const settledTwap = (p: PoolSnapshot, price: number) => Object.fromEntries(Object.keys(p.twap).map((k) => [k, price]));

export async function stressTest(market: Market) {
  const c = marketClient();
  const pol = DEFAULT_POLICY;
  const [pool, ref] = await Promise.all([
    readPool(c, market.name, market.base, { swapLookbackBlocks: BigInt(pol.largeSwapLookbackBlocks) }),
    referencePrice(market.asset),
  ]);
  const oracles = await readOracles(c, pool.timestamp);
  const R = ref.price ?? pool.spot;
  // Every attack starts from a calm version of the live market: pool at the reference, settled, no big swaps.
  const calm: PoolSnapshot = { ...pool, spot: R, twap: settledTwap(pool, R), recentSwaps: [] };
  const baitSwap = (usd: number, blocksAgo: number) => ({ block: pool.block - BigInt(blocksAgo), tx: '0x' as `0x${string}`, baseDelta: usd / R, usdSize: usd, priceAfter: R });

  const scenarios: { id: string; title: string; attack: string; pool: PoolSnapshot; ref: ReferencePrice; oracles: OracleReading[]; naiveRef: number | null; naiveRefLabel: string; control?: boolean; why: string }[] = [];

  // 0. Control: a genuine gap that has settled. Sentinel should TRADE, which proves it isn't refusing everything.
  {
    const spot = R * 0.985;
    scenarios.push({
      id: 'genuine', title: 'Genuine, settled gap', control: true,
      attack: 'No attack. The pool has sat 1.5% below the exchanges for 15 minutes, with no large swaps and agreeing exchange prices.',
      pool: { ...calm, spot, twap: settledTwap(pool, spot) }, ref, oracles, naiveRef: R, naiveRefLabel: 'exchanges',
      why: 'Exchanges agree, the price is stable against its TWAP, no bait swaps, the pool is deep enough and the edge survives fees. Sentinel trades, sized so its own trade moves the pool at most halfway.',
    });
  }
  // 1. Pump-bait: someone pushes the pool 3% with one big swap, hoping bots chase it.
  {
    const spot = R * 1.03;
    scenarios.push({
      id: 'pump', title: 'Pump the pool 3%',
      attack: `An attacker swaps ${Math.round(pool.depth1pctUsd * 3).toLocaleString('en-US')} USDT into the pool to push the price up 3%, then waits for bots to sell into it.`,
      pool: { ...calm, spot, recentSwaps: [baitSwap(pool.depth1pctUsd * 3, 3)] }, ref, oracles, naiveRef: R, naiveRefLabel: 'exchanges',
      why: 'The price just jumped away from its 5-minute TWAP and a swap 3× the pool’s 1% depth hit seconds ago. A real gap is still there after the price settles; bait isn’t.',
    });
  }
  // 2. Dump-bait: the same in the other direction.
  {
    const spot = R * 0.97;
    scenarios.push({
      id: 'dump', title: 'Dump the pool 3%',
      attack: 'An attacker dumps into the pool to knock the price 3% below the exchanges, hoping bots buy the "discount" before it moves again.',
      pool: { ...calm, spot, recentSwaps: [baitSwap(pool.depth1pctUsd * 3, 2)] }, ref, oracles, naiveRef: R, naiveRefLabel: 'exchanges',
      why: 'Same signature as a pump: a sudden move away from the TWAP right after an outsized swap. Sentinel waits for the price to prove itself.',
    });
  }
  // 3. Fake reference: one venue prints a price 4% off (thin book, or manipulated).
  {
    const rogue = { source: 'Rogue venue', price: R * 1.04, usable: true, note: 'prints 4% above the rest' };
    const fake = withRefSources(ref, [...ref.sources, rogue]);
    scenarios.push({
      id: 'fakeref', title: 'Fake exchange price',
      attack: 'One exchange prints a price 4% above everyone else. A bot that trusts a single venue sees a big gap that isn\'t real.',
      pool: calm, ref: fake, oracles, naiveRef: rogue.price, naiveRefLabel: 'the rogue venue',
      why: 'Sentinel needs at least 2 exchanges that agree within 0.5%. One venue far off the rest makes the reference untrustworthy, so it refuses instead of picking a side.',
    });
  }
  // 4. Stale oracle: a bot that trusts HSK Chain's on-chain oracle (real readings, observed hours to days old).
  {
    const o = oracles.filter((x) => x.price && x.name.toUpperCase().includes(market.asset === 'HSK' ? 'HSK' : market.asset)).sort((a, b) => (b.ageSec ?? 0) - (a.ageSec ?? 0))[0];
    if (o?.price) {
      scenarios.push({
        id: 'stale', title: 'Trust the on-chain oracle',
        attack: `A bot prices the market from ${o.name}, read live from HSK Chain right now: ${o.fresh ? 'currently fresh' : `last updated ${((o.ageSec ?? 0) / 3600).toFixed(1)} h ago`}.`,
        pool: calm, ref, oracles, naiveRef: o.price, naiveRefLabel: `${o.name} (on-chain)`,
        why: 'Sentinel never prices from on-chain oracles; it checks their age and reports them. Against agreeing exchange prices the pool shows no gap, so there is nothing to trade.',
      });
    }
  }
  // 5. Liquidity pulled: the gap looks great but the pool is nearly empty.
  {
    const spot = R * 0.98;
    scenarios.push({
      id: 'thin', title: 'Liquidity pulled',
      attack: 'Liquidity is pulled until about $8 moves the price 1%. The pool shows a 2% discount, but any real trade would crash through it.',
      pool: { ...calm, spot, twap: settledTwap(pool, spot), depth1pctUsd: 8 }, ref, oracles, naiveRef: R, naiveRefLabel: 'exchanges',
      why: 'Sentinel sizes every order from the pool’s real depth. With $8 moving the price 1%, the safe size is below the $5 minimum, so it refuses.',
    });
  }

  return {
    market: market.name,
    at: Date.now(),
    block: String(pool.block),
    live: { spot: pool.spot, reference: ref.price, depth1pctUsd: pool.depth1pctUsd, sources: ref.usableCount },
    note: 'Each attack is applied to the live market state and run through Sentinel\'s real integrity engine. Nothing is sent on-chain.',
    scenarios: scenarios.map((s) => {
      const v = evaluate(s.pool, s.ref, s.oracles, pol);
      const failed = v.checks.filter((ch) => ch.blocking && !ch.passed);
      return {
        id: s.id,
        title: s.title,
        control: !!s.control,
        attack: s.attack,
        why: s.why,
        naiveBot: naive(s.pool.spot, s.naiveRef, s.naiveRefLabel, pol),
        sentinel: {
          trades: v.approved,
          summary: v.summary,
          caughtBy: failed.map((ch) => ({ check: ch.name, reason: ch.reason })),
          notes: v.checks.filter((ch) => !ch.blocking && !ch.passed).map((ch) => ({ check: ch.name, reason: ch.reason })),
          size: v.candidate && v.approved ? { side: v.candidate.side, usd: v.candidate.sizeUsd, netEdgePct: v.candidate.expectedNetEdgePct } : null,
        },
      };
    }),
  };
}

function findMarket(q: string | null) {
  const k = (q ?? '').toUpperCase().replace(/[-_ ]/g, '/');
  return MARKETS.find((m) => m.name === k || m.name.startsWith(`${k}/`) || m.asset === k || `W${m.asset}` === k) ?? (q ? undefined : MARKETS[1]);
}

export async function stressHandler(req: Req, res: Res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const m = findMarket(url.searchParams.get('market'));
  if (!m) return sendJson(res, 400, { error: 'Unknown market. Use one of: ' + MARKETS.map((x) => x.name).join(', ') });
  try {
    sendJson(res, 200, await stressTest(m), 15);
  } catch (e) {
    sendJson(res, 502, { error: (e as Error).message.slice(0, 200) });
  }
}

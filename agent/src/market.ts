import { parseAbi, parseAbiItem, type PublicClient, type Address } from 'viem';
import { HSK } from './config.js';

// ---------- Types ----------
export type Asset = 'HSK' | 'ETH' | 'BTC';
export const MARKETS: { name: keyof typeof HSK.pools; asset: Asset; base: Address }[] = [
  { name: 'WHSK/USDT', asset: 'HSK', base: HSK.tokens.WHSK },
  { name: 'WETH/USDT', asset: 'ETH', base: HSK.tokens.WETH },
  { name: 'WBTC/USDT', asset: 'BTC', base: HSK.tokens.WBTC },
];

export interface SwapEvent {
  block: bigint;
  tx: `0x${string}`;
  /** + = someone bought the base asset from the pool, − = sold into it (base units, human scale) */
  baseDelta: number;
  usdSize: number;
  priceAfter: number;
}

export interface PoolSnapshot {
  market: string;
  pool: Address;
  block: bigint;
  timestamp: number;
  spot: number; // USDT per 1 base
  twap: Record<number, number | null>; // window seconds -> TWAP price
  liquidity: bigint;
  reserves: { base: number; quote: number }; // token balances held by the pool
  /** USDT notional that moves the price by ~1% (from in-range liquidity) */
  depth1pctUsd: number;
  recentSwaps: SwapEvent[];
}

export interface RefSource {
  source: string;
  price: number;
  spreadPct?: number; // order-book spread, if measured
  depth1pctUsd?: number; // order-book depth within 1%, if measured
  usable: boolean;
  note?: string;
}

export interface ReferencePrice {
  asset: Asset;
  price: number | null; // median of usable sources
  sources: RefSource[];
  usableCount: number;
  dispersionPct: number | null; // (max-min)/median across usable sources
}

export interface OracleReading {
  name: string;
  price: number | null;
  updatedAt: number | null;
  ageSec: number | null;
  heartbeatSec: number;
  fresh: boolean;
  note?: string;
}

// ---------- ABIs ----------
const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16 observationIndex,uint16 observationCardinality,uint16 observationCardinalityNext,uint8 feeProtocol,bool unlocked)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives,uint160[] secondsPerLiquidityCumulativeX128s)',
]);
const erc20Abi = parseAbi(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)']);
const swapEvent = parseAbiItem(
  'event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)',
);
const aggAbi = parseAbi([
  'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)',
]);
const supraAbi = parseAbi(['function getSvalue(uint256) view returns ((uint256 round,uint256 decimals,uint256 time,uint256 price))']);

// ---------- Pool reading ----------
const meta = new Map<Address, { baseIs0: boolean; dBase: number; dQuote: number; quote: Address }>();

async function poolMeta(c: PublicClient, pool: Address, base: Address) {
  const hit = meta.get(pool);
  if (hit) return hit;
  const [t0, t1] = await Promise.all([
    c.readContract({ address: pool, abi: poolAbi, functionName: 'token0' }),
    c.readContract({ address: pool, abi: poolAbi, functionName: 'token1' }),
  ]);
  const baseIs0 = t0.toLowerCase() === base.toLowerCase();
  const quote = (baseIs0 ? t1 : t0) as Address;
  const [dBase, dQuote] = await Promise.all([
    c.readContract({ address: base, abi: erc20Abi, functionName: 'decimals' }),
    c.readContract({ address: quote, abi: erc20Abi, functionName: 'decimals' }),
  ]);
  const m = { baseIs0, dBase, dQuote, quote };
  meta.set(pool, m);
  return m;
}

/** token1-per-token0 raw price → USDT per 1 base, decimal adjusted */
function toBasePrice(raw1per0: number, m: { baseIs0: boolean; dBase: number; dQuote: number }) {
  return m.baseIs0 ? raw1per0 * 10 ** (m.dBase - m.dQuote) : (1 / raw1per0) * 10 ** (m.dBase - m.dQuote);
}

export async function readPool(
  c: PublicClient,
  marketName: string,
  base: Address,
  opts: { twapWindows?: number[]; swapLookbackBlocks?: bigint } = {},
): Promise<PoolSnapshot> {
  const pool = HSK.pools[marketName as keyof typeof HSK.pools] as Address;
  const windows = opts.twapWindows ?? [60, 300, 900];
  const m = await poolMeta(c, pool, base);
  const block = await c.getBlock();

  const [slot0, liquidity, balBase, balQuote] = await Promise.all([
    c.readContract({ address: pool, abi: poolAbi, functionName: 'slot0', blockNumber: block.number }),
    c.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity', blockNumber: block.number }),
    c.readContract({ address: base, abi: erc20Abi, functionName: 'balanceOf', args: [pool], blockNumber: block.number }),
    c.readContract({ address: m.quote, abi: erc20Abi, functionName: 'balanceOf', args: [pool], blockNumber: block.number }),
  ]);

  const sqrtP = Number(slot0[0]) / 2 ** 96;
  const spot = toBasePrice(sqrtP * sqrtP, m);

  // TWAP from the pool's own tick accumulator (Uniswap V3 oracle)
  const twap: Record<number, number | null> = {};
  for (const w of windows) {
    try {
      const [ticks] = await c.readContract({ address: pool, abi: poolAbi, functionName: 'observe', args: [[w, 0]], blockNumber: block.number });
      const avgTick = Number(ticks[1] - ticks[0]) / w;
      twap[w] = toBasePrice(1.0001 ** avgTick, m);
    } catch {
      twap[w] = null; // window longer than stored history
    }
  }

  // ~1% depth from in-range liquidity: Δquote ≈ L·Δ√P (V3 math), in quote units
  const L = Number(liquidity);
  const sqrtRaw = sqrtP;
  const dSqrt = sqrtRaw * (Math.sqrt(1.01) - 1);
  const quoteRaw = m.baseIs0 ? L * dSqrt : L * (dSqrt / (sqrtRaw * sqrtRaw * Math.sqrt(1.01))); // token1 or token0 side
  const depth1pctUsd = quoteRaw / 10 ** m.dQuote;

  // Recent swaps
  const lookback = opts.swapLookbackBlocks ?? 900n;
  const fromBlock = block.number > lookback ? block.number - lookback : 0n;
  let recentSwaps: SwapEvent[] = [];
  try {
    const logs = await c.getLogs({ address: pool, event: swapEvent, fromBlock, toBlock: block.number });
    recentSwaps = logs.map((l) => {
      const a0 = Number(l.args.amount0!);
      const a1 = Number(l.args.amount1!);
      const baseRaw = m.baseIs0 ? a0 : a1;
      const quoteRaw = m.baseIs0 ? a1 : a0;
      const sp = Number(l.args.sqrtPriceX96!) / 2 ** 96;
      return {
        block: l.blockNumber!,
        tx: l.transactionHash!,
        baseDelta: -baseRaw / 10 ** m.dBase, // pool lost base => trader bought base
        usdSize: Math.abs(quoteRaw) / 10 ** m.dQuote,
        priceAfter: toBasePrice(sp * sp, m),
      };
    });
  } catch {
    recentSwaps = [];
  }

  return {
    market: marketName,
    pool,
    block: block.number,
    timestamp: Number(block.timestamp),
    spot,
    twap,
    liquidity,
    reserves: { base: Number(balBase) / 10 ** m.dBase, quote: Number(balQuote) / 10 ** m.dQuote },
    depth1pctUsd,
    recentSwaps,
  };
}

// ---------- Reference prices (centralized exchanges, public endpoints, no keys) ----------
async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

type Fetcher = () => Promise<Omit<RefSource, 'usable'>>;

function bookQuality(bids: [string, string][], asks: [string, string][]) {
  const bid = +bids[0][0];
  const ask = +asks[0][0];
  const mid = (bid + ask) / 2;
  const within = (side: [string, string][], ok: (p: number) => boolean) => side.filter(([p]) => ok(+p)).reduce((s, [p, q]) => s + +p * +q, 0);
  return {
    price: mid,
    spreadPct: ((ask - bid) / mid) * 100,
    depth1pctUsd: Math.min(within(bids, (p) => p >= mid * 0.99), within(asks, (p) => p <= mid * 1.01)),
  };
}

const SOURCES: Record<Asset, Record<string, Fetcher>> = {
  HSK: {
    // HSK trades thinly; use order books so a stale/wide book is detected and excluded.
    gate: async () => {
      const j = await getJson('https://api.gateio.ws/api/v4/spot/order_book?currency_pair=HSK_USDT&limit=50');
      return { source: 'Gate', ...bookQuality(j.bids, j.asks) };
    },
    mexc: async () => {
      const j = await getJson('https://api.mexc.com/api/v3/depth?symbol=HSKUSDT&limit=50');
      return { source: 'MEXC', ...bookQuality(j.bids, j.asks) };
    },
    hashkeyGlobal: async () => {
      const j = await getJson('https://api-glb.hashkey.com/quote/v1/ticker/price?symbol=HSKUSDT');
      return { source: 'HashKey Global', price: +(Array.isArray(j) ? j[0].p : j.p) };
    },
  },
  ETH: {
    okx: async () => ({ source: 'OKX', price: +(await getJson('https://www.okx.com/api/v5/market/ticker?instId=ETH-USDT')).data[0].last }),
    binance: async () => ({ source: 'Binance', price: +(await getJson('https://api.binance.com/api/v3/ticker/price?symbol=ETHUSDT')).price }),
    coinbase: async () => ({ source: 'Coinbase', price: +(await getJson('https://api.coinbase.com/v2/prices/ETH-USD/spot')).data.amount }),
    kraken: async () => ({ source: 'Kraken', price: +(Object.values((await getJson('https://api.kraken.com/0/public/Ticker?pair=ETHUSDT')).result)[0] as any).c[0] }),
    gate: async () => ({ source: 'Gate', price: +(await getJson('https://api.gateio.ws/api/v4/spot/tickers?currency_pair=ETH_USDT'))[0].last }),
  },
  BTC: {
    okx: async () => ({ source: 'OKX', price: +(await getJson('https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT')).data[0].last }),
    binance: async () => ({ source: 'Binance', price: +(await getJson('https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT')).price }),
    coinbase: async () => ({ source: 'Coinbase', price: +(await getJson('https://api.coinbase.com/v2/prices/BTC-USD/spot')).data.amount }),
    kraken: async () => ({ source: 'Kraken', price: +(Object.values((await getJson('https://api.kraken.com/0/public/Ticker?pair=XBTUSDT')).result)[0] as any).c[0] }),
    gate: async () => ({ source: 'Gate', price: +(await getJson('https://api.gateio.ws/api/v4/spot/tickers?currency_pair=BTC_USDT'))[0].last }),
  },
};

/** Quality gates for a single reference source */
export const REF_LIMITS = { maxSpreadPct: 1.0, minBookDepthUsd: 200 };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN;
};

export async function referencePrice(asset: Asset): Promise<ReferencePrice> {
  const results = await Promise.allSettled(Object.values(SOURCES[asset]).map((f) => f()));
  const sources: RefSource[] = results.map((r, i) => {
    const name = Object.keys(SOURCES[asset])[i];
    if (r.status === 'rejected') return { source: name, price: NaN, usable: false, note: `unreachable (${String(r.reason).slice(0, 40)})` };
    const s = r.value;
    if (!(s.price > 0)) return { ...s, usable: false, note: 'no price' };
    if (s.spreadPct !== undefined && s.spreadPct > REF_LIMITS.maxSpreadPct)
      return { ...s, usable: false, note: `book spread ${s.spreadPct.toFixed(2)}% > ${REF_LIMITS.maxSpreadPct}%` };
    if (s.depth1pctUsd !== undefined && s.depth1pctUsd < REF_LIMITS.minBookDepthUsd)
      return { ...s, usable: false, note: `book depth $${s.depth1pctUsd.toFixed(0)} < $${REF_LIMITS.minBookDepthUsd}` };
    return { ...s, usable: true };
  });
  const prices = sources.filter((s) => s.usable).map((s) => s.price);
  const med = prices.length ? median(prices) : null;
  return {
    asset,
    price: med,
    sources,
    usableCount: prices.length,
    dispersionPct: med && prices.length > 1 ? ((Math.max(...prices) - Math.min(...prices)) / med) * 100 : null,
  };
}

// ---------- On-chain oracles (read with a freshness check) ----------
export async function readOracles(c: PublicClient, now: number): Promise<OracleReading[]> {
  const out: OracleReading[] = [];
  const apro = async (name: string, address: Address, heartbeatSec: number) => {
    try {
      const [dec, rd] = await Promise.all([
        c.readContract({ address, abi: aggAbi, functionName: 'decimals' }),
        c.readContract({ address, abi: aggAbi, functionName: 'latestRoundData' }),
      ]);
      const updatedAt = Number(rd[3]);
      const ageSec = now - updatedAt;
      out.push({ name, price: Number(rd[1]) / 10 ** dec, updatedAt, ageSec, heartbeatSec, fresh: ageSec <= heartbeatSec });
    } catch (e) {
      out.push({ name, price: null, updatedAt: null, ageSec: null, heartbeatSec, fresh: false, note: 'read failed' });
    }
  };
  await apro('APRO HSK/USD', HSK.oracles.aproHskUsd, 3600);
  await apro('APRO BTC/USD', HSK.oracles.aproBtcUsd, 3600);
  try {
    const v = await c.readContract({ address: HSK.oracles.supraStorage, abi: supraAbi, functionName: 'getSvalue', args: [0n] });
    const t = Number(v.time);
    const updatedAt = t > 1e12 ? Math.floor(t / 1000) : t;
    const ageSec = now - updatedAt;
    out.push({ name: 'SUPRA BTC/USD', price: Number(v.price) / 10 ** Number(v.decimals), updatedAt, ageSec, heartbeatSec: 3600, fresh: ageSec <= 3600 });
  } catch {
    out.push({ name: 'SUPRA BTC/USD', price: null, updatedAt: null, ageSec: null, heartbeatSec: 3600, fresh: false, note: 'read failed' });
  }
  return out;
}

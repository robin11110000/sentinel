# 1. Product overview

## What Sentinel is

Sentinel is an autonomous AI trading agent for HSKSwap, the Uniswap-V3-style decentralized exchange on HSK Chain.

It looks for moments when an HSKSwap pool's price differs from the price on major exchanges (OKX, Binance, Coinbase, Kraken, Gate and others) and trades that gap. The difference from an ordinary trading bot is **what it refuses to do**:

- It refuses prices that look **pushed or baited**.
- It refuses when it **can't trust the reference price**.
- It refuses trades whose **edge disappears** after fees and its own price impact.
- It protects every swap against **sandwich attacks** with a strict minimum output.
- It writes its **trades and refusals to HSK Chain**, linked in a hash chain, so the record can't be quietly edited afterwards.

The AI is one layer of the decision, not the boss. Deterministic code checks the market and enforces risk limits first. The AI can only *confirm* or *skip* a trade that already passed, and it can never resize it, change its direction or override a failed check.

> **The AI judges. The rules decide. The chain remembers.**

## Why it exists

HSKSwap is a young, thin market. Measured on-chain in December 2026:

| Pool (0.3% fee) | Value held | Trade size that moves the price 1% | Activity |
|---|---|---|---|
| WHSK/USDT | ≈ $837k | ≈ $2,100 | a few swaps a day |
| WETH/USDT | ≈ $83k | ≈ $207 | ≈ 50 swaps in 9 days |
| WBTC/USDT | ≈ $90k | ≈ $298 | ≈ 50 swaps in 27 days |

In a market this thin, an automated trader is easy to exploit:

1. **Bait moves.** A few hundred dollars can push a pool's price. A bot that reacts to the "opportunity" buys into the move and gets dumped on.
2. **Bad reference prices.** When we checked, HSK Chain's on-chain price oracles were **20 hours** (APRO HSK/USD), **9.6 hours** (APRO BTC/USD) and **16 days** (SUPRA BTC/USD) old, against an expected hourly update. Some exchange order books for HSK are also very thin, or have spreads of 2% or more.
3. **Sandwich attacks.** A swap sent without a minimum output can be front-run and back-run in the same block.
4. **Fake edge.** A 1% gap is worthless once the 0.3% pool fee, your own price impact and a safety margin are taken out.

Sentinel is designed around those four failure modes.

## Who it's for

| Who | What they get |
|---|---|
| **Visitors, judges, the HSK community** | A public website showing what Sentinel would do in each market right now and why, the on-chain decision record, and a chat that explains its decisions. |
| **An owner running their own agent** | An agent that runs on their own computer, a console showing portfolio and P&L, and a chat to change its limits ("only trade ETH", "lower my risk", "pause"). |
| **Developers** | A public read-only API for live verdicts and the decision record, and an open contract anyone can verify. |

## The product at a glance

```
 HSK mainnet pools ─┐
 5 exchanges ───────┼─► Integrity checks ─► Risk limits ─► AI review ─► Execute ─► Record on HSK Chain
 on-chain oracles ──┘   (code, no AI)       (code)         (confirm     (min-out)   (hash-chained)
                                                            or skip)
```

| Part | Where it runs |
|---|---|
| Public website and read-only API | Vercel |
| Trading agent, owner console, owner chat | The owner's computer (bound to `localhost`) |
| Decision record | `SentinelLog` smart contract on HSK Chain |

## Current status

Sentinel is a hackathon prototype, running live today.

- It runs in **paper mode** by default: trades are filled at real HSKSwap QuoterV2 quotes, without moving funds.
- The integrity checks are unit-tested and run live against real market data every cycle.
- The **Bait it** tab applies five classic manipulation attacks (pump, dump, fake exchange price, stale oracle, pulled liquidity) to the live market and runs them through the same engine the agent trades with. A naive gap-chasing bot falls for all five; Sentinel refuses all five, and still takes a genuine, settled gap.
- See [Security and trust](08-security-and-limitations.md) for what Sentinel relies on and how it's verified.

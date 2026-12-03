# 3. How Sentinel decides

Every cycle (every 60 seconds by default), Sentinel runs this pipeline for each market. Each stage can stop the trade. Only the last stages involve the AI or the chain.

```
1 Observe → 2 Find a gap → 3 Integrity checks → 4 Risk limits → 5 AI review → 6 Quote & execute → 7 Record
```

All thresholds below are the defaults in `agent/src/policy.ts`. The full set is hashed and committed on-chain (see [Policy hash](#the-risk-policy-and-its-hash)).

## 1. Observe

**From HSK Chain mainnet, per pool:**
- **Spot price**, from the pool's current state.
- **Time-weighted average price (TWAP)** over 1, 5 and 15 minutes, from the pool's built-in price oracle. All three pools keep 240 observations.
- **Depth:** how many dollars of trading move the price 1%, calculated from the pool's active liquidity.
- **Recent swaps:** every `Swap` event in the last 150 blocks (about 5 minutes at 2-second blocks), with its dollar size.

**From exchanges** (public endpoints, no keys):

| Asset | Sources |
|---|---|
| ETH, BTC | OKX, Binance, Coinbase, Kraken, Gate |
| HSK | Gate (order book), MEXC (order book), HashKey Global (ticker) |

A source is **trusted** only if its order book is healthy: spread at most 1%, and at least $200 of depth near the price (where measured). The **reference price** is the median of trusted sources.

**From on-chain oracles:** APRO HSK/USD, APRO BTC/USD and SUPRA BTC/USD, with their age. They are **reported but never used as a price.** An oracle older than its 1-hour heartbeat is flagged as stale.

## 2. Find a gap and size the trade

- **Gap** = (pool price − reference price) ÷ reference price.
  - Pool above the exchanges → **sell** into the pool.
  - Pool below the exchanges → **buy** from the pool.
- **Proposed size** = the smallest of:
  - **0.5 × the pool's 1% depth**, so Sentinel's own trade moves the price by at most about 0.5%;
  - **the 1% depth × (gross edge ÷ 2)**, which moves the pool at most half-way across the gap, where gross edge = |gap| − 0.3% fee − 0.2% buffer;
  - **the maximum order** ($50).
- If the gross edge isn't positive, there is no trade candidate.
- **Own price impact** ≈ size ÷ (1% depth) × 1%.

## 3. Integrity checks (code, no AI)

A trade must pass **all five blocking checks**. Each failure has a flag recorded on-chain.

| Check (website name) | Flag | Refuses when | Why |
|---|---|---|---|
| Exchange prices agree | `REF_UNRELIABLE` | fewer than **2** trusted sources, or trusted sources differ by more than **0.5%** | Without an agreed fair price, a "gap" may not exist. |
| Price is stable | `TWAP_DEVIATION` | spot is more than **1%** away from its 5-minute TWAP | A real opportunity is still there after the price settles; bait isn't. |
| No bait swaps | `LARGE_SWAP` | any swap in the last **150 blocks** was at least **1×** the pool's 1% depth | Someone just moved the price; wait for it to settle. |
| Worth it after fees | `NO_EDGE` | net edge is below **0.15%** | Prevents trading gaps that fees and impact eat. |
| Pool deep enough | `DEPTH` | the safe size is below the **$5** minimum order | The pool is too thin to trade safely. |

**Net edge** = |gap| − 0.3% pool fee − ½ × own price impact − 0.2% safety buffer.

**Oracle freshness** (`ORACLE_STALE`) is a non-blocking check. It's shown and recorded, but never stops a trade, because Sentinel doesn't use oracle prices.

**Verdicts.** All blocking checks pass and there's a trade candidate → **APPROVED**. No candidate worth considering → **HOLD**. Otherwise → **REFUSED** with the failed flags.

## 4. Risk limits (code, no AI)

Applied after the integrity checks. Any failure records the flag `RISK_LIMIT`.

| Rule | Default | Effect |
|---|---|---|
| Paused | off | No new trades while the owner has paused the agent. |
| Allowed markets | all three | Markets outside the list are never traded. |
| Max per trade | $50 | Caps the order size. |
| Position cap | $100 per market | A buy is reduced so the position stays within the cap. |
| Inventory / cash | — | A sell can't exceed holdings; a buy can't exceed USDT. |
| Minimum order | $5 | If the limits shrink the order below this, it's refused. |
| Cooldown | 5 minutes per market | No new trade in a market within 5 minutes of the last. |
| Daily loss limit | $10 | No new trades for the rest of the UTC day once reached. |
| Stop-loss | 3% | If units Sentinel bought fall 3% below their average cost (measured at the exchange reference price), they're sold (action `STOP`). It's checked every cycle before any new trade, and it doesn't wait for the integrity checks, the risk limits or the AI. It needs a trusted reference price; see [limitations](08-security-and-limitations.md#limitations-by-design). |

## 5. AI review

Only a trade that passed every check and limit reaches the AI (Google Gemini).

- The AI sees the evidence: prices, sources, checks, size and expected edge.
- It must answer `CONFIRM` or `SKIP` with a one-line reason. **It cannot change the size, the direction or any check result.**
- It's told that a gap is the strategy, not a red flag, and to skip only for concrete inconsistencies in the evidence.
- If the AI is unavailable or times out (15 seconds), Sentinel **skips**. Failing safe means not trading.
- A skip records the flag `AI_SKIP`.

The free tier is used with an automatic fallback across several Gemini models.

## 6. Quote and execute

1. Get a **real quote** from HSKSwap's QuoterV2 (`quoteExactInputSingle`, 0.3% fee tier).
2. Set the **minimum output** to the quote minus **0.5%**. If someone moves the price against the swap before it executes (a sandwich), the swap **reverts** instead of filling at a bad price.
3. In `fork` mode, approve the token and call SwapRouter02 `exactInputSingle` with that minimum output. In `paper` mode, record the fill at the quoted price without sending anything.

## 7. Record

1. Build the **evidence record** for the decision: verdict, all checks, risk result, AI review, fill, and policy hash.
2. Compute its **fingerprint**: keccak256 of the record's JSON.
3. Call `SentinelLog.log(...)` on HSK Chain, which extends the hash chain. See [The on-chain record](07-onchain-record.md).
4. Append the full record to the local decision file.

**What gets recorded on-chain**
- **Trades and stop-losses:** always attempted.
- **Refusals:** when the reason flags for that market change, or every 30 minutes if they don't.
- **Holds:** never.

## The risk policy and its hash

Every threshold above lives in one policy object. Sentinel hashes it (keccak256 of the policy as JSON with sorted keys) and commits the hash with `SentinelLog.setPolicy` at start-up and after every owner change. The hash is also bound into every log entry, so each decision is tied to the exact rules in force when it was made.

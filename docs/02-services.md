# 2. Services

What Sentinel offers, who each service is for, and how to reach it.

| Service | For | Access |
|---|---|---|
| [Live market verdicts](#1-live-market-verdicts) | Everyone | Website · API |
| [On-chain decision record](#2-on-chain-decision-record) | Everyone | Website · API · HSK Chain |
| [Ask Sentinel (public chat)](#3-ask-sentinel-public-chat) | Everyone | Website · API |
| [Autonomous trading agent](#4-autonomous-trading-agent) | Owners | Self-hosted |
| [Owner console and chat control](#5-owner-console-and-chat-control) | Owners | `localhost` only |
| [Public read API](#6-public-read-api) | Developers | HTTPS |
| [Bait it: live attack test](#7-bait-it-live-attack-test) | Everyone | Website · API |
| [Integrity check API](#8-integrity-check-api) | Agents and developers | HTTPS |

---

## 1. Live market verdicts

**What it does.** For each HSKSwap market, Sentinel runs its integrity checks against live data and shows what it would decide right now for a trade of up to $50: whether it would trade, which way, and why. If it refuses, it shows which check failed and the numbers behind it.

**What you see per market**
- A one-line verdict, e.g. *"Would sell $50 of WBTC: HSKSwap is 2.88% above the exchanges, +2.30% left after the fee and its own price impact"*, or *"Refusing: exchange prices can't be trusted"*.
- A **price-gap meter**: each exchange's price, the HSKSwap price, and the band where a gap is too small to be worth trading after fees.
- Five checks, each pass or fail with its reason: *exchange prices agree · price is stable · no bait swaps · worth it after fees · pool deep enough*.
- Pool depth (how much trading moves the price 1%).
- A warning when HSK Chain's on-chain oracles are stale.

**Important.** These verdicts cover the **market checks only**. A running agent also applies its own position, cooldown and loss limits, so it may still decline a market that shows "Passes all checks".

**Access.** The website's *Live* tab, refreshed every 30 seconds, or [`GET /api/snapshot`](06-api.md#get-apisnapshot).


---

## 2. On-chain decision record

**What it does.** Sentinel writes its trades and refusals to the `SentinelLog` contract on HSK Chain. Each entry records the market, the action, the reasons as flags, the amount, the pool and reference prices, a fingerprint of the full evidence, and the active risk policy. Each entry is hash-chained to the one before it, so changing, removing or reordering a past entry breaks the chain.

**What you can do**
- Browse the record on the website's *Decision record* tab: readable entries, filters by trades/refusals and market, and a link to each transaction.
- See the chain head, the entry count and the active risk-policy hash.
- Verify the chain yourself from the contract's events. See [The on-chain record](07-onchain-record.md).

**What's recorded.** Every trade and every refusal, on HSK Chain testnet. To keep gas low, "no opportunity" holds aren't logged, and an identical repeated refusal is logged once every 30 minutes. The contract can be deployed to HSK mainnet with one command (`npm run deploy:mainnet`), which estimates gas, deploys, and switches the agent over.

---

## 3. Ask Sentinel (public chat)

**What it does.** A chat that answers questions about Sentinel's current decisions, using the live verdicts and the recent on-chain record as its only source. Examples:
- *"Why are you refusing WHSK?"*
- *"Is the WBTC gap real?"*
- *"Why do you ignore on-chain oracles?"*

**Boundaries**
- **Read-only.** It cannot change settings or place trades, and says so if asked.
- It's instructed to cite real numbers, not invent them, and to be clear that a price gap isn't guaranteed profit.
- Limited to 6 questions per minute per visitor.

**Access.** The **Ask Sentinel** button on the website, or [`POST /api/chat`](06-api.md#post-apichat).


---

## 4. Autonomous trading agent

**What it does.** Runs the full decision cycle every 60 seconds for each allowed market: integrity checks → risk limits → AI review → quote → execute → record. It keeps its own portfolio, enforces a stop-loss on positions it opened, and commits its risk policy's hash on-chain at start-up and whenever the owner changes it.

**Modes**

| Mode | What happens |
|---|---|
| `paper` | Fills at the real HSKSwap QuoterV2 quote; no transaction is sent. Starts with 300 USDT plus $100 each of WHSK, WETH and WBTC. |
| `fork` | Sends real swaps (approve → `exactInputSingle` with minimum output) to a local fork of HSK mainnet. |

**Access.** Self-hosted. See [Running your own agent](05-self-hosting.md).

---

## 5. Owner console and chat control

**What it does.** When the agent runs on your computer, the website gains a *Console* tab.
- **Portfolio:**
  - Value.
  - Result versus simply holding the starting portfolio.
  - "Better than exchange price", an estimate and not locked-in profit.
  - Today's loss against the daily limit.
- **Holdings:** what the agent holds, and the average cost of anything it bought.
- **Limits:** the active values.
- **Decisions:** the agent's recent decisions with reasons, including the AI's.
- **A chat** that answers questions and **changes settings** in plain language:

| You say | What changes |
|---|---|
| "Only trade ETH" | Allowed markets → WETH/USDT |
| "Lower my risk" | Smaller max order, higher minimum edge |
| "Trade less often" | Longer cooldown |
| "Pause" / "Resume" | Stops / restarts new trades |
| "How am I doing?" | Nothing; it answers from your portfolio |

**Safety rules**
- Changes that **reduce** risk apply immediately.
- Changes that **increase** risk need you to reply **"confirm"**. Until then, nothing changes.
- Hard bounds apply even to the owner, e.g. a max order of at most $500.
- Every applied change commits the new risk-policy hash on-chain.

**Access.** `http://localhost:8787` while `npm run serve` is running. Never exposed to the internet. See [Using Sentinel](04-user-guide.md#the-owner-console).


---

## 6. Public read API

**What it does.** The same live verdicts, decision record and chat used by the website, as JSON over HTTPS. Useful for dashboards, other agents, or independent monitoring of HSKSwap market health.

| Endpoint | Returns |
|---|---|
| `GET /api/snapshot` | Live verdicts for all markets, oracle freshness, active policy |
| `GET /api/history` | The latest 60 on-chain decisions, chain head, count, policy hash |
| `POST /api/chat` | An answer to a question about Sentinel's decisions |
| `GET /api/check` | A verdict for one market, for any agent to call before it trades |
| `GET /api/stress` | The Bait it attack test for one market |

See [Public API](06-api.md).

---

## 7. Bait it: live attack test

**What it does.** Takes the live market at the current block and applies five classic manipulation attacks, then runs each through the real integrity engine (`evaluate()`), the same code the agent trades with. Next to each result is what a naive gap-chasing bot would do.

| Attack | What the attacker does | What catches it |
|---|---|---|
| Pump the pool 3% | Swaps about 3× the pool's 1% depth to push the price up | Price jumped away from its TWAP; bait-sized swap just hit |
| Dump the pool 3% | The same in the other direction | Same two checks |
| Fake exchange price | One venue prints 4% above the rest | Exchange prices disagree by more than 0.5% |
| Trust the on-chain oracle | A bot prices from HSK Chain's oracle (read live, often days old) | Sentinel never prices from oracles |
| Liquidity pulled | The pool shows a discount, but a few dollars move the price 1% | Safe order size falls below the $5 minimum |
| **Control:** genuine, settled gap | No attack | All checks pass, and Sentinel trades $50 |

Nothing is sent on-chain. Press **Run again** to re-read the chain.

**Access.** The website's *Bait it* tab, or [`GET /api/stress`](06-api.md#get-apistress).

---

## 8. Integrity check API

**What it does.** Any trading agent or vault can ask Sentinel "is this market honest right now?" before it trades, and get back a verdict with every check and its reason. Sentinel is connected to HashKey's **HSP Agentic Payment** MCP server (all 8 tools, HashKey Chain supported), for paying per check.

**Access.** [`GET /api/check`](06-api.md).

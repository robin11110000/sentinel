# 2. Services

What Sentinel offers today, who each service is for, how to reach it, and its status.

| Service | For | Access | Status |
|---|---|---|---|
| [Live market verdicts](#1-live-market-verdicts) | Everyone | Website · API | Available |
| [On-chain decision record](#2-on-chain-decision-record) | Everyone | Website · API · HSK Chain | Available, with known gaps |
| [Ask Sentinel (public chat)](#3-ask-sentinel-public-chat) | Everyone | Website · API | Available |
| [Autonomous trading agent](#4-autonomous-trading-agent) | Owners | Self-hosted | Paper: Available · Fork: Built, not yet proven · Live: not implemented |
| [Owner console and chat control](#5-owner-console-and-chat-control) | Owners | `localhost` only | Available |
| [Public read API](#6-public-read-api) | Developers | HTTPS | Available |
| [Planned services](#planned-services) | — | — | Planned |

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

**Status.** Available.

---

## 2. On-chain decision record

**What it does.** Sentinel writes its trades and refusals to the `SentinelLog` contract on HSK Chain. Each entry records the market, the action, the reasons as flags, the amount, the pool and reference prices, a fingerprint of the full evidence, and the active risk policy. Each entry is hash-chained to the one before it, so changing, removing or reordering a past entry breaks the chain.

**What you can do**
- Browse the record on the website's *Decision record* tab: readable entries, filters by trades/refusals and market, and a link to each transaction.
- See the chain head, the entry count and the active risk-policy hash.
- Verify the chain yourself from the contract's events. See [The on-chain record](07-onchain-record.md).

**Status.** Available on HSK Chain testnet, with known gaps:
- "No opportunity" holds aren't recorded.
- A repeated identical refusal is re-recorded at most every 30 minutes.
- On-chain logging is currently best-effort. One paper trade failed to record because of a network error.
- The evidence behind each fingerprint isn't published yet.

See [Security, trust and limitations](08-security-and-limitations.md#known-issues).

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

**Status.** Available. It depends on the free Gemini tier, so it can be briefly unavailable when the tier's rate limit is hit.

---

## 4. Autonomous trading agent

**What it does.** Runs the full decision cycle every 60 seconds for each allowed market: integrity checks → risk limits → AI review → quote → execute → record. It keeps its own portfolio, enforces a stop-loss on positions it opened, and commits its risk policy's hash on-chain at start-up and whenever the owner changes it.

**Modes**

| Mode | What happens | Status |
|---|---|---|
| `paper` | Fills at the real HSKSwap QuoterV2 quote; no transaction is sent. Starts with 300 USDT plus $100 each of WHSK, WETH and WBTC. | Available |
| `fork` | Sends real swaps (approve → `exactInputSingle` with minimum output) to a local fork of HSK mainnet. | Built, not yet proven end to end |
| `live` | Would trade on HSK mainnet. | **Not implemented.** No mainnet wallet is wired up, so it fails on the first trade. |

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

**Status.** Available.

---

## 6. Public read API

**What it does.** The same live verdicts, decision record and chat used by the website, as JSON over HTTPS. Useful for dashboards, other agents, or independent monitoring of HSKSwap market health.

| Endpoint | Returns |
|---|---|
| `GET /api/snapshot` | Live verdicts for all markets, oracle freshness, active policy |
| `GET /api/history` | The latest 60 on-chain decisions, chain head, count, policy hash |
| `POST /api/chat` | An answer to a question about Sentinel's decisions |

**Status.** Available. It's unversioned, comes with no uptime guarantee, and may change. See [Public API](06-api.md).

---

## Planned services

Not built yet. Listed so it's clear what is and isn't offered.

| Service | What it would do |
|---|---|
| **Integrity check as a service** | Let any trading agent ask Sentinel "is this market safe to trade right now?" before it trades, paid per call through HashKey's HSP payments. **Partly live:** the free check is at `/api/check`, and the HSP MCP connection works; the payment step is next. |
| **Published evidence and a verify tool** | Publish the full evidence behind each on-chain fingerprint, with a page that recomputes it, so anyone can check a decision's inputs. |
| **Complete decision coverage** | Record a periodic fingerprint covering every decision, including holds, at the cost of one transaction per batch. |
| **Mainnet record and live trading** | Deploy `SentinelLog` to HSK mainnet and wire up mainnet execution. |
| **Enforced vault** | A contract that executes and records a trade in the same transaction, so an unrecorded trade is impossible. |
| **Attack demonstration** | A reproducible test on a fork of HSK mainnet: a sandwich attack and a pump-bait, run against a naive bot and against Sentinel. |

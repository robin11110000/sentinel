# Sentinel — the AI trading agent for HSKSwap that can't be baited

**Track 1 · AI Agent Trading** — HSK Chain Horizon Hackathon · Seoul

Sentinel is an autonomous AI trading agent for [HSKSwap](https://app.hskswap.com) on HSK Chain. It trades the price gap between HSKSwap and major exchanges — but **every trade must pass a market-integrity check that the AI cannot override**, and **every decision, including refusals, is hash-chained on HSK Chain**.

> **The AI judges. The rules decide. The chain remembers.**

- 🌐 **Live dashboard:** https://sentinel-alpha-pink.vercel.app
- 📜 **SentinelLog contract (HSK testnet):** [`0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09`](https://testnet-explorer.hsk.xyz/address/0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09)
- 🎥 **Demo video:** _link_

---

## The problem

HSKSwap is a young, thin market. We measured it on-chain (Dec 2026):

| Pool (0.3% fee) | Reserves | Trade size that moves price 1% | Trades in the last ~week |
|---|---|---|---|
| WHSK/USDT | ~$837k | **~$2,100** | a few per day |
| WETH/USDT | ~$83k | **~$207** | ~50 in 9 days |
| WBTC/USDT | ~$90k | **~$298** | ~50 in 27 days |

In markets this thin, an AI trading bot is easy to exploit:

1. **Bait moves** — someone pushes a price; a bot that chases "signals" buys the move and is dumped on.
2. **Bad reference prices** — HSK Chain's on-chain oracles were **19h (APRO HSK/USD), 8.6h (APRO BTC/USD) and 16 days (SUPRA BTC/USD)** old when we tested, against a 1h heartbeat. A bot trusting them trades on dead prices. Thin exchange books (e.g. a 2–3% spread on HSK) are just as misleading.
3. **Sandwiches** — a swap sent without a strict minimum output gets front-run in a pool this shallow.
4. **Fake edge** — a 1% gap means nothing if the 0.3% fee plus your own price impact eats it.

## How Sentinel decides

Every cycle, for each market:

1. **Watch** — reads the pool's spot price, its own **1/5/15-minute TWAP** (Uniswap-V3 oracle), in-range depth and recent `Swap` events directly from HSK mainnet; fetches prices from up to 5 exchanges (OKX, Binance, Coinbase, Kraken, Gate; HSK from Gate, MEXC and HashKey Global).
2. **Find a gap** — pool vs the **median** exchange price. Size is chosen so Sentinel's own trade moves the pool at most half-way to fair value.
3. **Integrity checks** (deterministic code, [`agent/src/integrity.ts`](agent/src/integrity.ts)):
   | Check | Blocks when |
   |---|---|
   | Price sources agree | fewer than 2 trustworthy sources, or they disagree by > 0.5%. Exchange books with > 1% spread or too little depth are excluded |
   | Price stable vs TWAP | spot is > 1% away from its 5-minute TWAP — *a real opportunity is still there after the price settles; bait isn't* |
   | No bait swaps | a swap ≥ the pool's 1%-depth hit the pool in the last 5 minutes |
   | Edge after costs | net edge after 0.3% fee, own impact and a 0.2% buffer is below 0.15% |
   | Pool depth | the safe size is below the minimum order |
   | On-chain oracles | *reported, never trusted* — stale oracles are flagged and ignored |
4. **Risk rules** (code, not prompts) — max order, position caps, per-market cooldown, daily loss limit, stop-loss that fires without waiting for the AI.
5. **AI review** — Gemini sees the evidence and may only **CONFIRM or SKIP**. It cannot resize, flip sides or override a failed check. If the AI is unavailable, Sentinel skips.
6. **Execute** — a real quote from HSKSwap **QuoterV2**, a strict minimum output (anti-sandwich), then **SwapRouter02**. Paper mode fills at the real on-chain quote without sending.
7. **Record** — the full evidence is hashed and appended to **`SentinelLog`** on HSK Chain.

## On-chain accountability: `SentinelLog`

[`contracts/src/SentinelLog.sol`](contracts/src/SentinelLog.sol) holds no funds. Each `log()` call extends a hash chain:

```
head = keccak256(head, id, market, action, flags, amount, refPrice, price, evidenceHash, policyHash)
```

- **Refusals are logged too**, with a bitmask of which checks fired — the agent can't hide its losing calls or cherry-pick its record.
- The **risk policy's hash** is committed on-chain and bound into every entry; changing a limit changes the chain.
- Only the configured agent can write; only the owner can change the agent, policy or pause it.
- Foundry tests: [`contracts/test/SentinelLog.t.sol`](contracts/test/SentinelLog.t.sol) (8 passing).

## Built on HSK Chain

| What | HSK Chain component | Status |
|---|---|---|
| Market data | HSKSwap pools on HSK mainnet: spot price, built-in TWAP oracle, depth, Swap events | ✅ Live |
| Trade quotes | HSKSwap **QuoterV2**, a real on-chain quote for every paper fill | ✅ Live |
| Trade execution | HSKSwap **SwapRouter02** with a strict minimum output | ⚙️ Built; paper mode, no mainnet trades yet |
| Decision record | **SentinelLog** on HSK testnet, hash-chained | ✅ Live |
| Oracle monitoring | APRO and SUPRA feeds on HSK mainnet, checked for staleness | ✅ Live |
| Integrity-check API | `GET /api/check?market=WBTC`: any bot asks "is this market honest right now?" | ✅ Live |
| Agent payments | **HSP Agentic Payment** (MCP): QA access approved, connected, all 8 tools listed, HashKey Chain testnet supported (`npm run hsp:probe`) | 🔌 Connected; pay-per-check payment flow not executed yet |

## Talking to it

- **Public dashboard** (Vercel): live verdicts for all three markets with every check and reason, the on-chain decision log, and a read-only chat — *"Why are you refusing WHSK?"*, *"Is the WBTC gap real?"*
- **Owner console** (local only, bound to `127.0.0.1`): portfolio and P&L, plus a chat that changes settings — *"only trade ETH"*, *"lower my risk"*, *"trade less often"*, *"pause"*.
  - **Tightening applies immediately; loosening requires the owner to reply "confirm".**
  - Hard bounds apply even to the owner (e.g. max order ≤ $500).
  - Every change commits a new policy hash on-chain.

## Architecture

```
agent/src/
  market.ts      HSKSwap pools (spot, TWAP, depth, swaps), exchange references, oracle freshness
  integrity.ts   deterministic checks → verdict + reason flags          (unit-tested)
  policy.ts      every threshold; hashed and committed on-chain
  risk.ts        position / cooldown / daily-loss / stop-loss rules
  ai.ts          Gemini review — CONFIRM or SKIP only
  executor.ts    QuoterV2 quote, min-out, SwapRouter02
  onchainLog.ts  SentinelLog writer
  agent.ts       one decision cycle
agent/serve.ts   local agent loop + dashboard + owner console (localhost)
server/          request handlers; server/vercel/* → bundled to api/* (public, read-only)
public/          dashboard (vanilla JS)
contracts/       SentinelLog + Foundry tests
```

## Run it

Requirements: Node 18+, Docker (for Foundry), a free [Google AI Studio](https://aistudio.google.com) key.

```bash
npm install
cp .env.example .env        # add GEMINI_API_KEY (and DEPLOYER_PRIVATE_KEY to write to SentinelLog)
npm test                    # integrity engine tests
npm run check:market        # one live market snapshot
npm run serve               # agent loop + dashboard on http://localhost:8787 (paper mode)
```

Contracts:

```bash
docker run --rm -v "$PWD/contracts:/work" -w /work ghcr.io/foundry-rs/foundry:stable "forge test -vv"
```

Vercel: `npm run build:api` bundles `server/vercel/*` into `api/`; `public/` is the static site. Set `GEMINI_API_KEY` in the Vercel project. Functions run in Seoul (`icn1`).

## Addresses (HSK Chain mainnet, chain 177)

| | |
|---|---|
| HSKSwap SwapRouter02 | `0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3` |
| HSKSwap QuoterV2 | `0x1095A23A4812185344D9abd5143191D8a3A7E36f` |
| HSKSwap Factory | `0x972cA9D1662F5e029cD18327D29026532E84c742` |
| WHSK/USDT pool | `0x4ff515761864e7838B0AdB8b5b2B8B7A068905dC` |
| WETH/USDT pool | `0xb92b79ed6b370D5cFee2E14B1D0983C258304C16` |
| WBTC/USDT pool | `0xd9EA2cE468957Ba49cCC38C4758Ed6ecD561449A` |

## Honest scope

- **Unaudited prototype.** Paper trading by default: fills use real HSKSwap QuoterV2 quotes, but no funds move on mainnet.
- **Profits are small by design** — these pools are thin, so safe sizes are tens of dollars. Sentinel's value is the trades it *doesn't* make.
- Integrity checks are heuristics with hand-set thresholds; they reduce manipulation risk, they don't eliminate it.
- Exchange prices are fetched off-chain; the evidence hash makes them auditable after the fact, not trustless.
- `SentinelLog` is deployed on HSK testnet for the hackathon; the same contract can be deployed to mainnet unchanged.

## Roadmap

- **Integrity-as-a-service:** the check is live at `/api/check`; next, charge per call through **HSP** (connected to HSP QA, payment flow next).
- Per-pool thresholds learned from history.
- A public feed of manipulation events on HSKSwap.
- Enforce limits in a smart-contract vault (owner-signed mandate), not just in the agent.

---

MIT License

# Sentinel — the AI trading agent for HSKSwap that can't be baited

**Track 1 · AI Agent Trading** — HSK Chain Horizon Hackathon · Seoul

Sentinel is an AI trading agent for [HSKSwap](https://app.hskswap.com) on HSK Chain. It looks for price gaps between HSKSwap and major exchanges, but **every trade must pass market-integrity checks that the AI cannot override**, and **its trades and refusals are hash-chained on HSK Chain**.

> **The AI judges. The rules decide. The chain remembers.**

| | |
|---|---|
| 🎥 **Demo video** | https://youtu.be/8ryecU-BSEE |
| 🌐 **Live app** | https://sentinel-alpha-pink.vercel.app |
| 🎯 **Try to bait it** (live attack test) | https://sentinel-alpha-pink.vercel.app/#bait |
| 🔌 **Integrity-check API** | https://sentinel-alpha-pink.vercel.app/api/check?market=WBTC |
| 📚 **Documentation** | https://sentinel-docs.netlify.app |
| 📜 **SentinelLog contract** (HSK testnet, chain 133) | [`0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09`](https://testnet-explorer.hsk.xyz/address/0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09) |

---

## For judges: test it in 5 minutes

No install, no wallet, no sign-up needed for steps 1–5.

**1. Watch the live checks** → open https://sentinel-alpha-pink.vercel.app
- The three boxes are HSKSwap's WHSK, WETH and WBTC pools, read live from HSK mainnet.
- Each box shows the five integrity checks. Click any check to see the exact reason and numbers.
- The price-gap bar: dots = exchange prices, diamond = HSKSwap price, hatched zone = "too small to be worth it after fees".
- The yellow box (if shown) lists HSK Chain's on-chain oracles that are stale right now, and therefore ignored.

**2. Try to bait it** → click **Bait it** (or open https://sentinel-alpha-pink.vercel.app/#bait)
- Five classic attacks (pump, dump, fake exchange price, trusting HSK's stale on-chain oracle, pulled liquidity) are applied to the **live** pool state and run through Sentinel's **real** integrity engine. Plus one control: a genuine, settled gap.
- Each card shows what a naive gap-chasing bot does (it trades, every time) next to Sentinel's verdict and the exact check that caught it.
- The control matters: Sentinel **does** take the honest trade, so it isn't just refusing everything.
- Switch markets at the top. On WBTC, a bot trusting HSK Chain's SUPRA BTC/USD feed (hundreds of hours old) would see a fake ~30% discount.
- Nothing is sent on-chain. Same data as `GET /api/stress?market=WBTC`.

**3. Ask the AI** → click **Ask Sentinel** (top right) and try:
- *"Is the WBTC gap real?"*
- *"Why don't you trust HSK's on-chain price feeds?"*

It answers from the live data and is told to be honest about uncertainty. It is read-only: it cannot change anything.

**4. Read the on-chain record** → click **Record**
- Filter by **Trades** or **Refusals**. Each row is an entry in the `SentinelLog` contract, with the reasons (flags) that fired.
- The top boxes show the entry count, the current chain head (latest hash) and the active risk-policy hash.
- Verify it yourself in the [testnet explorer](https://testnet-explorer.hsk.xyz/address/0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09). If the explorer is down (it was during submission), any HSK testnet RPC can read the `Decision` events. See [docs → on-chain record](https://sentinel-docs.netlify.app/onchain-record.html).

**5. Call the API like another trading bot would** → open https://sentinel-alpha-pink.vercel.app/api/check?market=WBTC (also try `WETH`, `WHSK`, or `nope` to see the error). [What the response means ↓](#reading-the-api-response)

**6. (Optional) Run the agent and owner console yourself**

```bash
git clone https://github.com/robin11110000/sentinel && cd sentinel
npm install
cp .env.example .env          # add a free GEMINI_API_KEY from https://aistudio.google.com
npm test                      # integrity-engine unit tests
npm run serve                 # agent loop + dashboard + owner console → http://localhost:8787
```

At `http://localhost:8787` a **Console** tab appears (it only exists on localhost, so nobody on the internet can control your agent). Try typing in its chat:
- `lower my risk` → applied instantly (tighter is always allowed)
- `raise max order to $200` → Sentinel replies *"Not applied yet… Reply confirm"* → type `confirm`
- **Reset paper portfolio** (button, click twice) → fresh $600 paper portfolio; the old run is archived, not deleted

Without `DEPLOYER_PRIVATE_KEY` in `.env` it runs fine but doesn't write to `SentinelLog`.

---

## The problem

HSKSwap is a young, thin market. We measured it on-chain (Dec 2026):

| Pool (0.3% fee) | Reserves | Trade size that moves price 1% |
|---|---|---|
| WHSK/USDT | ~$837k | **~$2,100** |
| WETH/USDT | ~$83k | **~$207** |
| WBTC/USDT | ~$90k | **~$298** |

In markets this thin, an AI trading bot is easy to exploit:

1. **Bait moves:** someone pushes a price; a bot that chases the "signal" buys the move and gets dumped on.
2. **Bad reference prices:** HSK Chain's on-chain oracles were **8–19 hours (APRO) and 16+ days (SUPRA)** old when we tested, against a 1-hour heartbeat. Thin exchange order books mislead too.
3. **Sandwiches:** a swap without a strict minimum output gets front-run in a pool this shallow.
4. **Fake edge:** a 1% gap means nothing if the 0.3% fee plus your own price impact eats it.

## How Sentinel decides

Every cycle (60 s), for each market:

1. **Watch:** reads the pool's spot price, its own **1/5/15-minute TWAP** (HSKSwap's built-in Uniswap-V3 oracle), in-range depth and recent `Swap` events directly from HSK mainnet. Fetches prices from up to 5 exchanges (OKX, Binance, Coinbase, Kraken, Gate; HSK from Gate, MEXC, HashKey Global).
2. **Find a gap:** pool price vs the **median** exchange price. Size is chosen so Sentinel's own trade moves the pool at most halfway to fair value.
3. **Integrity checks** (deterministic code, [`agent/src/integrity.ts`](agent/src/integrity.ts)):

   | Check | Refuses when |
   |---|---|
   | Exchange prices agree (`REF_UNRELIABLE`) | fewer than 2 trustworthy sources, or they disagree by > 0.5%. Books with > 1% spread or thin depth are excluded |
   | Price is stable (`TWAP_DEVIATION`) | spot is > 1% from its 5-minute TWAP. *A real opportunity is still there after the price settles; bait isn't* |
   | No bait swaps (`LARGE_SWAP`) | a swap ≥ the pool's 1%-depth hit the pool in the last 150 blocks (~5 min) |
   | Worth it after fees (`NO_EDGE`) | net edge after the 0.3% fee, own impact and a 0.2% buffer is below 0.15% |
   | Pool deep enough (`DEPTH`) | the safe size is below the $5 minimum order |
   | On-chain oracles (`ORACLE_STALE`) | *reported, never trusted*: stale oracles are flagged and ignored |

4. **Risk rules** (code, not prompts): max order $50, $100 per market, 5-min cooldown, $10 daily loss limit, 3% stop-loss.
5. **AI review:** Gemini sees the evidence and may only **CONFIRM or SKIP**. It cannot resize, flip sides or override a failed check. If the AI is unavailable, Sentinel skips.
6. **Execute:** a real quote from HSKSwap **QuoterV2**, a strict minimum output (anti-sandwich), then **SwapRouter02**. Paper mode fills at the real on-chain quote without sending a transaction.
7. **Record:** the evidence is hashed and the decision is appended to **`SentinelLog`** on HSK Chain.

---

## HSK Chain integration

Sentinel is built on HSK Chain end to end, not just deployed to it.

| Layer | What Sentinel uses | How | Status |
|---|---|---|---|
| **Market data** | HSKSwap pools on **HSK mainnet** (chain 177) | Reads `slot0` (spot), `observe()` (TWAP from the pool's own oracle, 240 observations), liquidity/ticks (depth) and `Swap` events, every cycle, via `https://mainnet.hsk.xyz` | ✅ Live |
| **Quotes** | HSKSwap **QuoterV2** `0x1095…6f` | Every paper fill uses a real on-chain quote, so paper results reflect real price impact | ✅ Live |
| **Execution** | HSKSwap **SwapRouter02** `0x2c16…F3` | `exactInputSingle` with `amountOutMinimum` set from the quote minus 0.5% slippage | ⚙️ Built and wired; runs in paper mode, no mainnet funds moved |
| **Accountability** | **`SentinelLog`** on **HSK testnet** (chain 133) | Each trade/refusal → `log()` extends a keccak hash chain; the risk-policy hash is committed on-chain | ✅ Live, entries written by the running agent |
| **Oracle monitoring** | APRO and SUPRA price feeds on HSK mainnet | Read every cycle and checked against their heartbeat; stale feeds are reported and never used | ✅ Live |
| **Integrity-check API** | Sentinel's checks as a service | `GET /api/check` gives any agent the verdict + evidence hash for an HSKSwap market | ✅ Live |
| **Agent payments** | **HSP Agentic Payment** (HashKey's MCP payment server) | QA access approved; Sentinel connects over MCP (Streamable HTTP), lists all 8 tools (`get_chain_config`, `create_order`, `prepare_payment`, `finalize_payment`, `submit_payment`, `query_payment`, …) and reads `get_chain_config`, which includes **HashKey Chain Testnet (133)** with USDC/USDT. Try it: `npm run hsp:probe` | 🔌 Connected. The pay-per-check payment (create order → wallet signs → submit) is not executed yet |

**Why HSP fits:** `/api/check` is a natural pay-per-call product for agents. The plan: a bot calls `/api/check`; Sentinel creates an HSP order (`create_order`, x402 v2, USD-denominated); the bot's wallet signs the returned EIP-712 data; the verdict is returned once `query_payment` shows the payment. The connection and tool discovery work today; the order/payment step needs a funded payer wallet, which we did not set up before submission.

---

## Reading the API response

Example from `GET /api/check?market=WBTC` (captured during submission):

```json
{
  "market": "WBTC/USDT", "block": "30960950",
  "safe": true,
  "failed": [],
  "checks": [
    { "check": "REF_UNRELIABLE", "passed": true, "reason": "Reference 59355.2 agreed by 5 sources (spread 0.17%)" },
    { "check": "TWAP_DEVIATION", "passed": true, "reason": "Spot is +0.00% vs its 5-minute average — price is stable" },
    { "check": "LARGE_SWAP",     "passed": true, "reason": "No price-moving swaps in the last 300s (0 small)" },
    { "check": "DEPTH",          "passed": true, "reason": "Order $50 is within the pool's depth (1% move ≈ $298)" }
  ],
  "notes": [{ "check": "ORACLE_STALE", "reason": "Ignoring stale on-chain oracles: APRO BTC/USD 13.4h old, SUPRA BTC/USD 397.1h old" }],
  "sentinel": { "wouldTrade": true, "summary": "APPROVED: SELL $50 of WBTC/USDT (net edge +1.66%)" },
  "prices": { "pool": 60687.38, "reference": 59355.2, "gapPct": 2.24 },
  "evidenceHash": "0x47c54fbc…acccf",
  "policyHash": "0xf6c7b840…6390",
  "evidence": { "spot": 60687.38, "twap": { "60": 60684.88, "300": 60684.88, "900": 60684.88 }, "depth1pctUsd": 297.9, "recentSwaps": 0, "ref": 59355.2, "refSources": 5 }
}
```

**What each part means, and why this is the correct answer:**

- **`safe: true`, `failed: []`**: no sign of manipulation or bad pricing. All four market-integrity checks passed. `safe` answers "is this market honest right now?". It is **not** a profit prediction.
- **`REF_UNRELIABLE` passed**: 5 exchanges agreed on BTC within 0.17%, well inside the 0.5% limit, so the reference price is trustworthy.
- **`TWAP_DEVIATION` passed, and the three TWAP values are identical**: nobody has traded this pool recently, so its price hasn't moved. The 1-, 5- and 15-minute averages are therefore all the same number, and spot equals them (+0.00%). A pumped pool would show spot far from its TWAP.
- **`LARGE_SWAP` passed, `recentSwaps: 0`**: no swaps in the last 150 blocks (~5 minutes), so nobody has just pushed the price.
- **`DEPTH` passed**: $298 moves this pool 1%; a $50 order is well within what the pool can absorb.
- **`notes` → `ORACLE_STALE`**: HSK Chain's on-chain BTC oracles were 13.4 hours (APRO) and 397 hours, about 16.5 days (SUPRA), old. This is a **note, not a failure**: Sentinel never uses on-chain oracles, so their staleness can't make the market unsafe. It's reported so you know not to trust them.
- **`prices.gapPct: 2.24`**: HSKSwap prices WBTC 2.24% **above** the exchanges.
- **`sentinel.wouldTrade: true` / `SELL $50`**: the gap survives the 0.3% fee, Sentinel's own price impact and the 0.2% buffer (net +1.66%), so Sentinel itself would sell WBTC on HSKSwap. This is reported separately from `safe` because it's Sentinel's own strategy, not a market-integrity question; on WETH you'll often see `safe: true` but `wouldTrade: false` (gap too small).
- **Honest caveat**: the WBTC gap has persisted for weeks. It likely reflects the cost of bridging BTC onto HSK Chain, so it isn't locked-in profit; Sentinel trades only on HSKSwap and doesn't hedge.
- **`evidenceHash`**: `keccak256` of the `evidence` object as JSON. Recompute it to prove which data a verdict was based on:
  ```bash
  curl -s "https://sentinel-alpha-pink.vercel.app/api/check?market=WBTC" > r.json
  node --input-type=module -e "import {keccak256,toHex} from 'viem';import fs from 'fs';const r=JSON.parse(fs.readFileSync('r.json'));console.log(keccak256(toHex(JSON.stringify(r.evidence)))===r.evidenceHash)"   # → true (run inside the repo after npm install)
  ```
- **`policyHash`**: hash of the exact risk policy used; the same hash the agent commits to `SentinelLog`, so you can tell which rules produced a verdict.

---

## On-chain accountability: `SentinelLog`

[`contracts/src/SentinelLog.sol`](contracts/src/SentinelLog.sol) holds no funds. Each `log()` call extends a hash chain:

```
head = keccak256(head, id, market, action, flags, amount, refPrice, price, evidenceHash, policyHash)
```

- **Refusals are logged too**, with a bitmask of which checks fired, so the agent can't show only its good calls.
- The **risk policy's hash** is committed on-chain and bound into every entry; changing a limit changes the chain.
- Only the configured agent can write; only the owner can change the agent or policy, or pause it.
- Foundry tests: [`contracts/test/SentinelLog.t.sol`](contracts/test/SentinelLog.t.sol) (8 passing).

**Mainnet-ready.** The log network is a setting (`LOG_NETWORK=testnet|mainnet`); the agent, API and Record tab all follow it, with explorer links switching to `hashkey.blockscout.com`. Deploying to HSK mainnet is one command: `npm run deploy:mainnet` (dry run: prints balance and cost, sends nothing) then `npm run deploy:mainnet -- --yes`. It writes `deployments/hsk-mainnet.json` and switches Sentinel over. Estimated against mainnet: **537,793 gas ≈ 0.27 HSK (≈ $0.02)** to deploy, ≈ 0.05 HSK per logged decision. If the wallet runs low, the agent skips the on-chain write instead of failing (`LOG_MIN_BALANCE`).

## Owner control

- **Public dashboard** (Vercel): live verdicts, the on-chain record, a read-only chat and the API.
- **Owner console** (local only, bound to `127.0.0.1`): portfolio and P&L, editable through plain-English chat: *"only trade ETH"*, *"lower my risk"*, *"pause"*.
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
  ai.ts          Gemini review: CONFIRM or SKIP only
  executor.ts    QuoterV2 quote, min-out, SwapRouter02
  onchainLog.ts  SentinelLog writer
  agent.ts       one decision cycle
agent/serve.ts   local agent loop + dashboard + owner console (localhost)
server/          request handlers; server/vercel/* → bundled to api/* (public, read-only)
scripts/         build-api, build-docs, hsp-probe (HSP MCP connection check)
public/          dashboard (vanilla JS)
contracts/       SentinelLog + Foundry tests
docs/            product documentation → docs-site/ (Netlify)
```

Contracts: `docker run --rm -v "$PWD/contracts:/work" -w /work ghcr.io/foundry-rs/foundry:stable "forge test -vv"`

## Addresses (HSK Chain mainnet, chain 177)

| | |
|---|---|
| HSKSwap SwapRouter02 | `0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3` |
| HSKSwap QuoterV2 | `0x1095A23A4812185344D9abd5143191D8a3A7E36f` |
| HSKSwap Factory | `0x972cA9D1662F5e029cD18327D29026532E84c742` |
| WHSK/USDT pool | `0x4ff515761864e7838B0AdB8b5b2B8B7A068905dC` |
| WETH/USDT pool | `0xb92b79ed6b370D5cFee2E14B1D0983C258304C16` |
| WBTC/USDT pool | `0xd9EA2cE468957Ba49cCC38C4758Ed6ecD561449A` |
| SentinelLog (HSK **testnet**, 133) | `0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09` |

## Honest scope

- **Unaudited prototype.** Paper trading by default: fills use real HSKSwap QuoterV2 quotes, but no funds move on mainnet. Live mode is not implemented.
- **What's not recorded on-chain:** "no opportunity" holds, and repeats of the same refusal within 30 minutes (to save gas). On-chain logging is best-effort: a fill can succeed if its log fails (known issue, on the roadmap).
- **Attack demo:** the *Bait it* tab replays attacks on live market state through the real engine (simulated attacks, not on-chain ones). An on-chain attack on a mainnet fork is still on the roadmap.
- Integrity checks are heuristics with hand-set thresholds; they reduce manipulation risk, they don't eliminate it.
- Exchange prices are fetched off-chain; the evidence hash makes them auditable after the fact, not trustless.
- HSP: connected and tools discovered; no payment executed yet.

## Roadmap

- **v0.2, prove it:** attack demo on an HSK mainnet fork (naive bot vs Sentinel); no unrecorded trades; published evidence with a verify page.
- **v0.3, mainnet:** `SentinelLog` on mainnet; live trading with small limits; an enforced vault that trades and records in one transaction.
- **v1, integrity as a service:** pay-per-check via **HSP**; a public feed of manipulation events on HSKSwap; learned per-pool thresholds.

Full details: [docs → roadmap](https://sentinel-docs.netlify.app/roadmap.html).

---

MIT License

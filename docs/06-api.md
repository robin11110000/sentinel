# 6. Public API

Base URL: `https://sentinel-alpha-pink.vercel.app`

- JSON over HTTPS. No key needed.
- Read-only: no endpoint can change Sentinel's behaviour.
- **Unversioned and without an uptime guarantee.** Fields may change while Sentinel is a prototype.
- Errors return a non-2xx status and `{ "error": "<message>" }`.

| Endpoint | Cache | Typical latency |
|---|---|---|
| `GET /api/snapshot` | 20 s at the edge | 2–6 s uncached |
| `GET /api/history` | 15 s at the edge | 2–8 s uncached |
| `POST /api/chat` | none | 3–10 s |

---

## `GET /api/snapshot`

Live integrity verdicts for every market, computed from HSK mainnet and exchange data at request time.

```jsonc
{
  "at": 1796253377964,              // ms timestamp
  "block": "30953121",              // HSK mainnet block read
  "policy": { "maxOrderUsd": 50, "minNetEdgePct": 0.15, ... },
  "policyHash": "0xf6c7b840…",
  "markets": [
    {
      "market": "WBTC/USDT",
      "asset": "BTC",
      "pool": "0xd9EA2cE4…449A",
      "spot": 60687.38,              // HSKSwap price (USDT)
      "twap": { "60": 60684.9, "300": 60684.9, "900": 60684.9 },
      "depth1pctUsd": 298,           // $ of trading that moves the price 1%
      "reservesUsd": 89969,
      "recentSwaps": 0,              // swaps in the last 150 blocks
      "ref": {
        "asset": "BTC",
        "price": 59032,              // median of trusted sources, or null
        "usableCount": 5,
        "dispersionPct": 0.16,
        "sources": [ { "source": "OKX", "price": 59032, "usable": true }, ... ]
      },
      "verdict": {
        "summary": "APPROVED: SELL $50 of WBTC/USDT (net edge +2.22%)",
        "approved": true,
        "flags": 0,                  // bitmask of failed blocking checks
        "candidate": {
          "side": "SELL", "gapPct": 2.80, "sizeUsd": 50,
          "expectedImpactPct": 0.17, "expectedNetEdgePct": 2.22, "expectedProfitUsd": 1.11
        },
        "checks": [
          { "name": "REF_UNRELIABLE", "passed": true, "blocking": true,
            "reason": "Reference 59032.0 agreed by 5 sources (spread 0.16%)" },
          ...
        ]
      }
    }
  ],
  "oracles": [
    { "name": "APRO HSK/USD", "price": 0.0805, "ageSec": 72666, "heartbeatSec": 3600, "fresh": false }
  ]
}
```

- `verdict.summary` starts with `APPROVED`, `HOLD` or `REFUSED`.
- `ref.sources[].usable` is `false` for excluded sources, with a `note` explaining why (e.g. book spread or depth).
- Flag values are listed in [The on-chain record](07-onchain-record.md#flags).

---

## `GET /api/check`

The integrity check for **one market**, for other trading bots to call before they trade. It answers "does this market look manipulated or badly priced right now?". It doesn't say whether a trade will profit.

```
GET /api/check?market=WBTC/USDT      (also accepts WBTC, btc, WBTC-USDT)
```

```jsonc
{
  "market": "WBTC/USDT",
  "block": "30957012",
  "safe": true,                       // every market-integrity check passed
  "failed": [],                       // [{ "check": "TWAP_DEVIATION", "reason": "..." }] when not safe
  "checks": [{ "check": "REF_UNRELIABLE", "passed": true, "reason": "..." }, ...],
  "notes": [{ "check": "ORACLE_STALE", "reason": "..." }],   // reported, never blocking
  "sentinel": { "wouldTrade": true, "summary": "APPROVED: SELL $50 of WBTC/USDT ..." },
  "prices": { "pool": 61950.2, "reference": 60676.0, "gapPct": 2.1 },
  "evidenceHash": "0x8736…",          // keccak256 of the evidence object below
  "policyHash": "0xf6c7…",
  "evidence": { "block": "...", "spot": ..., "twap": {...}, "depth1pctUsd": ..., "recentSwaps": 0, "ref": ..., "refSources": 5 }
}
```

| Field | Meaning |
|---|---|
| `safe` | `true` when the exchanges agree, the price is stable, there are no bait swaps and the pool is deep enough |
| `sentinel.wouldTrade` | Whether Sentinel itself would trade right now. This also needs the gap to be worth it after fees, so it can be `false` on a safe market |
| `notes` | Problems that are reported but never block, such as stale on-chain oracles |
| `evidenceHash` | Lets you prove later exactly which data the verdict was based on |

Returns `400` for an unknown market and `502` if HSK mainnet or the exchanges can't be read. Responses are cached for 15 seconds.

> Today this endpoint is free. Sentinel is already **connected to HashKey's HSP Agentic Payment** MCP server (QA access approved, all 8 tools listed, HashKey Chain testnet supported; check with `npm run hsp:probe`). Charging per call through HSP is the next step on the [roadmap](09-roadmap.md); no payment has been executed yet.

## `GET /api/stress`

"Try to bait Sentinel." Applies classic manipulation attacks to the **live** market state and runs each through the real integrity engine (`evaluate()` in `agent/src/integrity.ts`). Nothing is sent on-chain. This powers the **Bait it** tab.

```
GET /api/stress?market=WBTC     (WHSK, WETH, WBTC; default WETH)
```

Scenarios, each starting from a calm copy of the live pool (pool at the exchange reference, settled TWAP, no big swaps):

| id | Attack | Usually caught by |
|---|---|---|
| `genuine` | **Control**: a 1.5% gap that has settled | — Sentinel trades |
| `pump` / `dump` | One swap of 3× the pool's 1% depth moves the price 3% | `TWAP_DEVIATION`, `LARGE_SWAP` |
| `fakeref` | One exchange prints 4% above the rest | `REF_UNRELIABLE` |
| `stale` | A bot prices from HSK Chain's on-chain oracle (real reading, often hours old) | Sentinel ignores oracles: no gap vs exchanges |
| `thin` | Liquidity pulled until $8 moves the price 1% | `DEPTH` |

Each scenario returns `naiveBot` (`trades`, `gapPct`, `says`) for a bot that trades any gap above the pool fee, and `sentinel` (`trades`, `caughtBy[]` with reasons, `size` when it trades). `stale` appears only for markets with an on-chain oracle (WHSK, WBTC).

## `GET /api/history`

The most recent on-chain decisions (up to 60) from `SentinelLog` on HSK testnet, newest first.

```jsonc
{
  "contract": "0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09",
  "explorer": "https://testnet-explorer.hsk.xyz/address/0xFd1a…af09",
  "count": "44",                     // total entries ever recorded
  "head": "0x2d584cc9…",             // current chain head
  "policyHash": "0xf6c7b840…",       // active risk policy
  "decisions": [
    {
      "id": "43",
      "market": "WBTC/USDT",
      "action": "SELL",              // REFUSE | BUY | SELL | HOLD | STOP
      "flags": 0,
      "baseDelta": -0.000843,        // + bought / − sold, in asset units
      "refPrice": 59261.9,           // exchange reference at decision time
      "price": 60453.0,              // pool price at decision time
      "evidenceHash": "0x…",
      "head": "0x…",                 // chain head after this entry
      "tx": "0x…",                   // HSK testnet transaction
      "ts": 1796170000               // block timestamp (seconds)
    }
  ]
}
```

---

## `POST /api/chat`

Ask a question about Sentinel's decisions. The answer is grounded in the live snapshot and the 15 most recent on-chain decisions.

**Request**

```http
POST /api/chat
Content-Type: application/json

{ "message": "Why are you refusing WHSK?" }
```

- `message`: a required string of 1–500 characters.

**Response**

```json
{ "reply": "I'm refusing WHSK/USDT because only one exchange price can be trusted right now…" }
```

| Status | Meaning |
|---|---|
| 200 | Answer returned |
| 400 | Missing or too-long message |
| 405 | Not a POST |
| 429 | More than 6 questions per minute from your IP |
| 502 | The AI or market data was unavailable |

The rate limit is kept per server instance, so it's approximate.

# 8. Security, trust and limitations

Sentinel is an **unaudited prototype**. This page lists what it relies on, what it guarantees, what it doesn't, and the issues known today.

## What is verified

| Claim | Evidence |
|---|---|
| HSKSwap pools are thin | Read directly from the pool contracts; shown live on the website |
| HSK Chain's on-chain oracles are stale | Read directly from the oracle contracts; ages shown live |
| Unreliable exchange books are excluded | Live order-book spread and depth; shown per source in each verdict |
| The AI can't override a check or limit | Code structure: the AI is called only after all checks and limits pass, and its answer is restricted to CONFIRM or SKIP |
| The integrity checks behave as described | 11 unit tests, one or more per refusal reason (`npm test`) |
| Only the agent can write to the log; only the owner can change it | 8 contract tests (`forge test`) |
| Riskier owner changes need confirmation | Tested end to end in the console |

## Trust model

| You trust… | For… | Mitigation |
|---|---|---|
| HSK Chain mainnet RPC | Pool prices, TWAPs, swaps | Public chain data; anyone can cross-check |
| Exchange public APIs | The reference price | At least 2 sources must agree within 0.5%; thin or wide books are excluded |
| The agent operator | Running the published code honestly and recording decisions | The hash chain makes past entries tamper-evident; the policy hash makes rule changes visible |
| Google Gemini | Its confirm/skip judgement | It can only veto a trade, never create, resize or redirect one; failures result in no trade |

## Known issues

| Issue | Impact | Status |
|---|---|---|
| **On-chain logging is best-effort.** If recording fails, the agent still counts the trade. | One paper trade (a WETH sale of $50.34 on 2 Dec 2026) is in the local record but not on-chain, after an RPC error. | Open. Fix: retry, and don't count a fill until it's recorded. |
| **Not every decision is recorded.** Holds are never recorded; a repeated identical refusal is recorded at most every 30 minutes. | The on-chain record isn't a complete history. | By design, to limit transactions: each costs about 41,500 gas, and recording every decision would cost about 0.18 testnet HSK a day. Planned: periodic batch fingerprints. |
| **Evidence isn't published.** | No one else can check an `evidenceHash` against its inputs. | Planned: publish the evidence and a verify page. |
| **`live` mode isn't implemented.** | Setting `MODE=live` fails on the first trade. | Planned. |
| **Fork mode hasn't been run end to end.** | The real swap path (approve → swap with minimum output) hasn't been exercised. | Planned: fork demo. |
| **Attack protection hasn't been demonstrated.** | The bait, sudden-price-jump and sandwich protections are unit-tested but haven't faced a real or simulated attack. | Planned: fork demo with a sandwich and a pump-bait. |
| **Chat depends on the free AI tier.** | The chat can be briefly unavailable; the agent skips trades while the AI is down. | Accepted for the prototype. |
| **The chat rate limit is per server instance.** | The limit of 6 questions per minute is approximate. | Accepted for the prototype. |
| **Website functions run in the US region** instead of Seoul. | Slightly higher latency. | Cosmetic; a hosting setting. |

## Limitations by design

- **No hedge.** Sentinel trades only on HSKSwap. Selling above the exchange price isn't locked-in profit; it only pays off if the gap closes. Some gaps last for weeks, such as bridged WBTC trading above BTC, possibly because of bridge or withdrawal costs. "Better than exchange price" in the console is an estimate, and "vs. just holding" is the honest measure of results.
- **The stop-loss needs a trusted price.** The stop-loss measures losses against the exchange reference price. If fewer than two exchanges can be trusted (common for HSK), it can't fire until a trusted price returns.
- **Small by design.** Safe trade sizes in these pools are tens of dollars. Sentinel's value is mainly in the trades it refuses.
- **Heuristic thresholds.** The checks are hand-set rules. They reduce manipulation risk; they don't eliminate it.
- **The record is self-reported.** The agent writes its own log. The hash chain proves entries weren't changed afterwards; it can't prove that nothing was left out. For trades, an enforced vault could close this gap (planned). Refusals will always be self-reported.
- **Mixed networks.** Decisions use HSK mainnet data but are recorded on HSK testnet.

## Handling keys

- Secrets live only in your local `.env`, which is ignored by git.
- Use a **throwaway wallet** for `DEPLOYER_PRIVATE_KEY`, holding only testnet HSK.
- Fork mode uses Anvil's well-known public test key. It only works against your local fork.
- The owner console binds to `127.0.0.1`. The public deployment includes only the read-only endpoints.

## Not financial advice

Sentinel is a research prototype built for the HSK Chain Horizon Hackathon. Nothing it shows or says is financial advice.

# 4. Using Sentinel

## The public website

https://sentinel-alpha-pink.vercel.app. No account or wallet is needed.

### Live

- **Top bar.** A live indicator shows the latest HSK mainnet block Sentinel read and how long ago.
- **Headline numbers.** Decisions recorded on-chain (with a link to verify on the explorer), how many were refusals, and how many were trades.
- **Market cards**, one per market:
  - **Status:** *Passes all checks* (green), *Refusing* (red) or *No opportunity* (grey).
  - **Verdict sentence:** what it would do and why.
  - **Price-gap meter:**
    - ◆ the HSKSwap price;
    - ● each trusted exchange;
    - ○ (red) an exchange excluded as untrusted;
    - the striped band is where a gap is too small to trade after fees.

    Hover over a marker for its exact price.
  - **Checks:** click any check to see its reason and numbers.
  - **Pool ↗:** the pool contract on the HSK mainnet explorer.
- **Stale-oracle notice.** Shown when HSK Chain's on-chain price feeds are out of date.
- **Latest decisions.** The five most recent on-chain entries.

### Decision record

- **Summary:** the number of entries, the latest chain hash, the active risk-policy hash, and the contract.
- **Filters:** *All / Trades / Refusals*, and by market.
- **Each entry:**
  - Trades: what was bought or sold, and at what price compared with the exchanges.
  - Refusals: the reasons.
  - Every entry has a link to its transaction on the HSK testnet explorer.

### How it works

The decision pipeline, the four threats Sentinel guards against, its honest limits, and the contract and pool addresses.

### Ask Sentinel

Click **Ask Sentinel** in the top bar. Pick a suggested question or type your own (up to 500 characters). Answers come from live data. The chat is read-only.

## The owner console

Available only when you run your own agent (see [Running your own agent](05-self-hosting.md)). Open `http://localhost:8787` and choose the **Console** tab.

### What you see

| Section | Contents |
|---|---|
| Header | Mode (paper / fork) and whether the agent is paused. **Run a cycle now** triggers an immediate decision cycle. |
| Portfolio | Value · vs. just holding · better than exchange price (estimate, not locked-in profit) · loss today against the limit |
| Holdings | Each asset's amount and value, and the average cost of units the agent bought |
| Limits | Max per trade, minimum edge, cooldown, daily loss limit, stop-loss, allowed markets |
| Recent decisions | The agent's own decisions, with the reason (failed check, risk limit or AI reason) and whether it was recorded on-chain |

### Talking to your agent

Ask questions or give instructions in plain language. Suggested prompts are shown under the chat.

**Questions:** *"How am I doing?"*, *"Why didn't you trade WHSK?"*, *"What are my limits?"*

**Instructions**

| Setting | Example | Allowed range |
|---|---|---|
| Max per trade | "Max $20 per trade" | $5 – $500 |
| Minimum edge | "Be pickier" | 0.05% – 5% |
| Cooldown | "Trade less often" | 60 s – 24 h |
| Daily loss limit | "Stop if I lose $5 today" | $1 – $200 |
| Stop-loss | "Stop-loss at 2%" | 0.5% – 20% |
| Allowed markets | "Only trade ETH and BTC" | WHSK/USDT, WETH/USDT, WBTC/USDT |
| Pause / resume | "Pause trading" / "Resume" | — |

Values outside the allowed range are clamped to the nearest bound.

### Confirmation rule

- **Safer changes apply at once.** Examples: a smaller order, a longer cooldown, fewer markets, pausing.
- **Riskier changes wait for you.** Examples: a bigger order, a lower minimum edge, a shorter cooldown, a higher loss limit or stop-loss, adding a market, resuming. Sentinel replies *"Not applied yet…"* and lists the change. Reply **confirm** to apply it.
- Each applied change commits the new risk-policy hash on HSK Chain, and the reply includes the transaction.

### Resetting the paper portfolio

The paper portfolio is stored in `data/state-paper.json`, and its decisions in `data/decisions-paper.jsonl`. To start fresh, stop the agent, move or delete both files, and start it again. The agent then rebuilds its starting portfolio: 300 USDT plus $100 each of WHSK, WETH and WBTC at current prices.

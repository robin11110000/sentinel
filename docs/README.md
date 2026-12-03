# Sentinel documentation

Sentinel is an AI trading agent for **HSKSwap** on **HSK Chain**. Every trade it makes has to pass market-integrity checks that the AI cannot override, and its trades and refusals are recorded on-chain in a tamper-evident log.

**Version:** 0.1 (hackathon prototype) · **Live site:** https://sentinel-alpha-pink.vercel.app · **Source:** https://github.com/robin11110000/sentinel

**Demo video:** https://youtu.be/8ryecU-BSEE · **For judges:** the [GitHub README](https://github.com/robin11110000/sentinel#for-judges-test-it-in-5-minutes) has a 5-minute test guide.

## Contents

| # | Document | Read it if you want to… |
|---|---|---|
| 1 | [Product overview](01-overview.md) | understand what Sentinel is, who it's for and why it exists |
| 2 | [Services](02-services.md) | see everything Sentinel offers today, and what's planned |
| 3 | [How Sentinel decides](03-how-it-works.md) | know exactly how a trade is approved or refused, with every threshold |
| 4 | [Using Sentinel](04-user-guide.md) | use the public site, or control your own agent from the console |
| 5 | [Running your own agent](05-self-hosting.md) | install, configure and run Sentinel yourself |
| 6 | [Public API](06-api.md) | read live verdicts and the decision record from your own code |
| 7 | [The on-chain record](07-onchain-record.md) | verify Sentinel's decisions independently |
| 8 | [Security, trust and limitations](08-security-and-limitations.md) | know what Sentinel does *not* guarantee, and its known issues |
| 9 | [Roadmap](09-roadmap.md) | see what's built, what's next, and where it's going |

## Status labels used in these docs

- **Available**: built, running and verified.
- **Built, not yet proven**: the code exists, but it hasn't been exercised end to end.
- **Planned**: not built yet.

## At a glance

| | |
|---|---|
| Markets | WHSK/USDT, WETH/USDT, WBTC/USDT (HSKSwap 0.3% pools) |
| Market data | HSK Chain mainnet (chain 177) and up to 5 centralized exchanges |
| Decision record | `SentinelLog` contract on HSK Chain testnet (chain 133) |
| AI model | Google Gemini (free tier), with automatic model fallback |
| Trading modes | Paper (available), Fork (built, not yet proven), Live (not implemented) |
| Default limits | $50 per trade, $100 per market, $10 daily loss, 5-minute cooldown, 3% stop-loss |

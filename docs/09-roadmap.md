# 9. Roadmap

From one careful agent to a safety check for every agent. Phases are ordered by dependency, not dated — only **Shipped** is built.

<ol class="road">
<li class="stop done"><div class="stop-node"><span class="stop-dot"></span></div><p class="stop-tag">Shipped</p><h3 class="stop-title"><span class="stop-ver">v0.1</span>Careful agent</h3><ul class="stop-items"><li>Integrity engine</li><li>Risk limits in code</li><li>AI: confirm or skip</li><li>Paper trading</li><li>On-chain record</li><li>Dashboard + chat</li><li>Integrity-check API</li><li>HSP connected (MCP)</li></ul></li>
<li class="stop now"><div class="stop-node"><span class="stop-dot"></span></div><p class="stop-tag">Next</p><h3 class="stop-title"><span class="stop-ver">v0.2</span>Prove it</h3><ul class="stop-items"><li>Attack demo on fork</li><li>No unrecorded trades</li><li>Published evidence</li><li>Verify page</li></ul></li>
<li class="stop "><div class="stop-node"><span class="stop-dot"></span></div><p class="stop-tag">Then</p><h3 class="stop-title"><span class="stop-ver">v0.3</span>Mainnet</h3><ul class="stop-items"><li>Log on mainnet</li><li>Live trading, small limits</li><li>Enforced vault</li></ul></li>
<li class="stop "><div class="stop-node"><span class="stop-dot"></span></div><p class="stop-tag">Later</p><h3 class="stop-title"><span class="stop-ver">v1</span>Integrity API</h3><ul class="stop-items"><li>Pay-per-check via HSP</li><li>Manipulation feed</li><li>Learned thresholds</li><li>More markets</li></ul></li>
</ol>

## What each step means

| Step | Why it's there |
|---|---|
| Attack demo on fork | Shows a sandwich and a pump-bait hurting a naive bot and being refused by Sentinel, on a copy of real HSK mainnet |
| No unrecorded trades | Fixes the [known issue](08-security-and-limitations.md#known-issues) where a fill can succeed while its log fails |
| Published evidence + verify page | Lets anyone recompute an entry's evidence fingerprint instead of trusting it |
| Log on mainnet | Puts the record on the same chain as the trades |
| Enforced vault | A contract that trades and records in one transaction, so an unrecorded trade is impossible |
| Pay-per-check via HSP | Any trading agent can ask "is this market honest right now?" before it trades, and pay per call |
| Manipulation feed | A public stream of bait swaps and price dislocations on HSKSwap |

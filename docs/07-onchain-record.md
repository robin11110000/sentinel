# 7. The on-chain record

## Deployment

| | |
|---|---|
| Contract | `SentinelLog` |
| Network | HSK Chain **testnet** (chain ID 133) |
| Address | [`0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09`](https://testnet-explorer.hsk.xyz/address/0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09) |
| Deployed at block | 36,531,854 |
| Source | [`contracts/src/SentinelLog.sol`](../contracts/src/SentinelLog.sol) |
| Holds funds | No |

The market data behind the decisions comes from HSK Chain **mainnet**. The record lives on testnet for this prototype.

## Interface

```solidity
// State
address public owner;        // can change the agent, the policy, pause
address public agent;        // the only address allowed to write decisions
bool    public paused;
bytes32 public policyHash;   // hash of the active risk policy
bytes32 public head;         // current hash-chain head
uint256 public count;        // number of decisions recorded

// Write (agent only)
function log(bytes32 market, uint8 action, uint32 flags, int256 amountIn,
             uint256 refPriceE8, uint256 poolPriceE8, bytes32 evidenceHash) returns (uint256 id);

// Owner only
function setPolicy(bytes32 policyHash);
function setAgent(address agent);
function setPaused(bool paused);
function transferOwnership(address owner);

// Events
event Decision(uint256 indexed id, bytes32 indexed market, uint8 action, uint32 flags,
               int256 amountIn, uint256 refPriceE8, uint256 poolPriceE8,
               bytes32 evidenceHash, bytes32 newHead);
event PolicyUpdated(bytes32 policyHash);
event AgentUpdated(address agent);
event Paused(bool paused);
event OwnershipTransferred(address owner);
```

## Fields

| Field | Encoding |
|---|---|
| `market` | The market name as bytes32, e.g. `"WBTC/USDT"` right-padded with zeros |
| `action` | See [Actions](#actions) |
| `flags` | Bitmask; see [Flags](#flags) |
| `amountIn` | Asset amount × 10¹⁸, positive for buys, negative for sells, 0 for refusals. This is normalized to 18 decimals regardless of the token's own decimals. |
| `refPriceE8` | Exchange reference price × 10⁸ (USDT per unit) |
| `poolPriceE8` | HSKSwap pool price × 10⁸ |
| `evidenceHash` | keccak256 of the decision's full evidence record (JSON) |

### Actions

| Value | Name | Meaning |
|---|---|---|
| 0 | `REFUSE` | An opportunity was seen and blocked by a check, a limit or the AI |
| 1 | `BUY` | Bought the asset from the pool |
| 2 | `SELL` | Sold the asset into the pool |
| 3 | `HOLD` | Nothing worth considering (not currently recorded) |
| 4 | `STOP` | Risk exit (stop-loss) |

### Flags

| Bit | Value | Name | Meaning |
|---|---|---|---|
| 0 | 1 | `TWAP_DEVIATION` | Price moved more than 1% from its 5-minute average |
| 1 | 2 | `LARGE_SWAP` | A price-moving swap hit the pool in the last ~5 minutes |
| 2 | 4 | `DEPTH` | Pool too thin for a safe trade |
| 3 | 8 | `NO_EDGE` | The gap doesn't survive fees, impact and buffer |
| 4 | 16 | `REF_UNRELIABLE` | Too few trusted exchange prices, or they disagree |
| 5 | 32 | `ORACLE_STALE` | An on-chain oracle is past its heartbeat (informational) |
| 6 | 64 | `RISK_LIMIT` | Blocked by the agent's own risk limits |
| 7 | 128 | `AI_SKIP` | The AI reviewer declined |

## The hash chain

Each `log` call updates the head:

```
head₀ = 0x00…00
headₙ = keccak256(abi.encode(headₙ₋₁, id, market, action, flags, amountIn,
                             refPriceE8, poolPriceE8, evidenceHash, policyHash))
```

`policyHash` is the contract's active policy at the moment of logging, so every entry is bound to the rules it was made under.

## How to verify the record yourself

1. Fetch every `Decision` and `PolicyUpdated` event from block 36,531,854 onward. The public RPC accepts ranges of up to about 5,000 blocks per request.
2. Order all events by block and log index. Track the active `policyHash` as you pass each `PolicyUpdated`.
3. Starting from `head = 0x00…00`, recompute `head` for each `Decision` using the formula above.
4. Check that:
   - each recomputed head equals that event's `newHead`;
   - the `id`s run 0, 1, 2, … with no gaps;
   - the final head equals the contract's `head()`, and the number of entries equals `count()`.

If any past entry had been altered, removed or reordered, steps 3–4 would fail.

**What verification does not show**
- That every decision was recorded. The agent chooses what to log; see [Security, trust and limitations](08-security-and-limitations.md).
- That the evidence behind an `evidenceHash` is what it claims. The evidence records aren't published yet, so a fingerprint can't be checked against its inputs. Planned.

## The risk policy hash

The policy hash is `keccak256` of the full policy (every threshold and limit) serialized as JSON with sorted keys. Sentinel calls `setPolicy` at start-up and after every owner change in the console, so a change in the rules is always visible on-chain as a `PolicyUpdated` event.

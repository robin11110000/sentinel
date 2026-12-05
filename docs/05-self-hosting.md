# 5. Running your own agent

## Requirements

| | |
|---|---|
| Node.js | 18 or newer (developed on 23) |
| A Google AI Studio key | Free tier. Keep billing off. Used for the AI review and both chats. |
| A throwaway wallet key | Optional. Only needed to write decisions to `SentinelLog` on HSK testnet. Fund it from the HSK testnet faucet. **Never use a wallet that holds real funds.** |
| Docker | Optional. Used for Foundry (contract tests) and Anvil (fork mode). |

## Install

```bash
git clone https://github.com/robin11110000/sentinel.git
cd sentinel
npm install
cp .env.example .env
```

## Configure (`.env`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | Yes | — | Google AI Studio key |
| `GEMINI_MODEL` | No | built-in fallback chain | Force one model. Run `npx tsx agent/scripts/probe-models.ts` to list the models your key can use. |
| `DEPLOYER_PRIVATE_KEY` | No | — | Throwaway key that writes to `SentinelLog`. Without it, nothing is recorded on-chain. |
| `SENTINEL_LOG_ADDRESS` | No | `0xFd1ae3B1…af09` | The `SentinelLog` contract to write to. |
| `MODE` | No | `paper` | `paper` or `fork`. |
| `HSK_MAINNET_RPC` | No | `https://mainnet.hsk.xyz` | Market data source |
| `HSK_TESTNET_RPC` | No | `https://testnet.hsk.xyz` | Where decisions are recorded |
| `FORK_RPC` | No | `http://127.0.0.1:8545` | Local Anvil fork (fork mode) |
| `INTERVAL_SEC` | No | `60` | Seconds between decision cycles |
| `PORT` | No | `8787` | Local website and console port |
| `ONCHAIN_LOG` | No | on | Set to `off` to disable on-chain recording |
| `SENTINEL_DATA_DIR` | No | `./data` | Where state and decision files are kept |

Your key is the agent's identity on the decision log. **To write to the public contract, the contract owner must set your address as the agent** (`setAgent`). Otherwise, deploy your own `SentinelLog` (below) and set `SENTINEL_LOG_ADDRESS`.

## Check the setup

```bash
npm run check:llm      # the AI key works and which model answered
npm run check:market   # one live snapshot of the pools, exchanges and oracles
npm test               # integrity engine tests (11)
npm run typecheck
```

## Run

```bash
npm run serve          # agent loop + website + owner console on http://localhost:8787
```

Other ways to run it:

```bash
npm run agent          # agent loop only, prints decisions to the terminal
npm run once           # a single decision cycle, then exit
```

The server binds to `127.0.0.1` only, so the console isn't reachable from other machines.

## Data files

| File | Contents |
|---|---|
| `data/state-<mode>.json` | Portfolio, holdings, cooldowns, daily loss, paused flag, owner overrides |
| `data/decisions-<mode>.jsonl` | One full evidence record per decision. Its fingerprint is what goes on-chain. |

The `data/` folder is ignored by git.

## Fork mode

Fork mode runs Sentinel against a local copy of HSK mainnet, using Anvil's default funded test account.

```bash
docker run --rm -p 8545:8545 ghcr.io/foundry-rs/foundry:stable \
  "anvil --fork-url https://mainnet.hsk.xyz --host 0.0.0.0"
MODE=fork npm run serve
```

The test account starts with HSK only. Fund it with USDT, WETH and WBTC on the fork before it trades.

## The contract

`contracts/src/SentinelLog.sol` (Solidity 0.8.24). The tests need no dependencies:

```bash
docker run --rm -v "$PWD/contracts:/work" -w /work ghcr.io/foundry-rs/foundry:stable "forge test -vv"
```

To deploy your own copy, pass the agent address and an initial policy hash to the constructor. The deploying wallet becomes the owner.

## Deploying the log to HSK mainnet

```bash
npm run deploy:mainnet            # dry run: shows the deployer, balance and estimated cost; sends nothing
npm run deploy:mainnet -- --yes   # deploys, writes deployments/hsk-mainnet.json, switches the agent to mainnet
```

The deploy costs about 537,800 gas (≈ 0.27 HSK at current gas prices). The script refuses to send unless the wallet covers the cost plus a buffer for the first log entries. Afterwards, run `npm run build:api`, commit and push.

## Deploying the website

The public site is static (`public/`) plus three read-only serverless functions (`api/`) that are pre-bundled and committed.

```bash
npm run build:api      # bundles server/vercel/*.ts into api/*.js
```

On Vercel, import the repository with the **Other** preset and set `GEMINI_API_KEY` in the project's environment variables. The owner endpoints are never bundled, so the console can't be reached on the public site.

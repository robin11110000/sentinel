import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, stringToHex, parseAbiItem, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hskTestnet, hskMainnet } from './chain.js';

export const sentinelLogAbi = parseAbi([
  'function log(bytes32 market,uint8 action,uint32 flags,int256 amountIn,uint256 refPriceE8,uint256 poolPriceE8,bytes32 evidenceHash) returns (uint256)',
  'function count() view returns (uint256)',
  'function head() view returns (bytes32)',
  'function policyHash() view returns (bytes32)',
  'function setPolicy(bytes32)',
]);
export const decisionEvent = parseAbiItem(
  'event Decision(uint256 indexed id,bytes32 indexed market,uint8 action,uint32 flags,int256 amountIn,uint256 refPriceE8,uint256 poolPriceE8,bytes32 evidenceHash,bytes32 newHead)',
);

export const ACTIONS = { REFUSE: 0, BUY: 1, SELL: 2, HOLD: 3, STOP: 4 } as const;
export const ACTION_NAMES = ['REFUSE', 'BUY', 'SELL', 'HOLD', 'STOP'] as const;

// Where SentinelLog lives. Testnet is the running deployment; mainnet is filled in by
// `npm run deploy:mainnet` (which also flips DEFAULT_LOG_NETWORK). LOG_NETWORK in .env overrides.
export const LOG_NETWORKS = {
  testnet: {
    label: 'HSK testnet',
    chain: hskTestnet,
    address: '0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09',
    deployBlock: 36531854n,
    explorer: 'https://testnet-explorer.hsk.xyz',
  },
  mainnet: {
    label: 'HSK mainnet',
    chain: hskMainnet,
    address: '', // MAINNET_LOG_ADDRESS
    deployBlock: 0n, // MAINNET_LOG_BLOCK
    explorer: 'https://hashkey.blockscout.com',
  },
} as const;
export type LogNetwork = keyof typeof LOG_NETWORKS;
const DEFAULT_LOG_NETWORK: LogNetwork = 'testnet'; // DEFAULT_LOG_NETWORK

export function logNet() {
  const want = (process.env.LOG_NETWORK ?? '').trim() as LogNetwork;
  // Optional per-network address overrides (self-hosters deploying their own log).
  const override = (n: LogNetwork) => (process.env[n === 'mainnet' ? 'SENTINEL_LOG_ADDRESS_MAINNET' : 'SENTINEL_LOG_ADDRESS'] ?? '').trim();
  let name: LogNetwork = want in LOG_NETWORKS ? want : DEFAULT_LOG_NETWORK;
  if (!LOG_NETWORKS[name].address && !override(name)) name = 'testnet'; // mainnet not deployed yet
  const n = LOG_NETWORKS[name];
  return { name, ...n, address: (override(name) || n.address) as Address };
}
export const logAddress = () => logNet().address;
export const LOG_DEPLOY_BLOCK = logNet().deployBlock;

const e8 = (x: number | null | undefined) => BigInt(Math.round((x ?? 0) * 1e8));
export const marketId = (m: string) => stringToHex(m, { size: 32 });

/** keccak256 of the canonical evidence JSON — this is what gets committed on-chain. */
export function evidenceHash(evidence: unknown): `0x${string}` {
  return keccak256(toHex(JSON.stringify(evidence, (_, v) => (typeof v === 'bigint' ? v.toString() : v))));
}

function writer() {
  let pk = (process.env.DEPLOYER_PRIVATE_KEY ?? '').trim();
  if (!pk) return null;
  if (!pk.startsWith('0x')) pk = '0x' + pk;
  const account = privateKeyToAccount(pk as `0x${string}`);
  const { chain } = logNet();
  return {
    pc: createPublicClient({ chain, transport: http() }),
    wc: createWalletClient({ chain, account, transport: http() }),
    account,
  };
}

/** Writes one decision to SentinelLog. Returns the tx hash, or null if logging is disabled or gas is too low. */
export async function logDecision(d: {
  market: string;
  action: number;
  flags: number;
  baseDeltaUnits: number; // + bought, − sold (human units)
  refPrice: number | null;
  poolPrice: number | null;
  evidenceHash: `0x${string}`;
}): Promise<`0x${string}` | null> {
  if (process.env.ONCHAIN_LOG === 'off') return null;
  const w = writer();
  if (!w) return null;
  // Never let a drained wallet break the agent: below the floor, skip the write (decision is still kept locally).
  const floor = BigInt(Math.round(Number(process.env.LOG_MIN_BALANCE ?? '0.1') * 1e18));
  if ((await w.pc.getBalance({ address: w.account.address })) < floor) {
    console.warn(`[log] ${logNet().label} gas balance below floor; decision not written on-chain`);
    return null;
  }
  const hash = await w.wc.writeContract({
    address: logAddress(),
    abi: sentinelLogAbi,
    functionName: 'log',
    args: [marketId(d.market), d.action, d.flags, BigInt(Math.round(d.baseDeltaUnits * 1e18)), e8(d.refPrice), e8(d.poolPrice), d.evidenceHash],
  });
  await w.pc.waitForTransactionReceipt({ hash, timeout: 60_000 });
  return hash;
}

export async function setOnchainPolicy(h: `0x${string}`) {
  const w = writer();
  if (!w) throw new Error('DEPLOYER_PRIVATE_KEY not set');
  const current = await w.pc.readContract({ address: logAddress(), abi: sentinelLogAbi, functionName: 'policyHash' });
  if (current === h) return null;
  const hash = await w.wc.writeContract({ address: logAddress(), abi: sentinelLogAbi, functionName: 'setPolicy', args: [h] });
  await w.pc.waitForTransactionReceipt({ hash });
  return hash;
}

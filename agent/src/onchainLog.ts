import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, stringToHex, parseAbiItem, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hskTestnet } from './chain.js';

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
export const LOG_DEPLOY_BLOCK = 36531854n; // SentinelLog deployment block on HSK testnet

export const logAddress = () => (process.env.SENTINEL_LOG_ADDRESS || '0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09') as Address;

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
  return {
    pc: createPublicClient({ chain: hskTestnet, transport: http() }),
    wc: createWalletClient({ chain: hskTestnet, account, transport: http() }),
    account,
  };
}

/** Writes one decision to SentinelLog on HSK testnet. Returns the tx hash, or null if logging is disabled. */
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

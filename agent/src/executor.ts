import { parseAbi, parseUnits, formatUnits, type PublicClient, type WalletClient, type Address } from 'viem';
import { HSK } from './config.js';

const quoterAbi = parseAbi([
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)',
]);
const routerAbi = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
]);
const erc20Abi = parseAbi([
  'function decimals() view returns (uint8)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
]);

const FEE = 3000; // all Sentinel pools are 0.3%
const USDT = HSK.tokens.USDT as Address;
const decCache = new Map<string, number>();
async function decimals(c: PublicClient, t: Address) {
  const k = t.toLowerCase();
  if (!decCache.has(k)) decCache.set(k, await c.readContract({ address: t, abi: erc20Abi, functionName: 'decimals' }));
  return decCache.get(k)!;
}

export interface Quote {
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  amountOut: bigint;
  minOut: bigint;
  baseUnits: number; // base asset amount traded (human units)
  usdtAmount: number; // USDT side (human units)
  execPrice: number; // USDT per base
}

/** Real on-chain quote from HSKSwap QuoterV2 (eth_call — costs nothing, moves nothing). */
export async function quote(c: PublicClient, base: Address, side: 'BUY' | 'SELL', sizeUsd: number, refPrice: number, maxSlippagePct: number): Promise<Quote> {
  const dBase = await decimals(c, base);
  const dUsdt = await decimals(c, USDT);
  const tokenIn = side === 'BUY' ? USDT : base;
  const tokenOut = side === 'BUY' ? base : USDT;
  const amountIn = side === 'BUY' ? parseUnits(sizeUsd.toFixed(dUsdt), dUsdt) : parseUnits((sizeUsd / refPrice).toFixed(Math.min(dBase, 12)), dBase);
  const { result } = await c.simulateContract({
    address: HSK.hskswap.quoterV2 as Address,
    abi: quoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ tokenIn, tokenOut, amountIn, fee: FEE, sqrtPriceLimitX96: 0n }],
  });
  const amountOut = result[0];
  const minOut = (amountOut * BigInt(Math.round((100 - maxSlippagePct) * 100))) / 10000n;
  const baseUnits = Number(formatUnits(side === 'BUY' ? amountOut : amountIn, dBase));
  const usdtAmount = Number(formatUnits(side === 'BUY' ? amountIn : amountOut, dUsdt));
  return { tokenIn, tokenOut, amountIn, amountOut, minOut, baseUnits, usdtAmount, execPrice: usdtAmount / baseUnits };
}

/**
 * Executes the swap on HSKSwap SwapRouter02 with a strict minimum output (anti-sandwich).
 * Used in fork mode (and live mode). If someone moved the price against us, the tx reverts instead of filling badly.
 */
export async function swap(pc: PublicClient, wc: WalletClient, q: Quote): Promise<{ hash: `0x${string}`; amountOut: bigint }> {
  const account = wc.account!;
  const router = HSK.hskswap.swapRouter02 as Address;
  const allowance = await pc.readContract({ address: q.tokenIn, abi: erc20Abi, functionName: 'allowance', args: [account.address, router] });
  if (allowance < q.amountIn) {
    const h = await wc.writeContract({ chain: wc.chain, account, address: q.tokenIn, abi: erc20Abi, functionName: 'approve', args: [router, 2n ** 256n - 1n] });
    await pc.waitForTransactionReceipt({ hash: h });
  }
  const params = { tokenIn: q.tokenIn, tokenOut: q.tokenOut, fee: FEE, recipient: account.address, amountIn: q.amountIn, amountOutMinimum: q.minOut, sqrtPriceLimitX96: 0n };
  const { result } = await pc.simulateContract({ account, address: router, abi: routerAbi, functionName: 'exactInputSingle', args: [params] });
  const hash = await wc.writeContract({ chain: wc.chain, account, address: router, abi: routerAbi, functionName: 'exactInputSingle', args: [params] });
  const rc = await pc.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`swap reverted: ${hash}`);
  return { hash, amountOut: result };
}

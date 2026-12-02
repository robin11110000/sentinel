import 'dotenv/config';

function opt(name: string, fallback = ''): string {
  return (process.env[name] ?? '').trim() || fallback;
}

export function required(name: string): string {
  const v = opt(name);
  if (!v) throw new Error(`Missing ${name} in .env (copy .env.example to .env and fill it in)`);
  return v;
}

export const config = {
  geminiModel: opt('GEMINI_MODEL'),
  rpc: {
    mainnet: opt('HSK_MAINNET_RPC', 'https://mainnet.hsk.xyz'),
    testnet: opt('HSK_TESTNET_RPC', 'https://testnet.hsk.xyz'),
    fork: opt('FORK_RPC', 'http://127.0.0.1:8545'),
  },
  mode: opt('MODE', 'paper') as 'paper' | 'fork' | 'live',
};

// HSK Chain mainnet (177) — addresses verified on-chain 2026-12-03
export const HSK = {
  chainId: 177,
  tokens: {
    WHSK: '0xB210D2120d57b758EE163cFfb43e73728c471Cf1',
    USDT: '0xF1B50eD67A9e2CC94Ad3c477779E2d4cBfFf9029',
    WETH: '0xefd4bC9afD210517803f293ABABd701CaeeCdfd0',
    WBTC: '0x6119ca49a79f5825c8b345f8d7ac36b272565b14',
  },
  hskswap: {
    factory: '0x972cA9D1662F5e029cD18327D29026532E84c742',
    swapRouter02: '0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3',
    quoterV2: '0x1095A23A4812185344D9abd5143191D8a3A7E36f',
  },
  // 0.3% fee pools with 240-slot observation history (TWAP-capable)
  pools: {
    'WHSK/USDT': '0x4ff515761864e7838B0AdB8b5b2B8B7A068905dC',
    'WETH/USDT': '0xb92b79ed6b370D5cFee2E14B1D0983C258304C16',
    'WBTC/USDT': '0xd9EA2cE468957Ba49cCC38C4758Ed6ecD561449A',
  },
  // On-chain oracles — read only with a freshness check (observed stale on 2026-12-03)
  oracles: {
    aproHskUsd: '0x86CE42c1b714149Dc3A7b17169EF67b5F78A224b',
    aproBtcUsd: '0x204ED500ab56A2E19B051561258E3A45c850360F',
    supraStorage: '0x58e158c74DF7Ad6396C0dcbadc4878faC9e93d57',
  },
} as const;

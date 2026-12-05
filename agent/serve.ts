// Local Sentinel: runs the agent loop AND serves the dashboard with owner controls on http://localhost:8787
// (bound to localhost only — the owner console is never exposed to the internet).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { marketClient, hskFork } from './src/chain.js';
import { config } from './src/config.js';
import { Sentinel } from './src/agent.js';
import { policyHash } from './src/policy.js';
import { setOnchainPolicy } from './src/onchainLog.js';
import { snapshotHandler, historyHandler, publicChatHandler, checkHandler, sendJson } from '../server/handlers.js';
import { ownerChatHandler, ownerStateHandler } from '../server/owner.js';
import { stressHandler } from '../server/stress.js';

const PORT = Number(process.env.PORT ?? 8787);
const INTERVAL = Number(process.env.INTERVAL_SEC ?? 60);
const ANVIL_DEV_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // local fork only
const wc = config.mode === 'fork' ? createWalletClient({ chain: hskFork, account: privateKeyToAccount(ANVIL_DEV_KEY), transport: http() }) : undefined;

const agent = new Sentinel(marketClient(), wc);
await agent.init();
setOnchainPolicy(policyHash(agent.effective)).catch(() => {});

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const recs = await agent.cycle();
    console.log(`[${new Date().toLocaleTimeString()}] ${recs.map((r) => `${r.market}:${r.action}`).join('  ')}`);
  } catch (e) {
    console.error('cycle error:', (e as Error).message);
  } finally {
    running = false;
  }
}

const PUBLIC = join(process.cwd(), 'public');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const p = url.pathname;
  if (p === '/api/snapshot') return snapshotHandler(req, res);
  if (p === '/api/history') return historyHandler(req, res);
  if (p === '/api/chat') return publicChatHandler(req, res);
  if (p === '/api/check') return checkHandler(req, res);
  if (p === '/api/stress') return stressHandler(req, res);
  if (p === '/api/owner/state') return ownerStateHandler(agent, req, res);
  if (p === '/api/owner/chat' && req.method === 'POST') return ownerChatHandler(agent, req, res);
  if (p === '/api/owner/run' && req.method === 'POST') {
    await tick();
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/owner/reset' && req.method === 'POST') {
    // Custom header = browsers must preflight it, which this server never approves → other sites can't trigger a reset.
    if (req.headers['x-sentinel-owner'] !== '1') return sendJson(res, 403, { error: 'forbidden' });
    if (running) return sendJson(res, 409, { error: 'A cycle is running — try again in a few seconds.' });
    running = true;
    try {
      const r = await agent.resetPaper();
      console.log(`[${new Date().toLocaleTimeString()}] paper portfolio reset (archived ${r.archived})`);
      return sendJson(res, 200, { ok: true, ...r });
    } catch (e) {
      return sendJson(res, 400, { error: (e as Error).message });
    } finally {
      running = false;
    }
  }
  const file = normalize(join(PUBLIC, p === '/' ? 'index.html' : p));
  if (!file.startsWith(PUBLIC)) return sendJson(res, 403, { error: 'forbidden' });
  try {
    const body = await readFile(file);
    res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream');
    res.end(body);
  } catch {
    sendJson(res, 404, { error: 'not found' });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Sentinel (${config.mode}) — dashboard + owner console: http://localhost:${PORT}`));

await tick();
setInterval(tick, INTERVAL * 1000);

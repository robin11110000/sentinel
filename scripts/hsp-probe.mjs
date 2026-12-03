// HSP QA probe: run once our IP is allowlisted (✅ in the organisers' sheet).
//   npm run hsp:probe
// 1) GET /health   2) MCP handshake (initialize → tools/list) on likely endpoint paths.
// Prints what HSP's MCP server offers so we can build against the real tools. Sends no payments.
const BASE = process.env.HSP_MCP_URL ?? 'https://mcp-qa.hashkeymerchant.com';
const PATHS = (process.env.HSP_MCP_PATH ?? '/,/mcp').split(',');
const T = 15_000;

async function get(path) {
  const r = await fetch(BASE + path, { signal: AbortSignal.timeout(T) });
  return { status: r.status, body: (await r.text()).slice(0, 600) };
}

// MCP "streamable HTTP": JSON-RPC over POST; replies may be JSON or an SSE stream.
async function rpc(path, body, session) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (session) headers['mcp-session-id'] = session;
  const r = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(T) });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    const line = text.split('\n').reverse().find((l) => l.startsWith('data:'));
    if (line) try { data = JSON.parse(line.slice(5)); } catch {}
  }
  return { status: r.status, session: r.headers.get('mcp-session-id') ?? session, data, raw: text.slice(0, 400) };
}

async function main() {
const health = await get('/health').catch((e) => ({ status: 'ERR', body: e.message }));
console.log(`GET ${BASE}/health → ${health.status}\n${health.body}\n`);
if (health.status === 403) {
  console.log('403 = not allowlisted yet (Cloudflare). Wait for the ✅ in the sheet, then run this again.');
  process.exitCode = 1;
  return;
}

for (const path of PATHS) {
  const init = await rpc(path, {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'sentinel-probe', version: '0.1' } },
  }).catch((e) => ({ status: 'ERR', raw: e.message }));
  console.log(`POST ${path} initialize → ${init.status}`);
  if (!init.data?.result) { console.log(`  ${init.raw}\n`); continue; }
  console.log(`  server: ${JSON.stringify(init.data.result.serverInfo)}  protocol: ${init.data.result.protocolVersion}`);
  await rpc(path, { jsonrpc: '2.0', method: 'notifications/initialized' }, init.session).catch(() => {});
  const tools = await rpc(path, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session);
  const list = tools.data?.result?.tools ?? [];
  console.log(`  ${list.length} tools:`);
  for (const t of list) {
    console.log(`\n  • ${t.name}\n    ${(t.description ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);
    console.log(`    input: ${JSON.stringify(t.inputSchema?.properties ?? {}).slice(0, 400)}`);
  }
  return;
}
console.log('No MCP endpoint answered. Set HSP_MCP_PATH to the right path once we know it.');
process.exitCode = 1;
}
await main();

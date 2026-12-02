// Sentinel dashboard — vanilla JS, no build step.
const $ = (s) => document.querySelector(s);
const FLAG_NAMES = ['TWAP_DEVIATION', 'LARGE_SWAP', 'DEPTH', 'NO_EDGE', 'REF_UNRELIABLE', 'ORACLE_STALE', 'RISK_LIMIT', 'AI_SKIP'];
const TESTNET_TX = 'https://testnet-explorer.hsk.xyz/tx/';
const MAINNET_ADDR = 'https://hashkey.blockscout.com/address/';

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}
const fmt = (x, sig = 6) => (x == null || !isFinite(x) ? '—' : Number(x).toPrecision(sig));
const usd = (x) => (x == null ? '—' : '$' + Number(x).toLocaleString('en-US', { maximumFractionDigits: Math.abs(x) < 100 ? 2 : 0 }));
const pct = (x) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(2) + '%');
const ago = (ts) => {
  if (!ts) return '—';
  const s = Math.round(Date.now() / 1000 - ts);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : new Date(ts * 1000).toLocaleDateString();
};
const flagsOf = (f) => FLAG_NAMES.filter((_, i) => f & (1 << i));
const CHECK_LABELS = {
  REF_UNRELIABLE: 'Price sources agree',
  TWAP_DEVIATION: 'Price stable vs its TWAP',
  LARGE_SWAP: 'No bait swaps',
  ORACLE_STALE: 'On-chain oracles',
  NO_EDGE: 'Edge after fees & impact',
  DEPTH: 'Pool depth',
};

async function getJson(url, opts) {
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

// ---------- Live verdicts ----------
function renderMarket(m) {
  const v = m.verdict;
  const kind = v.approved ? 'approved' : v.summary.startsWith('HOLD') ? 'hold' : 'refused';
  const label = v.approved ? 'WOULD TRADE' : kind === 'hold' ? 'HOLD' : 'REFUSED';
  const gap = m.ref.price ? ((m.spot - m.ref.price) / m.ref.price) * 100 : null;
  const twapDev = m.twap['300'] ? ((m.spot - m.twap['300']) / m.twap['300']) * 100 : null;
  return el('article', { class: 'card' },
    el('div', { class: 'm-head' },
      el('a', { class: 'm-name', href: MAINNET_ADDR + m.pool, target: '_blank', rel: 'noopener', text: m.market }),
      el('span', { class: `pill ${kind}`, text: label })),
    el('p', { class: 'summary', text: v.summary }),
    el('div', { class: 'stats' },
      stat('Pool price', fmt(m.spot)),
      stat('Exchanges (median)', m.ref.price ? fmt(m.ref.price) : 'unreliable'),
      stat('Pool vs exchanges', pct(gap), gap != null && Math.abs(gap) > 0.5 ? 'gap-pos' : ''),
      stat('Spot vs 5-min TWAP', pct(twapDev)),
      stat('Moves 1% with', usd(m.depth1pctUsd)),
      stat('Swaps last 5 min', String(m.recentSwaps))),
    el('ul', { class: 'checks' }, v.checks.map((c) => {
      const cls = c.passed ? 'pass' : c.blocking ? 'fail' : 'warn';
      return el('li', { class: cls }, el('span', { class: 'ic', text: c.passed ? '✓' : c.blocking ? '✗' : '!' }), el('div', {}, el('span', { class: 'name', text: CHECK_LABELS[c.name] || c.name }), c.reason));
    })),
    el('details', { class: 'sources' }, el('summary', { text: `Price sources (${m.ref.usableCount} trusted)` }),
      m.ref.sources.map((s) => el('div', {}, el('span', { class: s.usable ? '' : 'x', text: (s.usable ? '✓ ' : '✗ ') + s.source }), el('span', { text: s.usable ? fmt(s.price) : s.note || 'excluded' })))));
}
function stat(label, value, cls = '') {
  return el('div', { class: 'stat' }, el('span', { text: label }), el('b', { class: cls, text: value }));
}

async function loadSnapshot() {
  try {
    const s = await getJson('/api/snapshot');
    $('#markets').replaceChildren(...s.markets.map(renderMarket));
    $('#oracles').replaceChildren(
      el('strong', { text: 'On-chain oracles:' }),
      ...s.oracles.map((o) => el('span', { class: o.fresh ? 'fresh' : 'stale', text: `${o.fresh ? '✓' : '⚠'} ${o.name} ${o.ageSec != null ? (o.ageSec / 3600).toFixed(1) + 'h old' : 'unreadable'}` })),
      el('span', { class: 'muted', text: 'Stale oracles are reported, never trusted — exchanges are the reference.' }));
    $('#block').textContent = `HSK mainnet · block ${Number(s.block).toLocaleString()}`;
    $('#live-dot').className = 'dot ok';
    $('#updated').textContent = `updated ${new Date(s.at).toLocaleTimeString()} · policy ${s.policyHash.slice(0, 10)}…`;
  } catch (e) {
    $('#live-dot').className = 'dot err';
    $('#updated').textContent = 'live data unavailable: ' + e.message;
  }
}

// ---------- On-chain log ----------
async function loadHistory() {
  try {
    const h = await getJson('/api/history');
    $('#contract-link').href = h.explorer;
    $('#contract-link').textContent = `SentinelLog ${h.contract.slice(0, 8)}… ↗`;
    $('#chain-meta').textContent = `${h.count} decisions recorded on HSK testnet · chain head ${h.head} · active policy ${h.policyHash.slice(0, 18)}…`;
    $('#log-body').replaceChildren(...h.decisions.map((d) => {
      const fl = flagsOf(d.flags);
      const trade = d.action === 'BUY' || d.action === 'SELL' || d.action === 'STOP';
      const why = trade
        ? `${d.action === 'BUY' ? 'bought' : 'sold'} ${Math.abs(d.baseDelta).toPrecision(4)} ${d.market.split('/')[0]}`
        : null;
      return el('tr', {},
        el('td', { class: 'mono', text: String(d.id) }),
        el('td', { text: ago(d.ts) }),
        el('td', { text: d.market }),
        el('td', {}, el('span', { class: `act ${d.action}`, text: d.action })),
        el('td', {}, why ? why : el('div', { class: 'flags' }, fl.length ? fl.map((f) => el('span', { class: 'flag', text: f })) : '—')),
        el('td', { class: 'mono', text: `${fmt(d.price, 5)} / ${fmt(d.refPrice, 5)}` }),
        el('td', {}, el('a', { href: TESTNET_TX + d.tx, target: '_blank', rel: 'noopener', text: d.tx.slice(0, 8) + '…' })));
    }));
  } catch (e) {
    $('#chain-meta').textContent = 'Could not load on-chain log: ' + e.message;
  }
}

// ---------- Chat ----------
function wireChat(formSel, inputSel, logSel, endpoint, onReply) {
  const form = $(formSel);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = $(inputSel);
    const message = input.value.trim();
    if (!message) return;
    const log = $(logSel);
    log.append(el('div', { class: 'msg me', text: message }));
    input.value = '';
    const btn = form.querySelector('button');
    btn.disabled = true;
    const thinking = el('div', { class: 'msg bot', text: 'Thinking…' });
    log.append(thinking);
    log.scrollTop = log.scrollHeight;
    try {
      const r = await getJson(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }) });
      thinking.textContent = r.reply || '(no reply)';
      onReply?.(r);
    } catch (e) {
      thinking.className = 'msg err';
      thinking.textContent = e.message;
    } finally {
      btn.disabled = false;
      log.scrollTop = log.scrollHeight;
    }
  });
}

// ---------- Owner console (only when running locally with the agent) ----------
function renderPortfolio(st) {
  const p = st.portfolio;
  const pol = st.policy;
  $('#portfolio').replaceChildren(
    el('h3', {}, 'Portfolio ', el('span', { class: 'muted', text: `(${st.mode} mode${p.paused ? ' · PAUSED' : ''})` })),
    el('div', { class: 'pf-top' },
      stat('Value', usd(p.valueUsd)),
      stat('Edge captured', usd(p.edgeCapturedUsd), p.edgeCapturedUsd >= 0 ? 'fresh' : 'stale'),
      stat('vs just holding', usd(p.vsHoldUsd)),
      stat('Loss today', usd(p.realizedLossToday))),
    el('table', { class: 'pf-rows' },
      el('tr', {}, el('th', { text: 'Asset' }), el('th', { text: 'Holding' }), el('th', { text: 'Value' }), el('th', { text: 'Bought by Sentinel' })),
      el('tr', {}, el('td', { text: 'USDT' }), el('td', { text: p.usdt.toFixed(2) }), el('td', { text: usd(p.usdt) }), el('td', { text: '—' })),
      p.rows.map((r) => el('tr', {}, el('td', { text: r.market.split('/')[0] }), el('td', { text: fmt(r.base, 5) }), el('td', { text: usd(r.valueUsd) }), el('td', { text: r.acquired ? `${fmt(r.acquired, 4)} @ ${fmt(r.avgCost, 6)}` : '—' })))),
    el('div', { class: 'settings' },
      el('span', { text: `max order ${usd(pol.maxOrderUsd)}` }),
      el('span', { text: `min edge ${pol.minNetEdgePct}%` }),
      el('span', { text: `cooldown ${pol.cooldownSec}s` }),
      el('span', { text: `daily loss limit ${usd(pol.dailyLossLimitUsd)}` }),
      el('span', { text: `stop-loss ${pol.stopLossPct}%` }),
      el('span', { text: `markets: ${pol.allowedMarkets.join(', ')}` })));
}

async function loadOwner() {
  try {
    const st = await getJson('/api/owner/state');
    $('#owner').hidden = false;
    $('#mode-chip').textContent = 'Owner console (local)';
    $('#mode-chip').classList.add('owner');
    renderPortfolio(st);
    return true;
  } catch {
    return false;
  }
}

wireChat('#chat-form', '#chat-input', '#chat-log', '/api/chat');
wireChat('#owner-form', '#owner-input', '#owner-log', '/api/owner/chat', () => setTimeout(loadOwner, 300));
$('#run-now').addEventListener('click', async (ev) => {
  ev.target.disabled = true;
  ev.target.textContent = 'Running…';
  try {
    await getJson('/api/owner/run', { method: 'POST' });
    await Promise.all([loadOwner(), loadHistory(), loadSnapshot()]);
  } finally {
    ev.target.disabled = false;
    ev.target.textContent = 'Run a cycle now';
  }
});

loadSnapshot();
loadHistory();
loadOwner().then((isOwner) => {
  if (isOwner) setInterval(loadOwner, 15000);
});
setInterval(loadSnapshot, 30000);
setInterval(loadHistory, 45000);

// Sentinel web app — vanilla JS, no build step.
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const TESTNET = 'https://testnet-explorer.hsk.xyz';
const MAINNET = 'https://hashkey.blockscout.com';
let LOG_EXPLORER = TESTNET; // updated from /api/history (testnet now; mainnet once deployed)
const FLAG_NAMES = ['TWAP_DEVIATION', 'LARGE_SWAP', 'DEPTH', 'NO_EDGE', 'REF_UNRELIABLE', 'ORACLE_STALE', 'RISK_LIMIT', 'AI_SKIP'];
const FLAG_TEXT = {
  TWAP_DEVIATION: 'price jumped',
  LARGE_SWAP: 'large swap just hit the pool',
  DEPTH: 'pool too thin',
  NO_EDGE: 'gap too small after fees',
  REF_UNRELIABLE: 'exchange prices unreliable',
  ORACLE_STALE: 'stale oracle',
  RISK_LIMIT: 'own risk limit reached',
  AI_SKIP: 'AI reviewer skipped',
};
const CHECKS = [
  ['REF_UNRELIABLE', 'Exchange prices agree'],
  ['TWAP_DEVIATION', 'Price is stable'],
  ['LARGE_SWAP', 'No bait swaps'],
  ['NO_EDGE', 'Worth it after fees'],
  ['DEPTH', 'Pool deep enough'],
];
const REFUSE_HEADLINE = {
  REF_UNRELIABLE: "Refusing — exchange prices can't be trusted",
  TWAP_DEVIATION: 'Refusing — the price just jumped',
  LARGE_SWAP: 'Refusing — a large swap just hit the pool',
  NO_EDGE: "Refusing — the gap doesn't survive fees",
  DEPTH: 'Refusing — pool too thin for a safe trade',
};
const TOKEN_GLYPH = { HSK: 'H', ETH: 'Ξ', BTC: '₿', USDT: '₮' };
const ADDRESSES = [
  ['SentinelLog (HSK testnet)', '0xFd1ae3B13dd52aAB851563d93E7f5333AF76af09', TESTNET],
  ['HSKSwap SwapRouter02', '0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3', MAINNET],
  ['HSKSwap QuoterV2', '0x1095A23A4812185344D9abd5143191D8a3A7E36f', MAINNET],
  ['WHSK/USDT pool', '0x4ff515761864e7838B0AdB8b5b2B8B7A068905dC', MAINNET],
  ['WETH/USDT pool', '0xb92b79ed6b370D5cFee2E14B1D0983C258304C16', MAINNET],
  ['WBTC/USDT pool', '0xd9EA2cE468957Ba49cCC38C4758Ed6ecD561449A', MAINNET],
];
const ICONS = {
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M7 17 17 7M9 7h8v8"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 9v8H9"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.4 2.9 8.3 7 9.5 4.1-1.2 7-5.1 7-9.5V6z"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M9 6v12M15 6v12"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17.5v.5"/></svg>',
};

// ---------- helpers ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v; // only ever used with the constant ICONS above
    else if (k === 'style') n.style.cssText = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}
const icon = (name, cls = '') => el('span', { class: cls, html: ICONS[name], 'aria-hidden': 'true' });
function price(x) {
  if (x == null || !isFinite(x)) return '—';
  if (x >= 10000) return x.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (x >= 1) return x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return Number(x.toPrecision(4)).toString();
}
const usd = (x, d) => (x == null || !isFinite(x) ? '—' : (x < 0 ? '−$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d ?? (Math.abs(x) < 1000 ? 2 : 0), maximumFractionDigits: d ?? (Math.abs(x) < 1000 ? 2 : 0) }));
const pct = (x, d = 2) => (x == null || !isFinite(x) ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d) + '%');
const amount = (x) => (x == null ? '—' : x === 0 ? '0' : Math.abs(x) >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 0 }) : Number(x.toPrecision(4)).toString());
const short = (h, a = 6, b = 4) => (h ? `${h.slice(0, a)}…${h.slice(-b)}` : '—');
function ago(sec) {
  if (sec == null) return '—';
  const s = Math.max(0, Math.round(Date.now() / 1000 - sec));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
function age(sec) {
  if (sec == null) return 'unknown age';
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  if (sec < 48 * 3600) return `${(sec / 3600).toFixed(sec < 36000 ? 1 : 0)} h`;
  return `${Math.round(sec / 86400)} days`;
}
const flagsOf = (f) => FLAG_NAMES.filter((_, i) => f & (1 << i));
async function getJson(url, opts) {
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

// ---------- state ----------
const S = { snap: null, snapAt: 0, hist: null, owner: null, isOwner: false, filter: 'all', market: '' };

// ---------- router ----------
const VIEWS = ['live', 'bait', 'record', 'how', 'roadmap', 'console'];
function route() {
  let v = location.hash.replace('#', '') || 'live';
  if (!VIEWS.includes(v) || (v === 'console' && !S.isOwner)) v = 'live';
  for (const name of VIEWS) $(`#view-${name}`).hidden = name !== v;
  $$('.tabs a').forEach((a) => (a.dataset.view === v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  window.scrollTo({ top: 0 });
  if (v === 'bait' && !S.bait) loadBait();
}
window.addEventListener('hashchange', route);

// ---------- live markets ----------
function marketStatus(m) {
  const v = m.verdict;
  if (v.approved) return { kind: 'ok', label: 'Passes all checks' };
  if (/^HOLD/.test(v.summary)) return { kind: 'idle', label: 'No opportunity' };
  return { kind: 'bad', label: 'Refusing' };
}
function marketHeadline(m) {
  const v = m.verdict;
  const c = v.candidate;
  const asset = m.market.split('/')[0];
  if (v.approved && c) {
    return {
      head: `Would ${c.side === 'SELL' ? 'sell' : 'buy'} ${usd(c.sizeUsd, 0)} of ${asset}`,
      detail: `HSKSwap is ${pct(Math.abs(c.gapPct)).replace('+', '')} ${c.gapPct > 0 ? 'above' : 'below'} the exchanges — ${pct(c.expectedNetEdgePct)} left after the fee and its own price impact.`,
    };
  }
  const failed = v.checks.find((k) => k.blocking && !k.passed);
  if (failed && REFUSE_HEADLINE[failed.name]) return { head: REFUSE_HEADLINE[failed.name], detail: failed.reason };
  return { head: 'Nothing worth trading', detail: v.summary };
}

function meter(m, policy, kind) {
  const srcs = m.ref.sources.filter((s) => s.price);
  const sorted = srcs.map((s) => s.price).sort((a, b) => a - b);
  const center = m.ref.price ?? sorted[Math.floor(sorted.length / 2)] ?? m.spot;
  const dev = (x) => ((x - center) / center) * 100;
  const zone = (policy?.poolFeePct ?? 0.3) + (policy?.safetyBufferPct ?? 0.2) + (policy?.minNetEdgePct ?? 0.15);
  const R = Math.max(1, Math.abs(dev(m.spot)) * 1.25, ...srcs.map((s) => Math.abs(dev(s.price)) * 1.25), zone * 1.6);
  const pos = (d) => Math.min(97, Math.max(3, 50 + (d / R) * 50));
  const gap = dev(m.spot);
  const track = el('div', { class: 'meter-track', role: 'img', 'aria-label': `HSKSwap price ${pct(gap)} versus the exchange price` },
    el('div', { class: 'meter-zone', style: `left:${pos(-zone)}%;width:${pos(zone) - pos(-zone)}%`, title: `Within ±${zone.toFixed(2)}%: not worth trading after fees` }),
    el('div', { class: 'meter-center', style: 'left:50%' }),
    srcs.map((s) => el('div', { class: `meter-src${s.usable ? '' : ' x'}`, style: `left:${pos(dev(s.price))}%`, title: `${s.source}: ${price(s.price)}${s.usable ? '' : ' — not trusted (' + (s.note || 'excluded') + ')'}` })),
    el('div', { class: `meter-pool ${kind}`, style: `left:${pos(gap)}%`, title: `HSKSwap: ${price(m.spot)} (${pct(gap)})` }));
  return el('div', { class: 'meter' },
    track,
    el('div', { class: 'meter-legend' },
      el('div', {}, m.ref.price ? 'Exchanges ' : 'Exchanges (untrusted) ', el('b', { text: price(center) })),
      el('div', { class: 'l-pool' }, 'HSKSwap ', el('b', { text: `${price(m.spot)} · ${pct(gap)}` }))),
    el('div', { class: 'meter-key' },
      el('span', {}, el('i', { class: 'k-pool' }), 'HSKSwap'),
      el('span', {}, el('i', { class: 'k-dot' }), `Exchange (${m.ref.usableCount} trusted)`),
      m.ref.sources.some((s) => !s.usable) ? el('span', {}, el('i', { class: 'k-x' }), 'Not trusted') : null,
      el('span', {}, el('i', { class: 'k-zone' }), 'Too small after fees')));
}

function marketCard(m, policy) {
  const st = marketStatus(m);
  const h = marketHeadline(m);
  const [base] = m.market.split('/');
  const byName = Object.fromEntries(m.verdict.checks.map((c) => [c.name, c]));
  return el('article', { class: `panel market is-${st.kind}` },
    el('div', { class: 'm-top' },
      el('div', { class: 'pair' },
        el('div', { class: 'tokens', 'aria-hidden': 'true' },
          el('span', { class: `tok tok-${m.asset}`, text: TOKEN_GLYPH[m.asset] }),
          el('span', { class: 'tok tok-USDT', text: TOKEN_GLYPH.USDT })),
        el('div', {}, el('div', { class: 'pair-name', text: `${base} / USDT` }), el('div', { class: 'pair-sub', text: 'HSKSwap 0.3%' }))),
      el('span', { class: `status ${st.kind}`, text: st.label })),
    el('div', {}, el('p', { class: 'm-headline', text: h.head }), el('p', { class: 'm-detail', text: h.detail })),
    meter(m, policy, st.kind),
    el('div', { class: 'checks' },
      CHECKS.map(([name, label]) => {
        const c = byName[name];
        if (!c) return null;
        return el('details', { class: `check ${c.passed ? 'pass' : 'fail'}` },
          el('summary', {}, icon(c.passed ? 'check' : 'x', 'ic'), el('span', { text: label }), el('span', { html: ICONS.chev, 'aria-hidden': 'true' })),
          el('p', { text: c.reason }));
      })),
    el('div', { class: 'm-foot' },
      el('span', { text: `${usd(m.depth1pctUsd, 0)} of trading moves this pool 1%` }),
      el('a', { href: `${MAINNET}/address/${m.pool}`, target: '_blank', rel: 'noopener' }, 'Pool ↗')));
}

function renderSnapshot() {
  const s = S.snap;
  $('#markets').replaceChildren(...s.markets.map((m) => marketCard(m, s.policy)));
  $('#snap-sub').textContent = `The market checks, run live on HSK mainnet for a trade of up to $${s.policy.maxOrderUsd}. The agent also applies its own position and loss limits.`;
  const stale = s.oracles.filter((o) => !o.fresh);
  const n = $('#oracle-notice');
  n.hidden = !stale.length;
  if (stale.length) {
    n.replaceChildren(icon('warn'),
      el('div', {}, el('strong', { text: "HSK Chain's on-chain price feeds are stale. " }),
        `${stale.map((o) => `${o.name} is ${age(o.ageSec)} old`).join(', ')} — they're meant to update hourly. Sentinel reports them but never trades on them; it uses exchange prices instead.`));
  }
}
function tickLive() {
  const pill = $('#live-pill');
  if (!S.snap) return;
  const secs = Math.round((Date.now() - S.snapAt) / 1000);
  $('#live-text').textContent = `HSK mainnet · block ${Number(S.snap.block).toLocaleString()} · ${secs < 5 ? 'now' : secs + 's ago'}`;
  pill.className = 'live-pill ok';
}
async function loadSnapshot() {
  try {
    S.snap = await getJson('/api/snapshot');
    S.snapAt = Date.now();
    sonarPulse();
    renderSnapshot();
    tickLive();
  } catch (e) {
    $('#live-pill').className = 'live-pill err';
    $('#live-text').textContent = 'Live data unavailable';
    if (!S.snap) $('#markets').replaceChildren(el('div', { class: 'card empty' }, `Couldn't load live markets: ${e.message}`));
  }
}

// ---------- decision record ----------
function feedItem(d) {
  const base = d.market.split('/')[0];
  const trade = d.action === 'BUY' || d.action === 'SELL' || d.action === 'STOP';
  const gap = d.refPrice ? ((d.price - d.refPrice) / d.refPrice) * 100 : null;
  const flags = flagsOf(d.flags).map((f) => FLAG_TEXT[f] || f);
  const title = trade
    ? [`${d.action === 'BUY' ? 'Bought' : d.action === 'STOP' ? 'Stop-loss sold' : 'Sold'} ${amount(Math.abs(d.baseDelta))} ${base}`, el('span', { class: 'mkt', text: ` · ${d.market}` })]
    : [`Refused ${base}`, el('span', { class: 'mkt', text: ` · ${d.market}` })];
  return el('div', { class: 'feed-item' },
    el('div', { class: `feed-ic ${trade ? 'trade' : 'refuse'}`, html: trade ? (d.action === 'BUY' ? ICONS.down : ICONS.up) : ICONS.x, 'aria-hidden': 'true' }),
    el('div', { style: 'min-width:0' },
      el('div', { class: 'feed-title' }, title),
      el('div', { class: 'feed-meta' },
        trade
          ? el('span', { text: `at ${price(d.price)} · exchanges ${price(d.refPrice)} (${pct(gap)})` })
          : flags.length ? flags.map((f) => el('span', { class: 'tag', text: f })) : el('span', { text: 'no reason recorded' }))),
    el('div', { class: 'feed-right' },
      el('div', { text: ago(d.ts) }),
      el('a', { href: `${LOG_EXPLORER}/tx/${d.tx}`, target: '_blank', rel: 'noopener', title: 'View transaction' }, `${short(d.tx)} ↗`)));
}
function renderHistory() {
  const h = S.hist;
  const ds = h.decisions;
  const refused = ds.filter((d) => d.action === 'REFUSE').length;
  const traded = ds.filter((d) => d.action !== 'REFUSE' && d.action !== 'HOLD').length;
  const partial = ds.length < Number(h.count);
  $('#kpis').replaceChildren(
    el('div', { class: 'kpi' }, el('span', { class: 'kpi-label', text: 'Decisions' }), el('span', { class: 'kpi-value', text: Number(h.count).toLocaleString() }),
      el('a', { class: 'kpi-hint', href: h.explorer, target: '_blank', rel: 'noopener' }, 'on-chain · verify ↗')),
    el('div', { class: 'kpi' }, el('span', { class: 'kpi-label', text: 'Refused' }), el('span', { class: 'kpi-value', text: refused }), el('a', { class: 'kpi-hint', href: '#record' }, partial ? `of last ${ds.length} · reasons →` : 'see reasons →')),
    el('div', { class: 'kpi' }, el('span', { class: 'kpi-label', text: 'Traded' }), el('span', { class: 'kpi-value', text: traded }), el('span', { class: 'kpi-hint', text: partial ? `of last ${ds.length}` : 'all checks passed' })));

  $('#feed-preview').replaceChildren(...(ds.length ? ds.slice(0, 5).map(feedItem) : [el('div', { class: 'empty', text: 'No decisions recorded yet.' })]));

  $('#chain-meta').replaceChildren(
    el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Entries' }), el('span', { class: 'kpi-value', text: Number(h.count).toLocaleString() })),
    el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Chain head (latest hash)' }), el('span', { class: 'mono', title: h.head, text: short(h.head, 10, 8) })),
    el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Active risk policy (hash)' }), el('span', { class: 'mono', title: h.policyHash, text: short(h.policyHash, 10, 8) })),
    el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Contract' }), el('a', { class: 'mono', href: h.explorer, target: '_blank', rel: 'noopener', text: `${short(h.contract, 8, 6)} ↗` })));
  renderFullFeed();
}
function renderFullFeed() {
  if (!S.hist) return;
  const list = S.hist.decisions.filter((d) => {
    const trade = d.action !== 'REFUSE' && d.action !== 'HOLD';
    if (S.filter === 'trade' && !trade) return false;
    if (S.filter === 'refuse' && trade) return false;
    return !S.market || d.market === S.market;
  });
  $('#feed-full').replaceChildren(...(list.length ? list.map(feedItem) : [el('div', { class: 'empty', text: 'Nothing matches this filter.' })]));
}
async function loadHistory() {
  try {
    S.hist = await getJson('/api/history');
    if (S.hist.explorerBase) {
      LOG_EXPLORER = S.hist.explorerBase;
      ADDRESSES[0] = [`SentinelLog (${S.hist.network})`, S.hist.contract, LOG_EXPLORER];
      renderAddresses();
      const n = $('#log-net');
      if (n) n.textContent = S.hist.network;
    }
    renderHistory();
  } catch (e) {
    if (!S.hist) for (const id of ['#feed-preview', '#feed-full']) $(id).replaceChildren(el('div', { class: 'empty', text: `Couldn't load the on-chain record: ${e.message}` }));
  }
}
$$('.segmented button').forEach((b) =>
  b.addEventListener('click', () => {
    S.filter = b.dataset.filter;
    $$('.segmented button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    renderFullFeed();
  }));
$('#market-filter').addEventListener('change', (e) => {
  S.market = e.target.value;
  renderFullFeed();
});

// ---------- addresses ----------
function renderAddresses() {
  $('#addr-table').replaceChildren(...ADDRESSES.map(([label, a, ex]) =>
    el('div', { class: 'addr-row' }, el('span', { text: label }), el('a', { href: `${ex}/address/${a}`, target: '_blank', rel: 'noopener', text: a }))));
}
renderAddresses();

// ---------- chat ----------
// Render a reply safely (no innerHTML): paragraphs, "- " bullets and **bold**.
function richText(text) {
  const frag = document.createDocumentFragment();
  const inline = (line) => line.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part) =>
    /^\*\*[^*]+\*\*$/.test(part) ? el('strong', { text: part.slice(2, -2) }) : document.createTextNode(part.replace(/(^|\s)\*(\S[^*]*\S|\S)\*(?=\s|$|[.,;:])/g, '$1$2')));
  let list = null;
  for (const raw of String(text).trim().split(/\n+/)) {
    const line = raw.trim().replace(/^#+\s*/, '');
    if (!line) continue;
    const m = line.match(/^[-*•]\s+(.*)$/);
    if (m) {
      if (!list) frag.append((list = el('ul')));
      list.append(el('li', {}, inline(m[1])));
    } else {
      list = null;
      frag.append(el('p', {}, inline(line)));
    }
  }
  return frag;
}
function wireChat({ form, input, log, chips, endpoint, onReply }) {
  const send = async (message) => {
    message = message.trim();
    if (!message) return;
    log.append(el('div', { class: 'msg me', text: message }));
    const btn = form.querySelector('button');
    btn.disabled = true;
    input.value = '';
    const pending = el('div', { class: 'msg bot typing', text: 'Thinking' });
    log.append(pending);
    log.scrollTop = log.scrollHeight;
    try {
      const r = await getJson(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }) });
      pending.className = 'msg bot rich';
      pending.replaceChildren(richText(r.reply || '(no reply)'));
      onReply?.(r);
    } catch (e) {
      pending.className = 'msg bot err';
      pending.textContent = /429|Slow down/.test(e.message) ? 'Too many questions — please wait a minute.' : `Sorry, I couldn't answer that right now (${e.message}).`;
    } finally {
      btn.disabled = false;
      log.scrollTop = log.scrollHeight;
      input.focus();
    }
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send(input.value);
  });
  chips?.addEventListener('click', (e) => {
    if (e.target.tagName === 'BUTTON') send(e.target.textContent);
  });
}
const drawer = $('#drawer');
function setDrawer(open) {
  drawer.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  $('#scrim').hidden = !open;
  if (open) setTimeout(() => $('#chat-input').focus(), 200);
  else $('#open-chat').focus();
}
$('#open-chat').addEventListener('click', () => setDrawer(true));
$('#close-chat').addEventListener('click', () => setDrawer(false));
$('#scrim').addEventListener('click', () => setDrawer(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawer.classList.contains('open')) setDrawer(false);
});
wireChat({ form: $('#chat-form'), input: $('#chat-input'), log: $('#chat-log'), chips: $('#chat-chips'), endpoint: '/api/chat' });

// ---------- owner console (local only) ----------
function consoleReason(d) {
  if (d.fill) return d.ai?.reason ? `AI confirmed: ${d.ai.reason}` : d.verdict?.summary;
  if (d.risk && !d.risk.ok) return d.risk.reasons[0];
  if (d.ai && d.ai.decision === 'SKIP') return `AI skipped: ${d.ai.reason}`;
  const failed = d.verdict?.checks?.find((c) => c.blocking && !c.passed);
  return failed ? failed.reason : d.verdict?.summary || d.headline;
}
function consoleItem(d) {
  const base = d.market.split('/')[0];
  const trade = !!d.fill;
  const title = trade
    ? `${d.fill.side === 'SELL' ? 'Sold' : 'Bought'} ${amount(Math.abs(d.fill.baseUnits))} ${base} for ${usd(d.fill.usdtAmount)}`
    : d.action === 'HOLD' ? `Held ${base}` : `Refused ${base}`;
  return el('div', { class: 'feed-item' },
    el('div', { class: `feed-ic ${trade ? 'trade' : d.action === 'HOLD' ? 'hold' : 'refuse'}`, html: trade ? (d.fill.side === 'SELL' ? ICONS.up : ICONS.down) : d.action === 'HOLD' ? ICONS.pause : ICONS.x, 'aria-hidden': 'true' }),
    el('div', { style: 'min-width:0' }, el('div', { class: 'feed-title', text: title }), el('div', { class: 'feed-meta' }, el('span', { text: consoleReason(d) || '' }))),
    el('div', { class: 'feed-right' },
      el('div', { text: ago(d.ts / 1000) }),
      d.onchainTx ? el('a', { href: `${LOG_EXPLORER}/tx/${d.onchainTx}`, target: '_blank', rel: 'noopener' }, 'on-chain ↗') : el('span', { text: 'not recorded' })));
}
function renderOwner() {
  const st = S.owner;
  const p = st.portfolio;
  const pol = st.policy;
  const mb = $('#mode-badge');
  mb.textContent = p.paused ? `${st.mode} · paused` : `${st.mode} mode`;
  mb.className = `badge${p.paused ? ' paused' : ''}`;
  $('#reset-paper').hidden = st.mode !== 'paper';
  const kpi = (label, value, cls, hint) =>
    el('div', { class: 'kpi' }, el('span', { class: 'kpi-label', text: label }), el('span', { class: `kpi-value ${cls || ''}`, text: value }), hint ? el('span', { class: 'kpi-hint', text: hint }) : null);
  $('#pf-kpis').replaceChildren(
    kpi('Portfolio value', usd(p.valueUsd)),
    kpi('vs. just holding', (p.vsHoldUsd >= 0 ? '+' : '') + usd(p.vsHoldUsd), p.vsHoldUsd >= 0 ? 'pos' : 'neg', 'same start, no trading'),
    kpi('Better than exchange price', (p.edgeCapturedUsd >= 0 ? '+' : '') + usd(p.edgeCapturedUsd), '', 'estimate, not locked-in profit'),
    kpi('Loss today', usd(p.realizedLossToday), '', `limit ${usd(pol.dailyLossLimitUsd, 0)}`));
  $('#pf-table').replaceChildren(
    el('thead', {}, el('tr', {}, ['Asset', 'Amount', 'Value', 'Bought by agent'].map((t) => el('th', { text: t })))),
    el('tbody', {},
      el('tr', {}, el('td', { text: 'USDT' }), el('td', { text: amount(p.usdt) }), el('td', { text: usd(p.usdt) }), el('td', { text: '—' })),
      p.rows.map((r) =>
        el('tr', {}, el('td', { text: r.market.split('/')[0] }), el('td', { text: amount(r.base) }), el('td', { text: usd(r.valueUsd) }),
          el('td', { text: r.acquired ? `${amount(r.acquired)} @ ${price(r.avgCost)}` : '—' })))));
  const lim = [
    ['Max per trade', usd(pol.maxOrderUsd, 0)],
    ['Min edge after fees', `${pol.minNetEdgePct}%`],
    ['Cooldown per market', pol.cooldownSec >= 3600 ? `${(pol.cooldownSec / 3600).toFixed(1)} h` : `${Math.round(pol.cooldownSec / 60)} min`],
    ['Daily loss limit', usd(pol.dailyLossLimitUsd, 0)],
    ['Stop-loss', `${pol.stopLossPct}%`],
    ['Markets', pol.allowedMarkets.map((m) => m.split('/')[0]).join(', ') || 'none'],
  ];
  $('#pf-limits').replaceChildren(...lim.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }))));
  const ds = st.decisions.slice(0, 12);
  $('#console-feed').replaceChildren(...(ds.length ? ds.map(consoleItem) : [el('div', { class: 'empty', text: 'No decisions yet — run a cycle.' })]));
}
async function loadOwner() {
  try {
    S.owner = await getJson('/api/owner/state');
    if (!S.isOwner) {
      S.isOwner = true;
      $('#console-tab').hidden = false;
      route();
    }
    renderOwner();
  } catch {
    /* not running locally — public view only */
  }
}
wireChat({ form: $('#owner-form'), input: $('#owner-input'), log: $('#owner-log'), chips: $('#owner-chips'), endpoint: '/api/owner/chat', onReply: () => setTimeout(loadOwner, 300) });
$('#run-now').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  b.textContent = 'Running…';
  try {
    await getJson('/api/owner/run', { method: 'POST' });
    await Promise.all([loadOwner(), loadHistory(), loadSnapshot()]);
  } finally {
    b.disabled = false;
    b.textContent = 'Run a cycle now';
  }
});

function addMsg(log, cls, text) { log.append(el('div', { class: `msg ${cls}`, text })); log.scrollTop = log.scrollHeight; }
// Reset paper portfolio — two clicks (no browser dialog), paper mode only.
const resetBtn = $('#reset-paper');
let resetArmed = 0;
resetBtn.addEventListener('click', async () => {
  if (Date.now() > resetArmed) {
    resetArmed = Date.now() + 4000;
    resetBtn.textContent = 'Click again to reset';
    resetBtn.classList.add('armed');
    setTimeout(() => { if (Date.now() > resetArmed) { resetBtn.textContent = 'Reset paper portfolio'; resetBtn.classList.remove('armed'); } }, 4100);
    return;
  }
  resetArmed = 0;
  resetBtn.disabled = true;
  resetBtn.textContent = 'Resetting…';
  try {
    await getJson('/api/owner/reset', { method: 'POST', headers: { 'x-sentinel-owner': '1' } });
    addMsg($('#owner-log'), 'bot', 'Paper portfolio reset: $300 USDT plus $100 of each asset at today\'s prices. Your limits are unchanged. The old run is archived in data/.');
    await loadOwner();
  } catch (e) {
    addMsg($('#owner-log'), 'bot err', `Reset failed: ${e.message}`);
  } finally {
    resetBtn.disabled = false;
    resetBtn.textContent = 'Reset paper portfolio';
    resetBtn.classList.remove('armed');
  }
});

// ---------- boot ----------
route();
loadSnapshot();
loadHistory();
loadOwner().then(() => {
  if (S.isOwner) setInterval(loadOwner, 15000);
});
setInterval(loadSnapshot, 30000);
setInterval(loadHistory, 60000);
setInterval(tickLive, 1000);

/* ---------- Sonar backdrop ----------
   Slow rings ripple out from behind the hero; each fresh market read sends a brighter pulse.
   Pauses when the tab is hidden; static when the user prefers reduced motion. */
const sonar = (() => {
  const cv = document.getElementById('sonar');
  if (!cv) return { pulse() {} };
  const ctx = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, dpr = 1, rings = [], last = 0, nextAmbient = 0, raf = 0;
  const origin = () => (w > 1080 ? [w * 0.74, 190] : [w * 0.8, 150]);
  function size() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = cv.clientWidth; h = cv.clientHeight;
    cv.width = w * dpr; cv.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (still) drawStatic();
  }
  function drawStatic() {
    ctx.clearRect(0, 0, w, h);
    const [x, y] = origin();
    for (let r = 80; r < Math.max(w, h); r += 110) ring(x, y, r, 0.07, 1);
  }
  function ring(x, y, r, a, lw) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(106,227,255,${a})`; ctx.lineWidth = lw; ctx.stroke();
  }
  function frame(t) {
    const dt = Math.min(64, t - (last || t)); last = t;
    if (t > nextAmbient) { rings.push({ r: 0, a: 0.22, v: 0.05, lw: 1 }); nextAmbient = t + 2800; }
    ctx.clearRect(0, 0, w, h);
    const [x, y] = origin();
    const max = Math.hypot(w, h);
    // faint fixed range rings + sweeping beam
    for (let r = 120; r < 620; r += 120) ring(x, y, r, 0.05, 1);
    // radar sweep: a soft wedge that fades outward, with a faint leading edge
    const ang = (t / 8000) * Math.PI * 2;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 560);
    g.addColorStop(0, 'rgba(106,227,255,0.07)'); g.addColorStop(1, 'rgba(106,227,255,0)');
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 560, ang - 0.45, ang); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * 560, y + Math.sin(ang) * 560);
    const lg = ctx.createLinearGradient(x, y, x + Math.cos(ang) * 560, y + Math.sin(ang) * 560);
    lg.addColorStop(0, 'rgba(106,227,255,0.35)'); lg.addColorStop(1, 'rgba(106,227,255,0)');
    ctx.strokeStyle = lg; ctx.lineWidth = 1; ctx.stroke();
    rings = rings.filter((k) => {
      k.r += k.v * dt;
      const fade = k.a * (1 - k.r / (max * 0.75));
      if (fade <= 0) return false;
      ring(x, y, k.r, fade, k.lw);
      return true;
    });
    ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fillStyle = 'rgba(106,227,255,0.8)'; ctx.fill();
    raf = requestAnimationFrame(frame);
  }
  function start() { if (!still && !raf) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  addEventListener('resize', size);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  size(); start();
  return { pulse() { if (!still) rings.push({ r: 0, a: 0.45, v: 0.09, lw: 1.6 }, { r: -40, a: 0.25, v: 0.09, lw: 1 }); } };
})();
function sonarPulse() { sonar.pulse(); }

// ---------- bait test ----------
const CHECK_LABEL = { REF_UNRELIABLE: 'Exchange prices agree', TWAP_DEVIATION: 'Price is stable', LARGE_SWAP: 'No bait swaps', NO_EDGE: 'Worth it after fees', DEPTH: 'Pool deep enough' };
var baitMarket = baitMarket || 'WBTC/USDT';
function baitCard(s) {
  const nb = s.naiveBot, se = s.sentinel;
  const good = s.control ? se.trades : !se.trades;
  const verdict = se.trades
    ? `TRADES · ${se.size ? `${se.size.side} ${usd(se.size.usd)}, net edge ${pct(se.size.netEdgePct)}` : ''}`
    : 'REFUSES';
  return el('article', { class: `panel bait-card ${s.control ? 'is-control' : ''} ${good ? 'is-good' : 'is-bad'}` },
    el('div', { class: 'bait-head' },
      el('span', { class: 'bait-tag', text: s.control ? 'Control' : 'Attack' }),
      el('h3', { text: s.title })),
    el('p', { class: 'bait-attack', text: s.attack }),
    el('div', { class: 'bait-row naive' },
      el('span', { class: 'bait-who', text: 'Naive bot' }),
      el('span', { class: `bait-act ${nb.trades ? (s.control ? 'ok' : 'bad') : ''}`, text: nb.trades ? 'TRADES' : 'WAITS' }),
      el('span', { class: 'bait-says', text: nb.says })),
    el('div', { class: 'bait-row sentinel' },
      el('span', { class: 'bait-who', text: 'Sentinel' }),
      el('span', { class: `bait-act ${good ? 'ok' : 'bad'}`, text: verdict })),
    se.caughtBy.length ? el('ul', { class: 'bait-caught' }, se.caughtBy.map((c) => el('li', {}, icon('x', 'ic bad'), el('b', { text: CHECK_LABEL[c.check] || c.check }), el('span', { text: c.reason })))) : null,
    el('p', { class: 'bait-why', text: s.why }));
}
async function loadBait() {
  const grid = $('#bait-grid');
  $('#bait-run').disabled = true;
  grid.classList.add('loading');
  try {
    baitMarket = baitMarket || 'WBTC/USDT'; // may still be unset when route() runs on a direct #bait load
    const r = await getJson(`/api/stress?market=${encodeURIComponent(baitMarket)}`);
    S.bait = r;
    const atk = r.scenarios.filter((x) => !x.control);
    const fooled = atk.filter((x) => x.naiveBot.trades).length;
    const refused = atk.filter((x) => !x.sentinel.trades).length;
    const ctl = r.scenarios.find((x) => x.control);
    $('#bait-score').replaceChildren(
      el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Naive bot fooled' }), el('span', { class: 'kpi-value neg', text: `${fooled} / ${atk.length}` })),
      el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Sentinel refused' }), el('span', { class: 'kpi-value pos', text: `${refused} / ${atk.length}` })),
      el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Honest trade taken' }), el('span', { class: `kpi-value ${ctl?.sentinel.trades ? 'pos' : 'neg'}`, text: ctl?.sentinel.trades ? 'Yes' : 'No' })),
      el('div', { class: 'stat-card' }, el('span', { class: 'kpi-label', text: 'Live state' }), el('span', { class: 'mono', text: `block ${Number(r.block).toLocaleString('en-US')} · pool ${price(r.live.spot)} · ref ${price(r.live.reference)}` })));
    grid.replaceChildren(...r.scenarios.map(baitCard));
  } catch (e) {
    grid.replaceChildren(el('div', { class: 'panel empty', text: `Couldn't run the bait test: ${e.message}` }));
  } finally {
    grid.classList.remove('loading');
    $('#bait-run').disabled = false;
  }
}
$$('#bait-market button').forEach((b) => b.addEventListener('click', () => {
  baitMarket = b.dataset.market;
  $$('#bait-market button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  loadBait();
}));
$('#bait-run').addEventListener('click', loadBait);

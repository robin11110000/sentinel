// Builds the documentation website (docs-site/) from the markdown in docs/.
// Static output — deployed to Netlify with no build step (see netlify.toml).
import { marked } from 'marked';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';

const REPO = 'https://github.com/robin11110000/sentinel';
const APP = 'https://sentinel-alpha-pink.vercel.app';
const OUT = 'docs-site';

const NAV = [
  { group: 'Getting started', pages: [
    { src: 'README.md', out: 'index.html', label: 'Introduction' },
    { src: '01-overview.md', out: 'overview.html', label: 'Product overview' },
    { src: '02-services.md', out: 'services.html', label: 'Services' },
  ] },
  { group: 'Guides', pages: [
    { src: '03-how-it-works.md', out: 'how-it-works.html', label: 'How Sentinel decides' },
    { src: '04-user-guide.md', out: 'user-guide.html', label: 'Using Sentinel' },
    { src: '05-self-hosting.md', out: 'self-hosting.html', label: 'Running your own agent' },
  ] },
  { group: 'Reference', pages: [
    { src: '06-api.md', out: 'api.html', label: 'Public API' },
    { src: '07-onchain-record.md', out: 'onchain-record.html', label: 'On-chain record' },
    { src: '08-security-and-limitations.md', out: 'security.html', label: 'Security & limitations' },
    { src: '09-roadmap.md', out: 'roadmap.html', label: 'Roadmap' },
  ] },
];
const PAGES = NAV.flatMap((g) => g.pages);
const bySrc = Object.fromEntries(PAGES.map((p) => [p.src, p]));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (s) => String(s).replace(/<[^>]+>/g, '').replace(/`/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
// GitHub-compatible heading anchors, so links written for GitHub keep working.
const slug = (s) => plain(s).trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

function mapHref(href) {
  if (!href) return href;
  const m = href.match(/^(?:\.\/)?((?:\d\d-[\w-]+|README)\.md)(#.*)?$/);
  if (m && bySrc[m[1]]) return bySrc[m[1]].out + (m[2] || '');
  if (href.startsWith('../')) return `${REPO}/blob/main/${href.replace(/^\.\.\//, '')}`;
  return href;
}

let toc = [];
let used = new Map();
marked.use({
  gfm: true,
  renderer: {
    heading(text, level, raw) {
      let id = slug(raw);
      const n = used.get(id) ?? 0;
      used.set(id, n + 1);
      if (n) id = `${id}-${n}`;
      if (level === 2) toc.push({ id, text: plain(text) });
      if (level === 1) return `<h1 id="${id}">${text}</h1>\n`;
      return `<h${level} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${text}</h${level}>\n`;
    },
    link(href, title, text) {
      const h = mapHref(href);
      const ext = /^https?:/.test(h);
      return `<a href="${esc(h)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' target="_blank" rel="noopener"' : ''}>${text}${ext ? '<span class="ext" aria-hidden="true">↗</span>' : ''}</a>`;
    },
    table(header, body) {
      return `<div class="table-wrap"><table><thead>${header}</thead><tbody>${body}</tbody></table></div>\n`;
    },
    blockquote(quote) {
      return `<blockquote class="callout">${quote}</blockquote>\n`;
    },
  },
});

function sidebar(current) {
  return NAV.map((g) => `
      <div class="nav-group">
        <p class="nav-title">${esc(g.group)}</p>
        <ul>${g.pages.map((p) => `<li><a href="${p.out}"${p.out === current ? ' aria-current="page"' : ''}>${esc(p.label)}</a></li>`).join('')}</ul>
      </div>`).join('');
}

function page(p, i, html, title, desc, tocItems) {
  const prev = PAGES[i - 1];
  const next = PAGES[i + 1];
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(i === 0 ? 'Sentinel Docs' : `${title} · Sentinel Docs`)}</title>
  <meta name="description" content="${esc(desc)}" />
  <meta name="theme-color" content="#07090d" />
  <link rel="icon" href="assets/logo.svg" type="image/svg+xml" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="assets/docs.css?v=${BUILD}" />
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <div class="backdrop" aria-hidden="true"><div class="grid"></div><canvas id="sonar"></canvas></div>
  <header class="topbar">
    <button class="menu-btn" id="menu-btn" type="button" aria-label="Open navigation" aria-controls="sidebar" aria-expanded="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
    </button>
    <a class="brand" href="index.html">
      <svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path class="mark-sweep" d="M16 3a13 13 0 0 1 13 13"/><path class="mark-ring" d="M24.5 16A8.5 8.5 0 1 1 16 7.5"/><circle class="mark-core" cx="16" cy="16" r="3.4"/></svg>
      <span class="wordmark">sentinel</span><span class="brand-docs">docs</span>
    </a>
    <div class="topbar-right">
      <span class="version">v0.1 · prototype</span>
      <a class="top-link" href="${REPO}" target="_blank" rel="noopener">GitHub</a>
      <a class="btn" href="${APP}" target="_blank" rel="noopener">Open the app</a>
    </div>
  </header>
  <div class="layout">
    <nav class="sidebar" id="sidebar" aria-label="Documentation">${sidebar(p.out)}
    </nav>
    <div class="scrim" id="scrim" hidden></div>
    <main id="content" class="content">
      <article class="prose">
${html}
      </article>
      <nav class="pager" aria-label="Previous and next page">
        ${prev ? `<a class="pager-link prev" href="${prev.out}"><span>Previous</span>${esc(prev.label)}</a>` : '<span></span>'}
        ${next ? `<a class="pager-link next" href="${next.out}"><span>Next</span>${esc(next.label)}</a>` : '<span></span>'}
      </nav>
      <footer class="foot">
        <span>Sentinel · built for the HSK Chain Horizon Hackathon, Seoul</span>
        <span>Unaudited prototype · not financial advice</span>
      </footer>
    </main>
    <aside class="toc" aria-label="On this page">
      ${tocItems.length > 1 ? `<p class="nav-title">On this page</p><ul>${tocItems.map((t) => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ul>` : ''}
    </aside>
  </div>
  <script src="assets/docs.js?v=${BUILD}"></script>
</body>
</html>
`;
}

const BUILD = Date.now().toString(36);
if (existsSync(OUT)) for (const p of PAGES) rmSync(`${OUT}/${p.out}`, { force: true });
mkdirSync(`${OUT}/assets`, { recursive: true });

PAGES.forEach((p, i) => {
  const md = readFileSync(`docs/${p.src}`, 'utf8');
  toc = [];
  used = new Map();
  const html = marked.parse(md);
  const h1 = (md.match(/^#\s+(.+)$/m) || [, p.label])[1].replace(/^\d+\.\s*/, '');
  const firstPara = (md.split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('|') && !l.startsWith('>')) || '').replace(/[*_`[\]]/g, '').replace(/\(([^)]+)\)/g, '').slice(0, 160);
  // Drop the "N. " prefix from the rendered page title.
  const body = html.replace(/<h1 id="([^"]+)">\d+\.\s*/, '<h1 id="$1">');
  writeFileSync(`${OUT}/${p.out}`, page(p, i, body, h1, firstPara, toc));
});

// 404 page
writeFileSync(`${OUT}/404.html`, page({ out: '404.html' }, -1, '<h1>Page not found</h1><p>That page doesn\'t exist. Try the <a href="index.html">introduction</a>.</p>', 'Not found', 'Page not found', []));
console.log(`Built ${PAGES.length} pages into ${OUT}/`);

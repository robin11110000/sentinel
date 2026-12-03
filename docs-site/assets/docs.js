'use strict';
// Mobile navigation
const btn = document.getElementById('menu-btn');
const side = document.getElementById('sidebar');
const scrim = document.getElementById('scrim');
function setMenu(open) {
  side.classList.toggle('open', open);
  scrim.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
}
btn.addEventListener('click', () => setMenu(!side.classList.contains('open')));
scrim.addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

// Highlight the current section in "On this page"
const links = [...document.querySelectorAll('.toc a')];
if (links.length && 'IntersectionObserver' in window) {
  const map = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
  const heads = [...document.querySelectorAll('.prose h2[id]')];
  const seen = new Set();
  const obs = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? seen.add(e.target.id) : seen.delete(e.target.id);
    const current = heads.find((h) => seen.has(h.id)) || heads.filter((h) => h.getBoundingClientRect().top < 120).pop();
    links.forEach((a) => a.classList.toggle('active', !!current && map.get(current.id) === a));
  }, { rootMargin: '-70px 0px -60% 0px' });
  heads.forEach((h) => obs.observe(h));
}

// Sonar backdrop (same motif as the app): slow rings and a radar sweep from the top-right corner.
(() => {
  const cv = document.getElementById('sonar');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, rings = [], last = 0, next = 0, raf = 0;
  const origin = () => [w * 0.9, 70];
  const ring = (x, y, r, a) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(106,227,255,' + a + ')'; ctx.lineWidth = 1; ctx.stroke(); };
  function size() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = cv.clientWidth; h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (still) { ctx.clearRect(0, 0, w, h); const [x, y] = origin(); for (let r = 100; r < 700; r += 110) ring(x, y, r, 0.05); }
  }
  function frame(t) {
    const dt = Math.min(64, t - (last || t)); last = t;
    if (t > next) { rings.push({ r: 0, a: 0.16 }); next = t + 3400; }
    ctx.clearRect(0, 0, w, h);
    const [x, y] = origin();
    for (let r = 120; r < 600; r += 120) ring(x, y, r, 0.04);
    const ang = (t / 9000) * Math.PI * 2;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 520);
    g.addColorStop(0, 'rgba(106,227,255,0.06)'); g.addColorStop(1, 'rgba(106,227,255,0)');
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 520, ang - 0.45, ang); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    rings = rings.filter((k) => { k.r += 0.045 * dt; const a = k.a * (1 - k.r / 900); if (a <= 0) return false; ring(x, y, k.r, a); return true; });
    raf = requestAnimationFrame(frame);
  }
  addEventListener('resize', size);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!still && !raf) { last = 0; raf = requestAnimationFrame(frame); } });
  size(); if (!still) raf = requestAnimationFrame(frame);
})();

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

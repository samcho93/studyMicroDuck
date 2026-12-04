// Shared behaviour for course pages: theme, sidebar, progress, copy buttons, TOC, lazy simulator blocks.
import './site.css';

const DONE_KEY = 'smd-done';
const getDone = () => { try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || '[]')); } catch { return new Set(); } };
const setDone = (s) => localStorage.setItem(DONE_KEY, JSON.stringify([...s]));

function theme() {
  const btn = document.querySelector('[data-theme-toggle]');
  if (!btn) return;
  btn.onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('smd-theme', next);
  };
  if (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.theme = 'dark';
}

function sidebar() {
  const t = document.getElementById('navToggle');
  if (t) t.onclick = (e) => { e.stopPropagation(); document.body.classList.toggle('nav-open'); };
  document.addEventListener('click', (e) => { if (document.body.classList.contains('nav-open') && !e.target.closest('.sidebar')) document.body.classList.remove('nav-open'); });
  document.querySelector('.sidebar-nav a.active')?.scrollIntoView({ block: 'center' });
}

function progress() {
  const done = getDone();
  const links = document.querySelectorAll('[data-slug]');
  const all = new Set([...document.querySelectorAll('.sidebar-nav [data-slug]')].map(a => a.dataset.slug));
  links.forEach(a => a.classList.toggle('done', done.has(a.dataset.slug)));
  const n = [...done].filter(x => all.has(x)).length;
  const bar = document.getElementById('progBar'), txt = document.getElementById('progText');
  if (bar && all.size) { bar.style.width = (100 * n / all.size) + '%'; txt.textContent = `${n}/${all.size} 완료`; }
  const chk = document.getElementById('doneChk'), id = document.body.dataset.lesson;
  if (chk && id) {
    chk.checked = done.has(id);
    chk.onchange = () => { const s = getDone(); chk.checked ? s.add(id) : s.delete(id); setDone(s); progress(); };
  }
}

function copyButtons() {
  document.querySelectorAll('.code .copy').forEach(b => {
    b.onclick = async () => {
      const code = b.closest('.code').querySelector('code').innerText;
      try { await navigator.clipboard.writeText(code); b.textContent = '복사됨 ✓'; } catch { b.textContent = '실패'; }
      setTimeout(() => { b.textContent = '복사'; }, 1400);
    };
  });
  // persist checklist state per lesson
  const id = document.body.dataset.lesson;
  document.querySelectorAll('.task-item input').forEach((c, i) => {
    const k = `smd-chk-${id}-${i}`;
    c.checked = localStorage.getItem(k) === '1';
    c.onchange = () => localStorage.setItem(k, c.checked ? '1' : '0');
  });
}

function tocSpy() {
  const links = [...document.querySelectorAll('.toc a')];
  if (!links.length) return;
  const map = new Map(links.map(a => [a.getAttribute('href').slice(1), a]));
  const obs = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) { links.forEach(a => a.classList.remove('on')); map.get(e.target.id)?.classList.add('on'); }
  }, { rootMargin: '0px 0px -75% 0px' });
  document.querySelectorAll('.lesson h2[id], .lesson h3[id]').forEach(h => obs.observe(h));
}

let simModule = null, liveBlock = null;
function simBlocks() {
  const blocks = document.querySelectorAll('.simblock');
  blocks.forEach(block => {
    const go = block.querySelector('.simblock-go');
    go.onclick = async () => {
      go.disabled = true; go.textContent = '불러오는 중…';
      try {
        simModule = simModule || await import('../embed/ducksim.js');
        const opts = JSON.parse(block.dataset.opts || '{}');
        if (liveBlock && liveBlock !== block) {
          liveBlock.classList.remove('live');
          const g = liveBlock.querySelector('.simblock-go');
          g.disabled = false; g.textContent = '▶ 시뮬레이터를 여기로 가져오기';
        }
        liveBlock = block;
        block.classList.add('live');
        const host = block.querySelector('.simblock-host') || block.appendChild(Object.assign(document.createElement('div'), { className: 'simblock-host' }));
        await simModule.mountDuckSim(host, { height: opts.height || 540, ...opts });
      } catch (e) {
        console.error(e);
        block.classList.remove('live');
        go.disabled = false; go.textContent = '⚠ 로딩 실패 — 다시 시도';
      }
    };
  });
}

theme(); sidebar(); progress(); copyButtons(); tocSpy(); simBlocks();
export { getDone };

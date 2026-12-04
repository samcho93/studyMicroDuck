#!/usr/bin/env node
// Course builder: content/lessons/*.md + content/curriculum.json → lessons/*.html + index.html.
// Syntax: docs/AUTHORING.md.  `--check` validates without writing (non-zero exit on errors).
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { highlight } from '../src/site/highlight.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.includes('--check');
const cur = JSON.parse(readFileSync(resolve(ROOT, 'content/curriculum.json'), 'utf8'));
const order = cur.parts.flatMap(p => p.lessons);
const partOf = Object.fromEntries(cur.parts.flatMap(p => p.lessons.map(id => [id, p])));
const errors = [], warnings = [];

const REQUIRED = ['학습 목표', '이론', '실습', '자주 나는 오류와 해결', '과제 / 미션', '참고자료'];
const CALLOUTS = { tip: '팁', info: '참고', warning: '주의', warn: '주의', danger: '위험', check: '확인', task: '과제', mission: '미션' };
const CALLOUT_ICON = { tip: '💡', info: 'ℹ️', warning: '⚠️', warn: '⚠️', danger: '⛔', check: '✅', task: '📝', mission: '🚀' };
const SIM_KEYS = new Set(['panels', 'tab', 'scenario', 'variant', 'height', 'follow', 'side', 'pose']);
const PANELS = ['control', 'scenario', 'joints', 'circuit', 'telemetry', 'program', 'rl', 'docs'];
const SCENES = ['flat', 'rough', 'slope', 'steps', 'ice', 'soccer', 'obstacles', 'quake', 'seesaw'];
const VARIANTS = ['groundcontact', 'walk', 'groundcontact_backlash', 'walk_backlash', 'rollers', 'rollers_backlash'];
// Python API surface (docs/PYTHON_API.md) used to lint ```python run blocks
const API = {
  robot: 'start mode move stop head look pose mouth do sit stand emotion emotions relax rest manual set_joints enable_policy state joints velocities JOINTS HOME fk leg_ik tof observation last_action rewards battery',
  sim: 'reset scene scenes variant variants wait step time pause resume speed push force domain_randomize clear_randomization gravity payload floor_friction actuator follow panel',
  md: 'rpc record plot bar frame Env rollout deploy undeploy train_ppo deploy_ppo REWARD_TERMS Stopped robot sim',
};
const API_SETS = Object.fromEntries(Object.entries(API).map(([k, v]) => [k, new Set(v.split(' '))]));
const EXAMPLE_IDS = new Set(readFileSync(resolve(ROOT, 'docs/EXAMPLES.md'), 'utf8').split('\n').map(l => l.match(/^\| ([a-z0-9-]+) \|/)?.[1]).filter(x => x && x !== 'id'));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'sec';

function lintPython(id, code) {
  if (!/import microduck|from microduck/.test(code)) warnings.push(`${id}: python run block without 'import microduck'`);
  if (/\bmd\./.test(code.replace(/#.*$/gm, '')) && !/^\s*import microduck as md\b/m.test(code)) errors.push(`${id}: python run block uses md.* without 'import microduck as md'`);
  // Strings and comments are not calls: md.rpc("robot.health") names a robotd method.
  const bare = code.replace(/#.*$/gm, '').replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
  for (const m of bare.matchAll(/\b(robot|sim|md)\.([A-Za-z_]+)/g)) {
    if (!API_SETS[m[1]].has(m[2])) errors.push(`${id}: unknown API ${m[1]}.${m[2]}`);
  }
  for (const m of code.matchAll(/\b(env)\.([A-Za-z_]+)/g)) if (!['reset', 'step', 'close', 'task', 't'].includes(m[2])) warnings.push(`${id}: env.${m[2]}?`);
  const mustAwait = ['robot.start', 'robot.do', 'robot.sit', 'robot.stand', 'robot.emotion', 'robot.rest', 'sim.wait', 'sim.step', 'md.rpc', 'md.record', 'md.frame', 'md.rollout', 'md.train_ppo'];
  for (const line of code.split('\n')) {
    const l = line.replace(/#.*$/, '').replace(/(["']).*?\1/g, '""');
    for (const f of mustAwait) {
      const i = l.indexOf(f + '(');
      if (i >= 0 && !/await\s+$/.test(l.slice(0, i)) && !/\bdef\b|lambda/.test(l)) errors.push(`${id}: missing await before ${f}(  → ${line.trim()}`);
    }
  }
}

function parseOpts(s) {
  const o = {};
  for (const m of s.matchAll(/([a-z]+)=("[^"]*"|\S+)/g)) o[m[1]] = m[2].replace(/^"|"$/g, '');
  return o;
}

function simBlock(id, raw) {
  const o = parseOpts(raw);
  for (const k of Object.keys(o)) if (!SIM_KEYS.has(k)) errors.push(`${id}: @sim unknown option ${k}`);
  const opts = {};
  if (o.panels) {
    opts.panels = o.panels === 'none' ? [] : o.panels === 'all' ? 'all' : o.panels.split(',');
    if (Array.isArray(opts.panels)) for (const p of opts.panels) if (!PANELS.includes(p)) errors.push(`${id}: @sim unknown panel ${p}`);
  }
  if (o.tab) { if (!PANELS.includes(o.tab)) errors.push(`${id}: @sim unknown tab ${o.tab}`); opts.tab = o.tab; }
  if (o.scenario) { if (!SCENES.includes(o.scenario)) errors.push(`${id}: @sim unknown scenario ${o.scenario}`); opts.scenario = o.scenario; }
  if (o.variant) { if (!VARIANTS.includes(o.variant)) errors.push(`${id}: @sim unknown variant ${o.variant}`); opts.variant = o.variant; }
  if (o.height) opts.height = parseInt(o.height, 10);
  if (o.follow) opts.follow = o.follow !== 'false';
  if (o.side === 'hidden') opts.sideHidden = true;
  const desc = [opts.scenario && `장면 ${opts.scenario}`, opts.variant && `로봇 ${opts.variant}`, Array.isArray(opts.panels) && (opts.panels.length ? `패널 ${opts.panels.join(', ')}` : '3D 전용')].filter(Boolean).join(' · ');
  return `<div class="simblock" data-opts="${esc(JSON.stringify(opts))}" style="--h:${opts.height || 540}px"><div class="simblock-cover">${DUCK('../', 'simblock-duck')}<button type="button" class="btn btn-primary simblock-go">▶ 여기서 시뮬레이터 실행</button><div class="simblock-note">${desc ? esc(desc) + ' · ' : ''}처음 한 번 약 30 MB를 내려받습니다. 한 페이지의 시뮬레이터 블록은 같은 로봇을 공유합니다.</div></div></div>`;
}

// Technical-doc references → links into the simulator's 📖 docs tab.
// 「N. 제목」 (prefix of a chapter title) and "기술 문서 N장 / N.M절 / N.M" become links; code/pre/a are skipped.
const DOC_CHAPTERS = [...readFileSync(resolve(ROOT, 'src/docs/content.js'), 'utf8').matchAll(/id: '([\w-]+)',\s*\n\s*title: '([^']+)'/g)]
  .map(m => ({ id: m[1], title: m[2], n: m[2].match(/^(\d+)\./)[1] }));
const DOC_H3 = new Set([...readFileSync(resolve(ROOT, 'src/docs/content.js'), 'utf8').matchAll(/<h3>(\d+\.\d+) /g)].map(m => m[1]));
function docLinks(id, html, root) {
  const href = (n, sec) => {
    const ch = DOC_CHAPTERS.find(c => c.n === n);
    if (!ch) { errors.push(`${id}: technical doc chapter ${n} does not exist`); return null; }
    if (sec && !DOC_H3.has(sec)) errors.push(`${id}: technical doc section ${sec} does not exist`);
    return `${root}simulator.html?tab=docs&amp;doc=${ch.id}${sec ? `&amp;sec=${sec}` : ''}`;
  };
  const a = (h, text) => h ? `<a class="doclink" href="${h}" target="_blank" rel="noopener" title="시뮬레이터 📖 기술 문서 탭에서 열기">${text}</a>` : text;
  let skip = 0;
  return html.split(/(<[^>]+>)/).map(part => {
    if (part.startsWith('<')) {
      const t = part.match(/^<(\/?)(pre|code|a)\b/);
      if (t) skip += t[1] ? -1 : 1;
      return part;
    }
    if (skip > 0) return part;
    return part
      .replace(/「(\d{1,2})\. ([^」]+)」/g, (m, n, title) => {
        const ch = DOC_CHAPTERS.find(c => c.n === n);
        if (!ch || !ch.title.startsWith(`${n}. ${title.replace(/&amp;/g, '&')}`)) return m; // not a doc chapter title
        return a(href(n), m);
      })
      .replace(/기술 문서 (\d{1,2})(?:\.(\d{1,2}))?(장|절)?/g, (m, n, sub) => a(href(n, sub && `${n}.${sub}`), m));
  }).join('');
}

function render(id, src, root) {
  const toc = [];
  const usedIds = new Set();
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading({ tokens, depth, text }) {
        const html = this.parser.parseInline(tokens);
        let sid = slugify(text); while (usedIds.has(sid)) sid += '-'; usedIds.add(sid);
        if (depth <= 3) toc.push({ depth, id: sid, text: html.replace(/<[^>]+>/g, '') });
        return `<h${depth} id="${sid}"><a class="anchor" href="#${sid}" aria-hidden="true">#</a>${html}</h${depth}>\n`;
      },
      code({ text, lang }) {
        const [l, flag] = (lang || '').split(/\s+/);
        const hl = highlight(text, l);
        if (l === 'python' && flag === 'run') {
          lintPython(id, text);
          return `<div class="code run"><div class="code-head"><span class="badge badge-run">▶ Playground 실행</span><span class="sp"></span><a class="btn btn-small btn-primary" href="${root}playground.html#code=${b64url(text)}">Playground에서 열기</a><button type="button" class="btn btn-small copy">복사</button></div><pre><code class="lang-python">${hl}</code></pre></div>\n`;
        }
        if (flag === 'sim') {
          return `<div class="code simjs"><div class="code-head"><span class="badge badge-sim">💻 스크립트 탭</span><span class="sp"></span><button type="button" class="btn btn-small copy">복사</button></div><pre><code class="lang-${esc(l)}">${hl}</code></pre></div>\n`;
        }
        return `<div class="code"><div class="code-head"><span class="lang">${esc(l || 'text')}</span><span class="sp"></span><button type="button" class="btn btn-small copy">복사</button></div><pre><code class="lang-${esc(l || 'text')}">${hl}</code></pre></div>\n`;
      },
      listitem(item) {
        if (item.task) {
          const body = this.parser.parse(item.tokens.filter(t => t.type !== 'checkbox'), !!item.loose).replace(/^<input[^>]*>\s*/, '');
          return `<li class="task-item"><label><input type="checkbox" class="chk"> <span>${body}</span></label></li>\n`;
        }
        return false;
      },
    },
  });

  // line pre-pass: callouts, @sim, @btn, @fig (outside code fences)
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const stack = [];
  let fence = null;
  lines.forEach((line, n) => {
    const f = line.match(/^(\s*)(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[2]; else if (line.trim().startsWith(fence)) fence = null; out.push(line); return; }
    if (fence) { out.push(line); return; }
    let m;
    if ((m = line.match(/^:::(\w+)\s*(.*)$/))) {
      const type = m[1];
      if (!CALLOUTS[type]) errors.push(`${id}:${n + 1}: unknown callout :::${type}`);
      stack.push(type);
      const title = m[2].trim();
      out.push('', `<div class="callout callout-${type}"><div class="callout-title"><span class="ci">${CALLOUT_ICON[type] || 'ℹ️'}</span>${esc(title || CALLOUTS[type] || type)}</div><div class="callout-body">`, '');
      return;
    }
    if (/^:::\s*$/.test(line)) {
      if (!stack.length) errors.push(`${id}:${n + 1}: stray :::`); else stack.pop();
      out.push('', '</div></div>', '');
      return;
    }
    if ((m = line.match(/^@sim\[(.*)\]\s*$/))) { out.push('', simBlock(id, m[1]), ''); return; }
    if ((m = line.match(/^@btn\[([^\]]+)\]\s*(.*)$/))) {
      const href = m[1];
      const ex = href.match(/[?&]ex=([a-z0-9-]+)/);
      if (ex && !EXAMPLE_IDS.has(ex[1])) errors.push(`${id}:${n + 1}: unknown playground example ${ex[1]}`);
      out.push('', `<p class="btn-row"><a class="btn btn-primary" href="${esc(href)}">${esc(m[2] || '열기')}</a></p>`, '');
      return;
    }
    if ((m = line.match(/^@fig\[([\w-]+)\]\s*(.*)$/))) {
      const p = resolve(ROOT, 'content/figures', m[1] + '.svg');
      if (!existsSync(p)) { errors.push(`${id}:${n + 1}: missing figure ${m[1]}.svg`); return; }
      const svg = readFileSync(p, 'utf8').replace(/<\?xml[^>]*>/, '');
      out.push('', `<figure class="fig">${svg.replace(/\n\s*\n/g, '\n')}${m[2] ? `<figcaption>${esc(m[2])}</figcaption>` : ''}</figure>`, '');
      return;
    }
    out.push(line);
  });
  if (stack.length) errors.push(`${id}: unclosed callout(s) ${stack.join(',')}`);
  if (fence) errors.push(`${id}: unclosed code fence`);

  let html = marked.parse(out.join('\n'));
  html = docLinks(id, html, root);
  html = html.replace(/(href|src)="~\//g, `$1="${root}`).replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, '</table></div>');
  for (const m of html.matchAll(/href="([^"#]*?lessons\/(l\d\d)\.html)/g)) if (!cur.lessons[m[2]]) errors.push(`${id}: link to unknown lesson ${m[2]}`);
  // required sections
  const h2 = toc.filter(t => t.depth === 2).map(t => t.text.trim());
  for (const r of REQUIRED) if (!h2.includes(r)) errors.push(`${id}: missing section "## ${r}"`);
  if (/^# /m.test(src.replace(/```[\s\S]*?```/g, ''))) errors.push(`${id}: do not use '# ' titles`);
  return { html, toc };
}


// ---------- page template ----------
// microDuck renders from the simulator (meshes CC BY-NC-SA 4.0 © Pollen Robotics); vite fingerprints them
const IMG = (root, f) => `${root}src/site/img/${f}`;
const ICON = (root) => `<link rel="icon" type="image/png" href="${IMG(root, 'microduck-head.png')}">`;
const DUCK = (root, cls) => `<img class="${cls}" src="${IMG(root, 'microduck.png')}" alt="">`;
function head(title, desc, root) {
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${ICON(root)}
<script>(function(){try{var t=localStorage.getItem('smd-theme');if(t)document.documentElement.dataset.theme=t;}catch(e){}})();</script>
<script type="module" src="${root}src/site/site.js"></script>
</head>`;
}

function sidebar(active, root) {
  const parts = cur.parts.map(p => `<div class="nav-part"><span class="nav-part-no">${p.no}부</span>${esc(p.title)}</div>
<ul>${p.lessons.map(id => `<li><a href="${root}lessons/${id}.html" data-slug="${id}"${id === active ? ' class="active" aria-current="page"' : ''}><span class="nav-no">${id.slice(1)}</span><span class="nav-t">${esc(cur.lessons[id].title)}</span></a></li>`).join('')}</ul>`).join('\n');
  return `<button class="nav-toggle" id="navToggle" aria-label="목차 열기">☰</button>
<aside class="sidebar" id="sidebar">
<div class="brand-row"><a class="brand" href="${root}index.html"><span class="brand-mark">${DUCK(root, 'brand-img')}</span><span class="brand-text">microDuck<small>시뮬레이션·강화학습 강좌</small></span></a><button class="theme-btn" type="button" data-theme-toggle aria-label="테마 전환">◐</button></div>
<div class="side-tools"><a class="side-tool${active === 'simulator' ? ' active' : ''}" href="${root}simulator.html">🦿 전체 화면 시뮬레이터</a><a class="side-tool${active === 'playground' ? ' active' : ''}" href="${root}playground.html">🐍 Python Playground</a></div>
<div class="progress-mini"><div class="bar"><i id="progBar"></i></div><span id="progText"></span></div>
<nav class="sidebar-nav">${parts}</nav>
<div class="side-foot">비공식 학습 자료 · Pollen Robotics와 무관<br>메시 CC BY-NC-SA 4.0 © Pollen Robotics</div>
</aside>`;
}

function lessonPage(id, body, toc) {
  const L = cur.lessons[id], p = partOf[id], i = order.indexOf(id);
  const prev = order[i - 1], next = order[i + 1];
  const root = '../';
  const tocHtml = toc.filter(t => t.depth <= 3).map(t => `<a class="toc-${t.depth}" href="#${t.id}">${esc(t.text)}</a>`).join('');
  const nav = (lid, dir) => lid ? `<a class="pn pn-${dir}" href="${lid}.html"><small>${dir === 'prev' ? '← 이전' : '다음 →'}</small><span>${lid.slice(1)}. ${esc(cur.lessons[lid].title)}</span></a>` : '<span></span>';
  return `${head(`${id.slice(1)}. ${L.title} · microDuck 강좌`, L.summary, root)}
<body class="lesson-page" data-lesson="${id}">
${sidebar(id, root)}
<main class="main">
<div class="lesson-wrap">
<article class="lesson">
<header class="lesson-head">
<div class="crumb"><a href="${root}index.html">강좌 홈</a> › ${p.no}부 ${esc(p.title)}</div>
<h1><span class="lno">${id.slice(1)}</span>${esc(L.title)}</h1>
<p class="lead">${esc(L.summary)}</p>
<div class="meta"><span>⏱ ${L.duration}분</span><span>📶 ${esc(L.level)}</span><label class="done-toggle"><input type="checkbox" id="doneChk"> 학습 완료</label></div>
</header>
${body}
<nav class="prevnext">${nav(prev, 'prev')}${nav(next, 'next')}</nav>
</article>
<aside class="toc"><div class="toc-title">이 페이지</div>${tocHtml}</aside>
</div>
</main>
</body>
</html>
`;
}

function indexPage() {
  const root = './';
  const total = order.reduce((s, id) => s + cur.lessons[id].duration, 0);
  const parts = cur.parts.map(p => `<section class="part"><h2><span class="part-no">${p.no}부</span>${esc(p.title)}</h2>
<div class="cards">${p.lessons.map(id => { const L = cur.lessons[id]; return `<a class="card" href="lessons/${id}.html" data-slug="${id}"><div class="card-top"><span class="card-no">${id.slice(1)}</span><span class="card-meta">${L.duration}분 · ${esc(L.level)}</span><span class="card-done">✓</span></div><h3>${esc(L.title)}</h3><p>${esc(L.summary)}</p></a>`; }).join('')}</div></section>`).join('\n');
  return `${head('microDuck 강좌 — 시뮬레이터 내장 이족 로봇·강화학습 실습', cur.subtitle, root)}
<body class="home-page">
${sidebar('', root)}
<main class="main">
<div class="home">
<section class="hero">
<div class="hero-text">
<div class="eyebrow">비공식 인터랙티브 강좌</div>
<h1>microDuck으로 배우는<br>이족 보행 로봇과 강화학습</h1>
<p>Pollen Robotics의 오픈소스 이족 로봇 <b>microDuck</b>을 브라우저 안의 MuJoCo 물리 시뮬레이터로 직접 움직이며 배웁니다. 레슨 안에 시뮬레이터가 내장되어 있어 읽고 바로 실습하고, Python Playground에서 프로그램을 작성하고, 강화학습으로 균형과 자세를 학습시킵니다.</p>
<div class="hero-btns"><a class="btn btn-primary btn-lg" href="lessons/l01.html">1강부터 시작</a><a class="btn btn-lg" href="simulator.html">시뮬레이터 열기</a><a class="btn btn-lg" href="playground.html">Playground</a></div>
<div class="hero-stats"><span><b>${order.length}</b> 레슨</span><span><b>${Math.round(total / 60)}</b> 시간</span><span><b>${EXAMPLE_IDS.size}</b> Playground 예제</span><span><b>8</b> 시뮬레이터 메뉴</span></div>
</div>
<div class="hero-sim"><div class="simblock" data-opts="${esc(JSON.stringify({ panels: [], height: 380 }))}" style="--h:380px"><div class="simblock-cover">${DUCK(root, 'simblock-duck')}<button type="button" class="btn btn-primary simblock-go">▶ 로봇 불러오기</button><div class="simblock-note">MuJoCo WASM · 실물과 같은 MJCF·정책·50 Hz 제어 루프</div></div></div></div>
</section>
<section class="features">
<div class="feat"><div class="fi">🦿</div><h3>내장 시뮬레이터</h3><p>조작·시나리오·관절·회로·텔레메트리·스크립트·강화학습·기술 문서 8개 메뉴를 레슨 속에서 바로 씁니다.</p></div>
<div class="feat"><div class="fi">🐍</div><h3>Python Playground</h3><p>Pyodide로 브라우저에서 Python을 실행해 로봇을 프로그래밍합니다. ${EXAMPLE_IDS.size}개 예제 제공.</p></div>
<div class="feat"><div class="fi">🧠</div><h3>강화학습</h3><p>관측·행동·보상·PPO를 배우고, 브라우저에서 정책을 학습해 시뮬레이터에 배포합니다.</p></div>
<div class="feat"><div class="fi">⚙️</div><h3>실물과 같은 구조</h3><p>XL330 BAM 서보 모델, robotd 상태 머신, Dynamixel 버스, 배터리 모델까지 재현합니다.</p></div>
</section>
${parts}
<footer class="home-foot">이 강좌는 비공식 학습 자료이며 Pollen Robotics와 관련이 없습니다. 코드 Apache-2.0 · microDuck 메시 CC BY-NC-SA 4.0 © Pollen Robotics (비상업). <a href="https://github.com/samcho93/studyMicroDuck">GitHub</a></footer>
</div>
</main>
</body>
</html>
`;
}

// ---------- run ----------
const outDir = resolve(ROOT, 'lessons');
if (!CHECK && !existsSync(outDir)) mkdirSync(outDir);
const present = existsSync(resolve(ROOT, 'content/lessons')) ? readdirSync(resolve(ROOT, 'content/lessons')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)) : [];
for (const f of present) if (!cur.lessons[f]) warnings.push(`content/lessons/${f}.md is not in curriculum.json`);
let built = 0;
for (const id of order) {
  const p = resolve(ROOT, 'content/lessons', id + '.md');
  let src;
  if (!existsSync(p)) {
    (CHECK ? errors : warnings).push(`${id}: content/lessons/${id}.md missing`);
    src = REQUIRED.map(s => `## ${s}\n\n준비 중입니다.\n`).join('\n');
  } else src = readFileSync(p, 'utf8');
  const { html, toc } = render(id, src, '../');
  if (!CHECK) writeFileSync(resolve(outDir, id + '.html'), lessonPage(id, html, toc));
  built++;
}
if (!CHECK) writeFileSync(resolve(ROOT, 'index.html'), indexPage());
for (const w of warnings) console.warn('warn:', w);
for (const e of errors) console.error('ERROR:', e);
console.log(`${CHECK ? 'checked' : 'built'} ${built} lessons${CHECK ? '' : ' + index.html'} · ${errors.length} errors · ${warnings.length} warnings`);
if (CHECK && errors.length) process.exit(1);

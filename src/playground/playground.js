// Python Playground: CodeMirror editor + Pyodide (main thread) + embedded microDuck simulator.
// Python talks to the simulator through src/playground/bridge.js, wrapped by the `microduck` module.
import '../site/site.css';
import { EditorView, basicSetup } from 'codemirror';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { python } from '@codemirror/lang-python';
import { oneDark } from '@codemirror/theme-one-dark';
import { mountDuckSim } from '../embed/ducksim.js';
import { createBridge } from './bridge.js';
import { EXAMPLES, GROUPS } from './examples.js';
import microduckPy from './microduck.py?raw';

const PYODIDE_VERSION = '0.29.5';
const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const STORE = 'smd-playground-code';

const $ = (id) => document.getElementById(id);
const out = $('out'), status = $('pgStatus'), runBtn = $('runBtn'), stopBtn = $('stopBtn');
const setStatus = (t, cls = '') => { status.textContent = t; status.className = 'pg-status ' + cls; };

// ---------------- output ----------------
function print(text, kind = '') {
  const s = document.createElement('span');
  if (kind) s.className = kind;
  s.textContent = text;
  out.append(s);
  out.scrollTop = out.scrollHeight;
}
const PALETTE = ['#2563eb', '#e7a614', '#16a34a', '#dc2626', '#9333ea', '#0891b2', '#db2777', '#65a30d'];
function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888'; }
function newCanvas(h = 240) {
  const c = document.createElement('canvas');
  c.className = 'pg-chart';
  const w = Math.min(760, out.clientWidth - 30);
  const dpr = devicePixelRatio || 1;
  c.width = w * dpr; c.height = h * dpr; c.style.height = h + 'px';
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  out.append(c, document.createTextNode('\n'));
  out.scrollTop = out.scrollHeight;
  return { g, w, h };
}
const nice = (v) => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
function plot(spec) {
  spec = spec?.toJs ? spec.toJs({ dict_converter: Object.fromEntries }) : spec;
  const names = Object.keys(spec.series);
  if (!names.length) return;
  const n = Math.max(...names.map(k => spec.series[k].length));
  const xs = spec.x && spec.x.length ? spec.x : Array.from({ length: n }, (_, i) => i);
  const { g, w, h } = newCanvas();
  const L = 56, R = 12, T = spec.title ? 28 : 12, B = 34 + 16 * Math.ceil(names.length / 4);
  let ymin = Infinity, ymax = -Infinity;
  for (const k of names) for (const v of spec.series[k]) if (Number.isFinite(v)) { ymin = Math.min(ymin, v); ymax = Math.max(ymax, v); }
  if (!Number.isFinite(ymin)) { ymin = 0; ymax = 1; }
  if (ymax - ymin < 1e-9) { ymin -= 0.5; ymax += 0.5; }
  const pad = (ymax - ymin) * 0.06; ymin -= pad; ymax += pad;
  const xmin = Math.min(...xs), xmax = Math.max(...xs) || 1;
  const X = (x) => L + (x - xmin) / ((xmax - xmin) || 1) * (w - L - R);
  const Y = (y) => T + (1 - (y - ymin) / (ymax - ymin)) * (h - T - B);
  const fg = cssVar('--text'), dim = cssVar('--text-faint'), grid = cssVar('--border-soft');
  g.font = '11px ' + cssVar('--mono'); g.fillStyle = dim; g.strokeStyle = grid; g.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const v = ymin + (ymax - ymin) * i / 4, y = Y(v);
    g.beginPath(); g.moveTo(L, y); g.lineTo(w - R, y); g.stroke();
    g.textAlign = 'right'; g.fillText(nice(v), L - 6, y + 4);
  }
  g.textAlign = 'center';
  for (let i = 0; i <= 5; i++) { const v = xmin + (xmax - xmin) * i / 5; g.fillText(nice(v), X(v), h - B + 16); }
  if (spec.xname) { g.textAlign = 'right'; g.fillText(spec.xname, w - R, h - B + 28); }
  if (ymin < 0 && ymax > 0) { g.strokeStyle = dim; g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(w - R, Y(0)); g.stroke(); }
  names.forEach((k, si) => {
    const ys = spec.series[k];
    g.strokeStyle = PALETTE[si % PALETTE.length]; g.lineWidth = 1.8; g.beginPath();
    let started = false;
    ys.forEach((v, i) => { if (!Number.isFinite(v)) { started = false; return; } const px = X(xs[i]), py = Y(v); if (!started) { g.moveTo(px, py); started = true; } else g.lineTo(px, py); });
    g.stroke();
    if (ys.length < 40) { g.fillStyle = g.strokeStyle; ys.forEach((v, i) => { if (Number.isFinite(v)) { g.beginPath(); g.arc(X(xs[i]), Y(v), 2.5, 0, 7); g.fill(); } }); }
    const lx = L + (si % 4) * ((w - L) / 4), ly = h - B + 36 + 16 * Math.floor(si / 4);
    g.fillStyle = PALETTE[si % PALETTE.length]; g.fillRect(lx, ly - 8, 14, 3);
    g.fillStyle = fg; g.textAlign = 'left'; g.fillText(k, lx + 18, ly - 3);
  });
  if (spec.title) { g.fillStyle = fg; g.font = 'bold 13px ' + cssVar('--sans'); g.textAlign = 'left'; g.fillText(spec.title, L, 18); }
}
function bar(spec) {
  spec = spec?.toJs ? spec.toJs({ dict_converter: Object.fromEntries }) : spec;
  const keys = Object.keys(spec.values), vals = keys.map(k => spec.values[k]);
  const rowH = 22, T = spec.title ? 30 : 10;
  const { g, w, h } = newCanvas(T + keys.length * rowH + 12);
  const fg = cssVar('--text'), dim = cssVar('--text-faint');
  const labelW = Math.min(220, 12 + Math.max(...keys.map(k => k.length)) * 7.5);
  const vmax = Math.max(1e-9, ...vals.map(Math.abs));
  const hasNeg = vals.some(v => v < 0);
  const x0 = hasNeg ? labelW + (w - labelW - 70) / 2 : labelW + 4, span = hasNeg ? (w - labelW - 70) / 2 : (w - labelW - 70);
  g.font = '12px ' + cssVar('--mono');
  keys.forEach((k, i) => {
    const y = T + i * rowH, v = vals[i], len = Math.abs(v) / vmax * span;
    g.fillStyle = fg; g.textAlign = 'right'; g.fillText(k, labelW - 6, y + 15);
    g.fillStyle = v >= 0 ? '#16a34a' : '#dc2626';
    g.fillRect(v >= 0 ? x0 : x0 - len, y + 4, Math.max(1, len), rowH - 8);
    g.fillStyle = dim; g.textAlign = 'left'; g.fillText(nice(v), (v >= 0 ? x0 + len : x0) + 5, y + 15);
  });
  if (hasNeg) { g.strokeStyle = dim; g.beginPath(); g.moveTo(x0, T); g.lineTo(x0, h - 8); g.stroke(); }
  if (spec.title) { g.fillStyle = fg; g.font = 'bold 13px ' + cssVar('--sans'); g.textAlign = 'left'; g.fillText(spec.title, 10, 18); }
}

// ---------------- editor ----------------
const params = new URLSearchParams(location.search);
let initial = null, initialEx = null;
const m = location.hash.match(/code=([\w-]+)/);
if (m) {
  try { const b = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')); initial = new TextDecoder().decode(Uint8Array.from(b, ch => ch.charCodeAt(0))); } catch { /* ignore */ }
}
if (!initial && params.get('ex')) initialEx = EXAMPLES.find(e => e.id === params.get('ex'));
if (!initial && !initialEx) { initial = localStorage.getItem(STORE); if (!initial) initialEx = EXAMPLES[0]; }

const sel = $('exSel');
sel.append(new Option(m ? '(레슨에서 가져온 코드)' : '예제 선택…', ''));
for (const [gid, gname] of GROUPS) {
  const og = document.createElement('optgroup'); og.label = gname;
  EXAMPLES.filter(e => e.group === gid).forEach((e, i) => og.append(new Option(`${e.title}`, e.id)));
  sel.append(og);
}
const editor = new EditorView({
  doc: initialEx ? initialEx.code : initial,
  extensions: [basicSetup, python(), oneDark, keymap.of([indentWithTab, { key: 'Mod-Enter', run: () => { runCode(); return true; } }]),
    EditorView.updateListener.of(u => { if (u.docChanged) localStorage.setItem(STORE, u.state.doc.toString()); })],
  parent: $('editor'),
});
function showExample(ex) {
  $('exInfo').innerHTML = ex ? `<b>${ex.title}</b> — ${ex.desc}` : '코드를 작성하고 <b>▶ 실행</b>(Ctrl+Enter)을 누르세요. 위 목록에서 예제를 고를 수 있습니다.';
}
if (initialEx) { sel.value = initialEx.id; showExample(initialEx); } else showExample(null);
sel.onchange = () => {
  const ex = EXAMPLES.find(e => e.id === sel.value);
  if (!ex) return;
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: ex.code } });
  showExample(ex);
  history.replaceState(null, '', `?ex=${ex.id}`);
};
$('clearBtn').onclick = () => { out.textContent = ''; };
$('shareBtn').onclick = async () => {
  const code = editor.state.doc.toString();
  const b = btoa(String.fromCharCode(...new TextEncoder().encode(code))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const url = `${location.origin}${location.pathname}#code=${b}`;
  try { await navigator.clipboard.writeText(url); setStatus('링크를 복사했습니다', 'ok'); } catch { prompt('링크', url); }
};

// ---------------- simulator + pyodide ----------------
setStatus('시뮬레이터와 Python 로딩 중…', 'busy');
const simReady = mountDuckSim($('sim'), { height: $('sim').clientHeight || 480, panels: ['telemetry', 'joints', 'control', 'scenario', 'rl'], tab: 'telemetry', sideHidden: true });
const ui = {
  print: (s, err) => print(String(s) + '\n', err ? 'err' : ''),
  plot, bar,
  showPanel: (id) => { simReady.then(a => { a.root.classList.remove('ds-sidehidden'); a.activateTab(id); }); },
};
let bridge = null, pyodide = null, running = false;

async function loadPython() {
  const { loadPyodide } = await import(/* @vite-ignore */ PYODIDE_URL + 'pyodide.mjs');
  const py = await loadPyodide({ indexURL: PYODIDE_URL });
  py.setStdout({ batched: (s) => print(s + '\n') });
  py.setStderr({ batched: (s) => print(s + '\n', 'err') });
  return py;
}

Promise.all([simReady, loadPython()]).then(([app, py]) => {
  app.keepRunning = true;
  addEventListener('resize', () => { app.root.style.height = $('sim').clientHeight + 'px'; });
  new ResizeObserver(() => { app.root.style.height = $('sim').clientHeight + 'px'; }).observe($('sim'));
  bridge = createBridge(app, ui);
  window.duckBridge = bridge;
  pyodide = py;
  py.registerJsModule('_duckbridge', bridge);
  py.FS.writeFile('/home/pyodide/microduck.py', microduckPy);
  py.runPython('import sys; sys.path.insert(0, "/home/pyodide")');
  runBtn.disabled = false;
  setStatus(`준비 완료 · Python ${py.version}`, 'ok');
  print('Python(Pyodide) 준비 완료. ▶ 실행 또는 Ctrl+Enter 로 코드를 실행합니다.\n', 'sys');
}).catch((err) => {
  console.error(err);
  setStatus('로딩 실패: ' + err.message, 'err');
  print('로딩 실패: ' + err.message + '\n인터넷 연결(cdn.jsdelivr.net)을 확인하고 새로고침하세요.\n', 'err');
});

function cleanTraceback(msg) {
  const lines = msg.split('\n');
  const keep = [];
  let skip = false;
  for (const l of lines) {
    if (/^\s+File "\/lib\/python|^\s+File "<exec>", line \d+, in <module>$|_pyodide|pyodide\/|webloop\.py|File "\/home\/pyodide\/microduck\.py"/.test(l)) { skip = true; continue; }
    if (skip && /^\s{4}\S/.test(l)) { skip = false; continue; }
    skip = false;
    keep.push(l.replace('File "<exec>"', '코드'));
  }
  return keep.join('\n');
}

async function runCode() {
  if (!pyodide || running) return;
  running = true; runBtn.disabled = true;
  const code = editor.state.doc.toString();
  print(`\n▶ 실행 (${new Date().toLocaleTimeString()})\n`, 'sys');
  setStatus('실행 중…', 'busy');
  bridge.begin();
  const t0 = performance.now();
  let globals;
  try {
    await pyodide.loadPackagesFromImports(code, { messageCallback: (s) => print(s + '\n', 'sys') });
    globals = pyodide.globals.get('dict')();
    await pyodide.runPythonAsync(code, { globals, filename: '<exec>' });
    setStatus(`완료 (${((performance.now() - t0) / 1000).toFixed(1)} s)`, 'ok');
    print(`✓ 완료 (${((performance.now() - t0) / 1000).toFixed(1)} s)\n`, 'sys');
  } catch (err) {
    const msg = String(err?.message || err);
    if (/Stopped|__stopped__|KeyboardInterrupt/.test(msg)) { print('■ 정지됨\n', 'sys'); setStatus('정지됨'); }
    else { print(cleanTraceback(msg) + '\n', 'err'); setStatus('오류', 'err'); }
  } finally {
    globals?.destroy?.();
    bridge.finish();
    running = false; runBtn.disabled = false;
  }
}
runBtn.onclick = runCode;
window.__pg = { editor, runCode, isRunning: () => running };
stopBtn.onclick = () => { bridge?.cancel(); if (!running) setStatus('정지 · 배포 정책 해제'); };

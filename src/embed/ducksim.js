// Embeddable microDuck simulator.
//
// One MuJoCo instance per page (WASM memory and the 50 MB of assets are not something to load twice),
// so the simulator is a singleton that can be *moved* between containers: a lesson with three
// "simulate here" blocks re-parents the same live robot into whichever block was opened last, and
// each block chooses its own side panels, scenario and robot variant.
//
//   import { mountDuckSim } from './embed/ducksim.js';
//   const app = await mountDuckSim(el, { panels: ['control', 'joints'], scenario: 'flat', height: 520 });
//
// The app object is the same one the full simulator uses (engine, ctl, elec, kin, viewer, rewards, ...).
import { SITE_ROOT } from '../site/base.js';
import './ducksim.css';
import loadMujoco from '@mujoco/mujoco';
import mujocoWasmUrl from '@mujoco/mujoco/mujoco.wasm?url';
import * as ort from 'onnxruntime-web/wasm';
import { Engine, quatToEuler } from '../sim/engine.js';
import { Electrical } from '../sim/electrical.js';
import { Kinematics } from '../sim/kinematics.js';
import { PolicyBank } from '../control/policy.js';
import { Controller } from '../control/controller.js';
import { Viewer } from '../render/viewer.js';
import { Input } from '../ui/input.js';
import { RewardMonitor } from '../rl/rewards.js';
import { h } from '../ui/dom.js';
import { buildControlPanel } from '../ui/panelControl.js';
import { buildScenarioPanel } from '../ui/panelScenario.js';
import { buildJointsPanel } from '../ui/panelJoints.js';
import { buildCircuitPanel } from '../ui/panelCircuit.js';
import { buildTelemetryPanel } from '../ui/panelTelemetry.js';
import { buildProgramPanel } from '../ui/panelProgram.js';
import { buildRLPanel } from '../ui/panelRL.js';
import { buildDocsPanel } from '../ui/panelDocs.js';
import { SCENARIOS, ROBOT_VARIANTS } from '../sim/scenes.js';

export const PANEL_DEFS = [
  ['control', '🎮 조작', buildControlPanel],
  ['scenario', '🌍 시나리오', buildScenarioPanel],
  ['joints', '🦿 관절·기구학', buildJointsPanel],
  ['circuit', '⚡ 회로·버스', buildCircuitPanel],
  ['telemetry', '📈 텔레메트리', buildTelemetryPanel],
  ['program', '💻 스크립트', buildProgramPanel],
  ['rl', '🧠 강화학습', buildRLPanel],
  ['docs', '📖 기술 문서', buildDocsPanel],
];
export const PANEL_IDS = PANEL_DEFS.map(d => d[0]);

const BASE = SITE_ROOT;
const fetchBytes = (url) => fetch(url).then(r => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.arrayBuffer(); }).then(b => new Uint8Array(b));

let bootPromise = null;
let app = null;

function buildShell() {
  const root = h('div', { class: 'ds', tabindex: '0' });
  root.innerHTML = `
    <div class="ds-top">
      <button data-id="play" title="재생/일시정지 (P)">⏸</button>
      <button data-id="step" title="1틱(20 ms) 진행">⏭</button>
      <button data-id="reset" title="리셋 (R)">⟲</button>
      <label class="ds-lbl">속도 <select data-id="speed"><option value="0.1">0.1×</option><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label>
      <label class="ds-lbl">장면 <select data-id="scene"></select></label>
      <label class="ds-lbl">로봇 <select data-id="variant"></select></label>
      <button data-id="side" class="ds-sidebtn" title="오른쪽 패널 접기/펴기">패널 ◧</button>
      <div class="ds-status" data-id="status"></div>
    </div>
    <div class="ds-main">
      <section class="ds-view" data-id="viewport">
        <div class="ds-hud" data-id="hud"></div>
        <div class="pip-label hidden" data-id="pipLabel">헤드 카메라 (head_camera site)</div>
        <div class="ds-loading" data-id="loading"><div class="spinner"></div><div data-id="loadingText">MuJoCo WASM 로딩 중…</div></div>
        <div class="ds-help">클릭 후 키보드 조종 · W/S 전후 · A/D 회전 · Q/E 옆걸음 · Enter 시작 · 드래그 회전 · 휠 줌 · <b>Shift+드래그</b> 밀기</div>
        <div class="ds-focus" data-id="focus">클릭하면 키보드로 조종할 수 있습니다</div>
      </section>
      <aside class="ds-side" data-id="side">
        <nav class="ds-tabs" data-id="tabs"></nav>
        <div class="ds-tabbody" data-id="tabBody"></div>
      </aside>
    </div>`;
  return root;
}

async function boot() {
  const root = buildShell();
  const $ = (id) => root.querySelector(`[data-id="${id}"]`);
  const a = app = {
    root, $, running: true, speed: 1, ticks: 0, uiDriving: false,
    emotions: {}, autoPush: { enabled: false, next: 4, range: 0.3 },
    batteryLinked: true, tofEnabled: false, tof: null, fps: 0, rtf: 1,
    panels: [], visible: true, lockstep: false, hooks: new Set(),
  };
  window.microduck = a;
  const setLoading = (t) => { $('loadingText').textContent = t; };
  a.setLoading = setLoading;
  a.keyboardActive = () => root.contains(document.activeElement);

  setLoading('MuJoCo WASM 로딩 중…');
  const mj = await loadMujoco({ locateFile: (p) => p.endsWith('.wasm') ? mujocoWasmUrl : p });
  a.mj = mj;
  setLoading('microDuck MJCF · 메시 로딩 중…');
  await Engine.loadAssets(mj, (p) => fetchBytes(`${BASE}assets/microduck/${p}`));
  const engine = a.engine = new Engine(mj);
  engine.load('groundcontact', 'flat');
  a.elec = new Electrical();
  a.kin = new Kinematics(engine);

  setLoading('정책 네트워크 로딩 중…');
  ort.env.wasm.numThreads = 1;
  a.ort = ort;
  a.policies = new PolicyBank(ort, BASE, (f) => fetchBytes(`${BASE}policies/${f}`));
  await a.policies.load('velstand');
  a.ctl = new Controller(engine, a.policies);
  a.rewards = new RewardMonitor(engine, a.ctl);
  ['sitstand', 'ground_pick', 'kick_left', 'kick_right', 'roulade', 'alpha_walking', 'alpha_stand'].forEach(n => a.policies.load(n).catch(console.error));

  a.viewer = new Viewer($('viewport'), engine);
  a.viewer.build();
  a.viewer.loadHiRes((n) => fetch(`${BASE}assets/microduck/visual/${n.replace(/\.stl$/, '.json')}`).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    JSON.parse(new TextDecoder().decode(await fetchBytes(`${BASE}assets/microduck/models.json`))).meshes).catch(console.warn);
  a.input = new Input(a);
  engine.on((ev) => { if (ev === 'load') { a.viewer.build(); a.viewer.swapHiRes?.(); a.kin.rebuild(); } });

  setLoading('감정 표현(emotions) 로딩 중…');
  const EMO = ['angry', 'curious', 'defiant', 'devastated', 'excited', 'impatient', 'laugh', 'mmh', 'mock', 'no', 'sad', 'yes', 'yes_fast'];
  await Promise.all(EMO.map(async n => {
    try { a.emotions[n] = (await (await fetch(`${BASE}emotions/${n}.json`)).json()).keyframes; } catch (e) { console.warn(e); }
  }));

  installAppMethods(a);
  buildPanels(a);
  wireTop(a);
  $('loading').classList.add('hidden');
  loop(a);
  return a;
}

function installAppMethods(a) {
  a.playEmotion = (name) => {
    const keys = a.emotions[name];
    if (!keys) return false;
    a.ctl.playEmotion(name, keys);
    if (a.sound !== false) { try { const au = new Audio(`${BASE}emotions/${name}.wav`); au.volume = 0.6; au.play().catch(() => {}); } catch (e) { /* ignore */ } }
    return true;
  };
  a.resetScene = (pose = 'stand') => {
    a.engine.reset(pose);
    const c = a.ctl;
    c.lastAction.fill(0); c.prevTargets.set(a.engine.q); c.skill = null; c.emotion = null;
    c.sit = pose === 'sit' ? 'seated' : 'standing'; c.fallTimer = 0; c.fallen = false; c.armed = 0;
    if (c.state !== 'off' && c.state !== 'manual') c.state = 'policy';
    if (c.state === 'manual') c.manualTargets.set(a.engine.q);
    a.engine.bam.torqueEnabled.fill(c.state === 'off' ? 0 : 1);
    a.rewards.reset();
    a.viewer.trail = [];
  };
  a.loadWorld = (variant, scenario, opts) => {
    a.engine.load(variant, scenario, opts);
    a.ctl.mode = variant.startsWith('rollers') ? 'roller' : 'walk';
    if (a.ctl.mode === 'roller') { a.policies.load('roller'); a.policies.load('crouch'); }
    a.resetScene('stand');
    syncSelects(a);
  };
  a.togglePause = (on) => {
    a.running = on ?? !a.running;
    a.$('play').textContent = a.running ? '⏸' : '▶';
  };
  a.togglePip = () => { a.viewer.pip.enabled = !a.viewer.pip.enabled; a.$('pipLabel').classList.toggle('hidden', !a.viewer.pip.enabled); };
  a.toast = (msg) => { console.log(msg); a.ctl?.log(msg); };
  /** one 20 ms control tick + 4 physics substeps */
  a.tick = async () => {
    const e = a.engine, c = a.ctl;
    a.input.poll(0.02);
    if (a.autoPush.enabled && c.t >= a.autoPush.next) {
      const th = Math.random() * Math.PI * 2, r = a.autoPush.range;
      e.velocityPush(r * Math.cos(th) * Math.random(), r * Math.sin(th) * Math.random());
      a.autoPush.next = c.t + 3 + Math.random() * 3;
      c.log(`외란 push (±${r} m/s)`);
    }
    if (a.scriptHook) a.scriptHook();
    for (const f of a.hooks) { try { f('pre'); } catch (err) { console.error(err); } }
    await c.step();
    for (let s = 0; s < 4; s++) {
      a.viewer.applyDrag();
      e.physicsStep();
      const ocv = a.elec.update(e.bam, 0.005, Math.abs(c.mouth + 0.087) > 0.01 ? 0.05 : 0.0);
      if (a.batteryLinked) e.bam.vin = ocv;
    }
    a.rewards.step(0.02);
    if (a.tofEnabled && a.ticks % 3 === 0) a.tof = a.kin.tof();
    a.ticks++;
    for (const p of a.panels) p.tick?.();
    for (const f of a.hooks) { try { f('post'); } catch (err) { console.error(err); } }
  };
}

function syncSelects(a) {
  a.$('scene').value = a.engine.scenario;
  a.$('variant').value = a.engine.variant;
}

function buildPanels(a) {
  const tabs = a.$('tabs'), body = a.$('tabBody');
  for (const [id, label, fn] of PANEL_DEFS) {
    const p = fn(a); p.id = id;
    p.el.classList.add('hidden');
    body.append(p.el);
    const b = h('button', { onclick: () => activate(id) }, label);
    p.button = b; tabs.append(b);
    a.panels.push(p);
  }
  function activate(id) {
    for (const p of a.panels) { const on = p.id === id; p.el.classList.toggle('hidden', !on); p.button.classList.toggle('active', on); p.visible = on; if (on) p.show?.(); }
    a.activePanel = id;
  }
  a.activateTab = activate;
  /** show only some tabs (lesson blocks pick the panels that the lesson talks about) */
  a.setPanels = (ids) => {
    const list = ids === 'all' || !ids ? PANEL_IDS : ids.filter(x => PANEL_IDS.includes(x));
    for (const p of a.panels) p.button.classList.toggle('hidden', !list.includes(p.id));
    a.root.classList.toggle('ds-noside', list.length === 0);
    if (list.length) activate(list.includes(a.activePanel) ? a.activePanel : list[0]);
  };
}

function wireTop(a) {
  const $ = a.$;
  $('play').onclick = () => a.togglePause();
  $('step').onclick = async () => { if (a.running) a.togglePause(false); await a.tick(); };
  $('reset').onclick = () => a.resetScene();
  $('speed').onchange = (ev) => { a.speed = parseFloat(ev.target.value); };
  const sc = $('scene');
  for (const [k, v] of Object.entries(SCENARIOS)) sc.append(h('option', { value: k }, v.label || k));
  sc.onchange = () => a.loadWorld(a.engine.variant, sc.value);
  const vs = $('variant');
  for (const [k, v] of Object.entries(ROBOT_VARIANTS)) vs.append(h('option', { value: k }, v.label || k));
  vs.onchange = () => a.loadWorld(vs.value, a.engine.scenario);
  syncSelects(a);
  $('side').onclick = () => a.root.classList.toggle('ds-sidehidden');
  a.root.addEventListener('focusin', () => a.root.classList.add('ds-focused'));
  a.root.addEventListener('focusout', () => { if (!a.root.contains(document.activeElement)) a.root.classList.remove('ds-focused'); });
  $('viewport').addEventListener('pointerdown', () => { if (document.activeElement !== a.root && !a.root.contains(document.activeElement)) a.root.focus({ preventScroll: true }); });
  // pause the physics and the renderer while the simulator is scrolled out of view
  new IntersectionObserver((ents) => { for (const en of ents) a.visible = en.isIntersecting; }, { threshold: 0.02 }).observe(a.root);
}

function loop(a) {
  let last = performance.now(), debt = 0, busy = false, frames = 0, fpsT = last, simAcc = 0;
  const frame = async (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!a.visible && !a.keepRunning) return;
    frames++;
    if (now - fpsT > 500) { a.fps = frames * 1000 / (now - fpsT); a.rtf = simAcc / ((now - fpsT) / 1000); frames = 0; simAcc = 0; fpsT = now; }
    if (!busy && a.running && !a.lockstep) {
      busy = true;
      debt += dt * a.speed;
      let n = 0;
      const t0 = performance.now();
      while (debt >= 0.02 && n < 25 && performance.now() - t0 < 30) { await a.tick(); debt -= 0.02; n++; simAcc += 0.02; }
      if (debt > 0.2) debt = 0;
      busy = false;
    }
    const v = a.viewer;
    v.mouth = a.ctl.mouth;
    v.update();
    v.updateCommandArrows(a.ctl.cmd.twist, quatToEuler(a.engine.trunkQuat())[2]);
    v.drawTof(a.tofEnabled && a.tof ? a.tof.rays : null);
    v.render();
    updateHud(a);
    for (const p of a.panels) if (p.visible && !a.root.classList.contains('ds-sidehidden')) p.update?.(now);
    for (const f of a.frameHooks || []) f(now);
  };
  requestAnimationFrame(frame);
}

function updateHud(a) {
  const e = a.engine, c = a.ctl, el = a.elec;
  const [roll, pitch, yaw] = quatToEuler(e.trunkQuat()).map(x => x * 180 / Math.PI);
  const v = e.baseLinVelBody();
  const p = e.trunkPos();
  const deg = (x) => x.toFixed(0) + '°';
  a.$('hud').innerHTML = `
    <div><span class="k">policy </span><span class="net">${c.netName}</span> <span class="k">state</span> <span class="v">${c.state}${c.sit !== 'standing' ? ' / ' + c.sit : ''}${c.skill ? ' / ' + c.skill.name : ''}${c.emotion ? ' / ' + c.emotion.name : ''}</span></div>
    <div><span class="k">cmd </span><span class="v">vx ${c.cmd.twist[0].toFixed(2)} vy ${c.cmd.twist[1].toFixed(2)} ωz ${c.cmd.twist[2].toFixed(2)}</span></div>
    <div><span class="k">vel </span><span class="v">vx ${v[0].toFixed(2)} vy ${v[1].toFixed(2)} ωz ${e.gyro()[2].toFixed(2)}</span></div>
    <div><span class="k">rpy </span><span class="v">${deg(roll)} ${deg(pitch)} ${deg(yaw)}</span> <span class="k">z</span> <span class="v">${(p[2] * 100).toFixed(1)} cm</span></div>
    <div><span class="k">batt </span><span class="v">${el.packV.toFixed(2)} V ${(el.soc * 100).toFixed(0)}% ${el.packI.toFixed(2)} A</span></div>
    ${c.fallen ? '<div style="color:#ff453a;font-weight:700">⚠ FALLEN</div>' : ''}`;
  a.$('status').innerHTML = `<span>t <b>${c.t.toFixed(1)} s</b></span><span>RTF <b class="${a.rtf < 0.9 * a.speed ? 'warn' : 'ok'}">${a.rtf.toFixed(2)}×</b></span><span>FPS <b>${a.fps.toFixed(0)}</b></span><span>${e.actuatorMode === 'bam' ? 'BAM M6' : 'ideal PD'}</span>`;
}

/** Load (once) and place the simulator into `container`. Options:
 *  panels: array of panel ids, 'all' or [] · tab: initially open panel · scenario · variant
 *  height: px · pose: 'stand'|'sit' · follow: camera follows robot */
export async function mountDuckSim(container, opts = {}) {
  if (!bootPromise) {
    // the shell exists synchronously only after boot starts, so show it right away for the loading text
    bootPromise = boot();
    container.append(app.root);
    app.root.style.height = (opts.height || 540) + 'px';
    app.root.classList.toggle('ds-noside', Array.isArray(opts.panels) && opts.panels.length === 0);
  }
  const a = await bootPromise;
  if (a.root.parentElement !== container) { container.innerHTML = ''; container.append(a.root); }
  a.root.style.height = (opts.height || 540) + 'px';
  a.setPanels(opts.panels ?? 'all');
  if (opts.tab) a.activateTab(opts.tab);
  if ((opts.variant && opts.variant !== a.engine.variant) || (opts.scenario && opts.scenario !== a.engine.scenario)) {
    a.loadWorld(opts.variant || a.engine.variant, opts.scenario || a.engine.scenario);
  }
  if (opts.follow != null) a.viewer.follow = opts.follow;
  a.root.classList.toggle('ds-sidehidden', !!opts.sideHidden);
  requestAnimationFrame(() => a.viewer.resize());
  return a;
}

export function getDuckSim() { return bootPromise; }

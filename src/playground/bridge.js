// JS side of the Playground's `microduck` Python module (src/playground/microduck.py).
// Every function here works on the embedded simulator `app` (src/embed/ducksim.js). Values going to
// Python are plain JSON-like objects (converted with .to_py() on the Python side).
import { SITE_ROOT } from '../site/base.js';
import { JOINTS, DEFAULT_POSE, PAD_LIMITS } from '../sim/constants.js';
import { quatToEuler } from '../sim/engine.js';
import { DuckEnv } from '../rl/env.js';
import { REWARD_TERMS } from '../rl/rewards.js';
import { makeJsPolicy } from '../rl/ppo.js';
import { applyDR, clearDR } from '../ui/panelScenario.js';
import { SCENARIOS, ROBOT_VARIANTS } from '../sim/scenes.js';

const SKILLS = ['kick_left', 'kick_right', 'ground_pick', 'roulade', 'crouch'];
const r3 = (a) => Array.from(a, x => +x);

export function createBridge(app, ui) {
  const c = () => app.ctl, e = () => app.engine;
  const run = { cancelled: false, lastYield: performance.now(), id: 0 };
  const waiters = new Set();
  const envs = new Set();

  // ---------- run control ----------
  function check() {
    if (run.cancelled) throw new Error('__stopped__');
    if (performance.now() - run.lastYield > 10000) {
      run.lastYield = performance.now();
      throw new Error('await 없이 10초 넘게 실행되었습니다. 긴 루프 안에 await md.frame() 또는 await sim.wait(...) 를 넣으세요.');
    }
  }
  const yielded = () => { run.lastYield = performance.now(); if (run.cancelled) throw new Error('__stopped__'); };
  function waitUntil(pred) {
    return new Promise((res, rej) => { const w = { pred, res, rej }; waiters.add(w); });
  }
  const flush = () => { for (const w of [...waiters]) { let ok = false; try { ok = w.pred(); } catch (err) { waiters.delete(w); w.rej(err); continue; } if (ok) { waiters.delete(w); w.res(); } } };
  app.hooks.add((phase) => { if (phase === 'post') flush(); });
  // md.rpc imitates robotd: robot.enable runs homing → policy by itself, and a twist sent with
  // robot.move lapses after 500 ms unless it is re-sent (deadman). robot.move() keeps it alive.
  const rpcLink = { moveT: null, enable: false };
  app.hooks.add((phase) => {
    if (phase !== 'post') return;
    const C = c();
    if (rpcLink.enable && C.state === 'hold') { C.enablePolicy(); rpcLink.enable = false; }
    else if (rpcLink.enable && C.state !== 'homing') rpcLink.enable = false;
    if (rpcLink.moveT !== null && C.t - rpcLink.moveT > 0.5) { C.move(0, 0, 0); rpcLink.moveT = null; C.log?.('deadman: no robot.move for 500 ms → stop'); }
  });
  (app.frameHooks ||= []).push(() => { if (!app.running || app.lockstep) flush(); });

  function begin() {
    run.cancelled = false; run.id++; run.lastYield = performance.now();
    if (!app.running) app.togglePause(true);
  }
  function cancel() {
    run.cancelled = true;
    for (const w of waiters) w.rej(new Error('__stopped__'));
    waiters.clear();
    finish();
    if (app.ctl.walkSlot === 'custom' && app.policies.customActive === 'python') app.ctl.walkSlot = 'velstand';
    app.ctl.move(0, 0, 0);
  }
  function finish() {
    for (const env of envs) closeEnv(env);
    app.lockstep = false;
  }

  // ---------- helpers ----------
  const jointsDict = (arr) => Object.fromEntries(JOINTS.map((n, i) => [n, +arr[i]]));
  const toQ = (q) => {
    if (q == null) return Array.from(e().q);
    if (Array.isArray(q) || ArrayBuffer.isView(q)) return Array.from(q);
    const out = Float64Array.from(DEFAULT_POSE);
    for (const [k, v] of Object.entries(q)) { const i = JOINTS.indexOf(k); if (i < 0) throw new Error(`알 수 없는 관절 이름: ${k}`); out[i] = v; }
    return Array.from(out);
  };
  function state() {
    const E = e(), C = c();
    const rpy = quatToEuler(E.trunkQuat()).map(x => x * 180 / Math.PI);
    const fc = E.footContacts();
    const vb = E.baseLinVelBody(), g = E.gyro();
    return {
      t: C.t, mode: C.state, policy: C.netName, sit: C.sit, skill: C.skill?.name ?? null, emotion: C.emotion?.name ?? null, fallen: C.fallen,
      cmd: r3(C.cmd.twist), vel: [vb[0], vb[1], g[2]], rpy, pos: r3(E.trunkPos()), gyro: r3(g), gravity: r3(E.projectedGravity()),
      joints: jointsDict(E.q), targets: jointsDict(C.targets), contacts: { left: fc.left > 0, right: fc.right > 0 },
      battery: { v: app.elec.packV, i: app.elec.packI, soc: app.elec.soc },
    };
  }
  function sample(keys) {
    const E = e(), C = c();
    const out = {};
    let rpy, vb, fc;
    for (const k of keys) {
      switch (k) {
        case 't': out[k] = C.t; break;
        case 'vx': case 'vy': vb ||= E.baseLinVelBody(); out[k] = vb[k === 'vx' ? 0 : 1]; break;
        case 'wz': out[k] = E.gyro()[2]; break;
        case 'cmd_vx': out[k] = C.cmd.twist[0]; break;
        case 'cmd_vy': out[k] = C.cmd.twist[1]; break;
        case 'cmd_wz': out[k] = C.cmd.twist[2]; break;
        case 'roll': case 'pitch': case 'yaw': rpy ||= quatToEuler(E.trunkQuat()); out[k] = rpy[['roll', 'pitch', 'yaw'].indexOf(k)] * 180 / Math.PI; break;
        case 'x': case 'y': case 'z': out[k] = E.trunkPos()['xyz'.indexOf(k)]; break;
        case 'batt_v': out[k] = app.elec.packV; break;
        case 'batt_i': out[k] = app.elec.packI; break;
        case 'soc': out[k] = app.elec.soc; break;
        case 'reward': out[k] = app.rewards.total / 0.02; break;
        case 'fallen': out[k] = C.fallen ? 1 : 0; break;
        default: {
          let m;
          if ((m = k.match(/^contact:(left|right)$/))) { fc ||= E.footContacts(); out[k] = fc[m[1]] > 0 ? 1 : 0; break; }
          if ((m = k.match(/^(dq|target):(.+)$/))) { const i = JOINTS.indexOf(m[2]); if (i < 0) throw new Error('알 수 없는 키: ' + k); out[k] = m[1] === 'dq' ? E.dq[i] : C.targets[i]; break; }
          const i = JOINTS.indexOf(k);
          if (i < 0) throw new Error(`md.record: 알 수 없는 키 "${k}"`);
          out[k] = E.q[i];
        }
      }
    }
    return out;
  }

  // ---------- env ----------
  function makeEnv(task, opts) {
    if (!['balance', 'head', 'walk'].includes(task)) throw new Error('task 는 balance | head | walk 중 하나입니다');
    const o = { actionScale: opts.action_scale ?? 0.5, episodeS: opts.episode_s ?? 10, dr: opts.dr ?? true, pushMax: opts.push_max ?? 0.15 };
    let env;
    if (opts.render !== false) {
      env = Object.create(DuckEnv.prototype);
      Object.assign(env, {
        task, e: app.engine, actionScale: o.actionScale, maxT: o.episodeS, dr: o.dr, pushMax: o.pushMax,
        lastAction: new Float32Array(14), prevAction: new Float32Array(14), cmd: new Float32Array(13), live: true,
      });
      app.lockstep = true;
      app.engine.bam.torqueEnabled.fill(1);
    } else {
      env = new DuckEnv(app.mj, task, { ...o, variant: 'walk' });
    }
    envs.add(env);
    return env;
  }
  function closeEnv(env) {
    if (!envs.has(env)) return;
    envs.delete(env);
    if (env.live) {
      const E = app.engine;
      E.bam.kpScale.fill(1);
      app.lockstep = [...envs].some(x => x.live);
      if (!app.lockstep) { if (c().state === 'off') c().state = 'policy'; app.resetScene('stand'); }
    } else {
      try { env.e.data?.delete(); env.e.model?.delete(); } catch { /* ignore */ }
    }
  }

  // ---------- PPO (worker) ----------
  let worker = null;
  function trainPPO(opts, onProgress) {
    return new Promise((resolve, reject) => {
      worker?.terminate();
      worker = new Worker(new URL('../rl/worker.js', import.meta.url), { type: 'module' });
      const o = { task: opts.task || 'balance', nEnvs: opts.envs || 16, steps: 24, iters: opts.iters || 100, cfg: { lr: opts.lr || 5e-4, hidden: opts.hidden || [128, 64] }, snapEvery: 0 };
      const stopIt = setInterval(() => { if (run.cancelled) worker?.postMessage({ type: 'stop' }); }, 100);
      worker.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'progress') { run.lastYield = performance.now(); try { onProgress?.(m.p); } catch (err) { console.error(err); } }
        else if (m.type === 'done') { clearInterval(stopIt); worker.terminate(); worker = null; if (run.cancelled) reject(new Error('__stopped__')); else resolve({ ...m.policy, task: o.task, actionScale: 0.5 }); }
        else if (m.type === 'error') { clearInterval(stopIt); worker.terminate(); worker = null; reject(new Error(m.message)); }
      };
      worker.onerror = (err) => { clearInterval(stopIt); reject(new Error(err.message)); };
      worker.postMessage({ type: 'start', base: SITE_ROOT, opts: o });
    });
  }

  const B = {
    begin, cancel, finish, check,
    JOINTS, HOME: jointsDict(DEFAULT_POSE), LIMITS: PAD_LIMITS, REWARD_TERMS: REWARD_TERMS.map(t => ({ key: t.key, w: t.w, desc: t.desc })),

    // ---- time ----
    wait(s) {
      check();
      if (!app.running && !app.lockstep) app.togglePause(true);
      const t0 = c().t;
      return waitUntil(() => c().t - t0 >= s - 1e-9 || run.cancelled).then(yielded);
    },
    async step(n = 1) {
      check();
      const was = app.lockstep; app.lockstep = true;
      try { for (let i = 0; i < n; i++) { await app.tick(); if (run.cancelled) break; } } finally { app.lockstep = was; }
      yielded();
    },
    frame() { check(); return new Promise(r => { let done = false; const f = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(f); setTimeout(f, 60); }).then(yielded); },
    until(pred, timeout) { check(); const t0 = c().t; return waitUntil(() => pred() || c().t - t0 > timeout || run.cancelled).then(() => { yielded(); return c().t - t0 <= timeout; }); },

    // ---- sim ----
    reset(pose = 'stand') { check(); app.resetScene(pose); },
    scene(name) { check(); if (!SCENARIOS[name]) throw new Error(`알 수 없는 장면: ${name}. sim.scenes() 참고`); app.loadWorld(e().variant, name); },
    scenes: () => Object.keys(SCENARIOS),
    variant(name) { check(); if (!ROBOT_VARIANTS[name]) throw new Error(`알 수 없는 로봇: ${name}. sim.variants() 참고`); app.loadWorld(name, e().scenario); },
    variants: () => Object.keys(ROBOT_VARIANTS),
    time: () => c().t,
    pause() { app.togglePause(false); },
    resume() { app.togglePause(true); },
    speed(x) { app.speed = Math.max(0.05, Math.min(8, x)); const s = app.$('speed'); if ([...s.options].some(o => +o.value === app.speed)) s.value = String(app.speed); },
    push(vx, vy) { check(); e().velocityPush(vx, vy); c().log(`push (${vx.toFixed(2)}, ${vy.toFixed(2)}) m/s`); },
    force(fx, fy, fz, dur) { check(); e().forcePush(fx, fy, fz, dur); },
    domainRandomize() {
      applyDR(app);
      const E = e(), C = c();
      return { kp_scale: Array.from(E.bam.kpScale), friction_scale: E.bam.frictionScale, vin: E.bam.vin, vin_drop_gain: E.bam.vinDropGain, imu_tilt_deg: C.noise.imuTiltDeg };
    },
    clearRandomization() { clearDR(app); },
    gravity(s) { e().setGravityScale(s); },
    payload(kg) { e().applyPayload(kg); },
    floorFriction(mu) { e().setFloorFriction(mu); },
    actuator(mode) { if (mode !== 'bam' && mode !== 'pd') throw new Error('actuator 는 "bam" 또는 "pd"'); e().actuatorMode = mode; },
    follow(on) { app.viewer.follow = !!on; },
    panel(id) { ui.showPanel(id); },

    // ---- robot ----
    async start() {
      check();
      const C = c();
      if (C.state === 'policy') return 'policy';
      if (C.state === 'off') { C.startButton(); await waitUntil(() => C.state !== 'homing' || run.cancelled); yielded(); }
      if (C.state !== 'policy') C.enablePolicy();
      return C.state;
    },
    mode: () => c().state,
    move(vx, vy, vyaw) { check(); rpcLink.moveT = null; c().move(vx, vy, vyaw); },
    stop() { rpcLink.moveT = null; c().move(0, 0, 0); },
    head(a, b, y, r) { check(); c().head(a, b, y, r); },
    look(x, y, z) {
      check();
      const C = c();
      const h = app.kin.lookAt([x, y, z], C.intent.head);
      C.head(...h);
      return { neck_pitch: C.intent.head[0], head_pitch: C.intent.head[1], head_yaw: C.intent.head[2], head_roll: C.intent.head[3] };
    },
    pose(z, roll, pitch) { check(); c().pose(z, roll, pitch); },
    mouth(x) { c().setMouth(x); },
    async doSkill(name) {
      check();
      if (!SKILLS.includes(name)) throw new Error(`알 수 없는 스킬: ${name}. ${SKILLS.join(', ')}`);
      const C = c();
      if (!C.do(name)) return false;
      await waitUntil(() => !C.skill || run.cancelled); yielded();
      await B.wait(0.3);
      return true;
    },
    async sit() { check(); const C = c(), t0 = C.t; if (C.sit === 'standing') C.toggleSit(); await waitUntil(() => C.sit === 'seated' || C.t - t0 > 5 || run.cancelled); yielded(); return C.sit === 'seated'; },
    async stand() { check(); const C = c(), t0 = C.t; if (C.sit !== 'standing' && C.sit !== 'rising') C.toggleSit(); await waitUntil(() => C.sit === 'standing' || C.t - t0 > 5 || run.cancelled); yielded(); return C.sit === 'standing'; },
    async emotion(name) {
      check();
      if (!app.emotions[name]) throw new Error(`알 수 없는 감정: ${name}`);
      app.playEmotion(name);
      const C = c();
      await waitUntil(() => !C.emotion || run.cancelled); yielded();
      return true;
    },
    emotions: () => Object.keys(app.emotions),
    relax() { c().torqueOff(); },
    async rest() { check(); const C = c(); C.rest(); await waitUntil(() => C.state === 'off' || run.cancelled); yielded(); },
    manual() { check(); c().enterManual(); },
    setJoints(obj) {
      check();
      const C = c();
      if (C.state !== 'manual') C.enterManual();
      for (const [k, v] of Object.entries(obj)) { const i = JOINTS.indexOf(k); if (i < 0) throw new Error(`알 수 없는 관절 이름: ${k}`); if (Number.isFinite(v)) C.manualTargets[i] = v; }
    },
    enablePolicy() { c().enablePolicy(); },
    state,
    joints: () => jointsDict(e().q),
    velocities: () => jointsDict(e().dq),
    fk(q) {
      const f = app.kin.feet(toQ(q));
      return { left_foot: r3(f.left), right_foot: r3(f.right), mouth: r3(f.mouth), camera: r3(f.cam) };
    },
    legIk(side, target) {
      if (side !== 'left' && side !== 'right') throw new Error('side 는 "left" 또는 "right"');
      const C = c();
      const { q, err } = app.kin.legIK(side, target, C.state === 'manual' ? C.manualTargets : DEFAULT_POSE);
      return { q: jointsDict(q), err };
    },
    tof() {
      const t = app.kin.tof();
      if (!t) return null;
      const rows = [];
      for (let r = 0; r < 8; r++) rows.push(Array.from(t.dist.subarray(r * 8, r * 8 + 8), v => Number.isFinite(v) ? v : null));
      app.tof = t;
      return rows;
    },
    observation: () => Array.from(c().obs),
    lastAction: () => Array.from(c().lastAction),
    rewards() { const R = app.rewards; return { ...Object.fromEntries(REWARD_TERMS.map(t => [t.key, R.values[t.key]])), total: R.total / 0.02, episode_return: R.episodeReturn }; },
    battery: () => ({ v: app.elec.packV, i: app.elec.packI, soc: app.elec.soc }),

    // ---- md ----
    async rpc(method, params) {
      check();
      const C = c();
      const p = params || {};
      const ok = (result) => ({ jsonrpc: '2.0', id: 1, result });
      switch (method) {
        case 'robot.init': C.startButton(); return ok(C.state);
        case 'robot.enable':
          if (p.on === false) { if (C.state === 'policy') C.startButton(); rpcLink.enable = false; }
          else if (C.state === 'off') { C.startButton(); rpcLink.enable = true; }
          else if (C.state === 'homing') rpcLink.enable = true;
          else if (C.state !== 'policy') C.enablePolicy();
          return ok(C.state);
        // notifications on the real robot: no answer (null here), last writer wins
        case 'robot.move': C.move(p.vx || 0, p.vy || 0, p.vyaw || 0); rpcLink.moveT = C.t; return ok(null);
        case 'robot.stop': rpcLink.moveT = null; C.move(0, 0, 0); return ok('ok');
        case 'robot.head': C.head(p.neck_pitch || 0, p.head_pitch || 0, p.head_yaw || 0, p.head_roll || 0); return ok(null);
        case 'robot.look': { const head = B.look(p.x ?? 0.5, p.y ?? 0, p.z ?? 0.1); return ok({ head }); }
        case 'robot.pose': C.pose(p.z || 0, p.roll || 0, p.pitch || 0); return ok(null);
        case 'robot.mouth': C.setMouth(p.open ?? 0); return ok(null);
        case 'robot.do': { const n = p.skill; if (app.emotions[n]) { app.playEmotion(n); return ok('emotion'); } return ok(C.do(n) ? 'started' : 'refused'); }
        case 'robot.relax': C.torqueOff(); return ok('ok');
        case 'robot.rest': C.rest(); return ok('ok');
        case 'robot.state': return ok(state());
        case 'robot.health': return ok({ control_hz: +(app.rtf * 50).toFixed(1), battery_v: +app.elec.packV.toFixed(2), fallen: C.fallen, policy: C.netName, servos_ok: 15 - e().bam.fault.reduce((a, b) => a + b, 0), max_temp_c: +Math.max(...app.elec.temp).toFixed(1) });
        default: return { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found: ' + method } };
      }
    },
    sample,
    async record(seconds, keys) {
      check();
      sample(keys); // validate
      const data = Object.fromEntries(keys.map(k => [k, []]));
      const t0 = c().t;
      const hook = (phase) => { if (phase !== 'post') return; const s = sample(keys); for (const k of keys) data[k].push(s[k]); };
      app.hooks.add(hook);
      try { await B.wait(seconds); } finally { app.hooks.delete(hook); }
      if (keys.includes('t')) data.t = data.t.map(x => x - t0);
      return data;
    },
    plot: (spec) => ui.plot(spec),
    bar: (spec) => ui.bar(spec),
    print: (s, err) => ui.print(s, err),

    // ---- RL ----
    envCreate(task, opts) { check(); const env = makeEnv(task, opts || {}); return env; },
    envReset(env) { check(); return Array.from(env.reset()); },
    envStep(env, action) {
      check();
      if (!envs.has(env)) throw new Error('닫힌 환경입니다');
      if (action.length !== 14) throw new Error(`action 은 14개여야 합니다 (받은 개수 ${action.length})`);
      const r = env.step(action);
      return [Array.from(r.obs), r.reward, r.done, { t: env.t, timeout: !!r.timeout, fallen: r.done && !r.timeout }];
    },
    envClose(env) { closeEnv(env); },
    deploy(fn, actionScale, label) {
      app.policies.addJs('python', (obs) => {
        if (run.cancelled) return new Float32Array(14);
        let res;
        try { res = fn(Array.from(obs)); } catch (err) { ui.print(String(err), true); B.undeploy(); return new Float32Array(14); }
        const arr = res && res.toJs ? res.toJs() : res;
        res?.destroy?.();
        return Float32Array.from(arr);
      }, { actionScale, gainRatio: 1.0, lowPass: false, label });
      const C = c();
      C.walkSlot = 'custom';
      if (C.state !== 'policy') B.start();
      app.resetScene('stand');
    },
    undeploy() { c().walkSlot = 'velstand'; },
    deployPPO(policy) {
      app.policies.addJs('js_' + (policy.task || 'ppo'), makeJsPolicy(policy), { actionScale: policy.actionScale ?? 0.5, gainRatio: 1.0, lowPass: false, label: 'Playground PPO' });
      c().walkSlot = 'custom';
      if (c().state !== 'policy') B.start();
      app.resetScene('stand');
    },
    trainPPO,
  };
  return B;
}

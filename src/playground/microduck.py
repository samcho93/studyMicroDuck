"""microduck — Playground API for the embedded microDuck simulator (see docs/PYTHON_API.md).

All time-consuming calls are coroutines: use them with `await` (top-level await is allowed).
"""
import json
import js
from pyodide.ffi import to_js, create_proxy, JsProxy
import _duckbridge as _B

__all__ = ["robot", "sim", "rpc", "record", "plot", "bar", "frame", "Env", "rollout",
           "deploy", "undeploy", "train_ppo", "deploy_ppo", "REWARD_TERMS", "Stopped"]


class Stopped(KeyboardInterrupt):
    """Raised when the ■ 정지 button is pressed."""


def _js(x):
    return to_js(x, dict_converter=js.Object.fromEntries)


def _py(x):
    """JS → Python. Plain arrays/objects go through JSON so that null becomes None."""
    if isinstance(x, JsProxy):
        if js.Array.isArray(x) or js.Object.getPrototypeOf(x) == js.Object.prototype:
            return json.loads(js.JSON.stringify(x))
        return x
    return x


async def _aw(p):
    try:
        return _py(await p)
    except Exception as e:  # JsException
        if "__stopped__" in str(e):
            raise Stopped() from None
        raise


def _call(fn, *args):
    try:
        return _py(fn(*args))
    except Exception as e:
        if "__stopped__" in str(e):
            raise Stopped() from None
        raise


def _floats(seq, n=None, name="값"):
    out = [float(v) for v in seq]
    if n is not None and len(out) != n:
        raise ValueError(f"{name}은(는) {n}개여야 합니다 (받은 개수 {len(out)})")
    return out


# --------------------------------------------------------------------------- sim
class _Sim:
    def reset(self, pose="stand"):
        _call(_B.reset, pose)

    def scene(self, name):
        _call(_B.scene, name)

    def scenes(self):
        return _call(_B.scenes)

    def variant(self, name):
        _call(_B.variant, name)

    def variants(self):
        return _call(_B.variants)

    async def wait(self, seconds):
        await _aw(_B.wait(float(seconds)))

    async def step(self, n=1):
        await _aw(_B.step(int(n)))

    def time(self):
        return _call(_B.time)

    def pause(self):
        _B.pause()

    def resume(self):
        _B.resume()

    def speed(self, x):
        _B.speed(float(x))

    def push(self, vx, vy):
        _call(_B.push, float(vx), float(vy))

    def force(self, fx, fy, fz=0.0, duration=0.1):
        _call(_B.force, float(fx), float(fy), float(fz), float(duration))

    def domain_randomize(self):
        return _call(_B.domainRandomize)

    def clear_randomization(self):
        _B.clearRandomization()

    def gravity(self, scale):
        _B.gravity(float(scale))

    def payload(self, kg):
        _B.payload(float(kg))

    def floor_friction(self, mu):
        _B.floorFriction(float(mu))

    def actuator(self, mode):
        _call(_B.actuator, mode)

    def follow(self, on=True):
        _B.follow(bool(on))

    def panel(self, id):
        _B.panel(id)


# --------------------------------------------------------------------------- robot
class _Robot:
    JOINTS = list(_B.JOINTS.to_py())
    HOME = dict(_B.HOME.to_py())

    async def start(self):
        return await _aw(_B.start())

    def mode(self):
        return _call(_B.mode)

    def move(self, vx, vy=0.0, vyaw=0.0):
        _call(_B.move, float(vx), float(vy), float(vyaw))

    def stop(self):
        _B.stop()

    def head(self, neck_pitch=0.0, head_pitch=0.0, head_yaw=0.0, head_roll=0.0):
        _call(_B.head, float(neck_pitch), float(head_pitch), float(head_yaw), float(head_roll))

    def look(self, x, y, z):
        return _call(_B.look, float(x), float(y), float(z))

    def pose(self, z=0.0, roll=0.0, pitch=0.0):
        _call(_B.pose, float(z), float(roll), float(pitch))

    def mouth(self, open):
        _B.mouth(float(open))

    async def do(self, skill):
        return await _aw(_B.doSkill(skill))

    async def sit(self):
        return await _aw(_B.sit())

    async def stand(self):
        return await _aw(_B.stand())

    async def emotion(self, name):
        return await _aw(_B.emotion(name))

    def emotions(self):
        return _call(_B.emotions)

    def relax(self):
        _B.relax()

    async def rest(self):
        await _aw(_B.rest())

    def manual(self):
        _call(_B.manual)

    def set_joints(self, targets):
        if not isinstance(targets, dict):
            raise TypeError("set_joints 는 {관절이름: 각도} dict 를 받습니다")
        _call(_B.setJoints, _js({k: float(v) for k, v in targets.items()}))

    def enable_policy(self):
        _B.enablePolicy()

    def state(self):
        return _call(_B.state)

    def joints(self):
        return _call(_B.joints)

    def velocities(self):
        return _call(_B.velocities)

    def fk(self, q=None):
        if q is None:
            arg = None
        elif isinstance(q, dict):
            arg = _js({k: float(v) for k, v in q.items()})
        else:
            arg = _js(_floats(q, 14, "q"))
        return _call(_B.fk, arg)

    def leg_ik(self, side, target):
        return _call(_B.legIk, side, _js(_floats(target, 3, "target")))

    def tof(self):
        return _call(_B.tof)

    def observation(self):
        return _call(_B.observation)

    def last_action(self):
        return _call(_B.lastAction)

    def rewards(self):
        return _call(_B.rewards)

    def battery(self):
        return _call(_B.battery)


robot = _Robot()
sim = _Sim()
REWARD_TERMS = list(_B.REWARD_TERMS.to_py())


# --------------------------------------------------------------------------- utilities
async def rpc(method, params=None):
    return await _aw(_B.rpc(method, _js(params or {})))


async def record(seconds, keys=("t", "vx", "pitch")):
    keys = list(keys)
    return await _aw(_B.record(float(seconds), _js(keys)))


def plot(data, x="t", y=None, title=""):
    """Line chart. data: dict of lists (md.record result) or a list of numbers."""
    if isinstance(data, dict):
        if x not in data:
            x = None
        ys = y if y is not None else [k for k in data if k != x]
        if isinstance(ys, str):
            ys = [ys]
        series = {k: _floats(data[k]) for k in ys}
        xs = _floats(data[x]) if x else None
    else:
        series = {"y": _floats(data)}
        xs = None
    _B.plot(_js({"x": xs, "xname": x or "", "series": series, "title": title}))


def bar(values, title=""):
    _B.bar(_js({"values": {str(k): float(v) for k, v in dict(values).items()}, "title": title}))


async def frame():
    await _aw(_B.frame())


class Env:
    """Reinforcement-learning environment (same obs[61]/action[14] contract as the official policies)."""

    def __init__(self, task="balance", render=True, episode_s=10, dr=True, push_max=0.15, action_scale=0.5):
        self.task = task
        self._env = _call(_B.envCreate, task, _js(dict(render=render, episode_s=episode_s, dr=dr,
                                                      push_max=push_max, action_scale=action_scale)))
        self.t = 0.0

    def reset(self):
        self.t = 0.0
        return _call(_B.envReset, self._env)

    def step(self, action):
        obs, reward, done, info = _call(_B.envStep, self._env, _js(_floats(action, 14, "action")))
        self.t = info["t"]
        return obs, reward, done, info

    def close(self):
        _B.envClose(self._env)


async def rollout(env, policy, seconds=5, realtime=True):
    """Run one episode of policy(obs) -> action. Returns {"return", "steps", "fell"}."""
    obs = env.reset()
    total, steps, fell = 0.0, 0, False
    clock = js.performance.now()
    for _ in range(int(seconds / 0.02)):
        obs, r, done, info = env.step(policy(obs))
        total += r
        steps += 1
        if realtime:
            ahead = steps * 20 - (js.performance.now() - clock)
            if ahead > 8 or steps % 25 == 0:
                await frame()
        elif steps % 200 == 0:
            await frame()
        if done:
            fell = bool(info.get("fallen"))
            break
    return {"return": total, "steps": steps, "fell": fell}


_deployed = []


def deploy(policy, action_scale=0.5, label="python"):
    """Put policy(obs61) -> action14 in robotd's walk slot (called every 20 ms tick)."""
    def _wrapped(obs_js):
        act = policy(obs_js.to_py())
        return to_js(_floats(act, 14, "action"))
    px = create_proxy(_wrapped)
    _deployed.append(px)
    _B.deploy(px, float(action_scale), label)


def undeploy():
    _B.undeploy()


async def train_ppo(task="balance", iters=100, envs=16, lr=5e-4, hidden=(128, 64), on_progress=None):
    cb = create_proxy(lambda p: on_progress(p.to_py())) if on_progress else None
    try:
        res = await _B.trainPPO(_js(dict(task=task, iters=int(iters), envs=int(envs), lr=float(lr), hidden=list(hidden))), cb)
    except Exception as e:
        if "__stopped__" in str(e):
            raise Stopped() from None
        raise
    finally:
        if cb:
            cb.destroy()
    return res  # JS object (kept as JsProxy, pass to deploy_ppo)


def deploy_ppo(policy):
    _B.deployPPO(policy)

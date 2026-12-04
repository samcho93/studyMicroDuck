"""Playground-shaped API (``robot``, ``sim``, ``rpc``, ``record``, ...) over a real robotd.

Calls that take time (``robot.start``, ``robot.do``, ``sim.wait``, ``record``, ``rpc``, ...)
work both ways:

* in a plain script they block and return the value: ``robot.start()``;
* inside a running event loop (``asyncio.run(main())``, Jupyter) they return an awaitable,
  so Playground code keeps its ``await``: ``await robot.start()``.
"""
from __future__ import annotations

import asyncio
import atexit
import functools
import math
import threading
import time
import warnings
from typing import Any, Optional

from .client import NOTIFY_METHODS, Connection, RpcError

JOINTS = [  # duck-ipc-proto JOINT_NAMES: the order of robot.state "joints"
    "left_hip_yaw", "left_hip_roll", "left_hip_pitch", "left_knee", "left_ankle",
    "neck_pitch", "head_pitch", "head_yaw", "head_roll", "mouth",
    "right_hip_yaw", "right_hip_roll", "right_hip_pitch", "right_knee", "right_ankle",
]
# Trained ranges of robot.pose (duck-ipc-proto PoseParams). robotd clamps nothing here.
POSE_LIMITS = {"z": (-0.025, 0.010), "roll": (-0.26, 0.26), "pitch": (-0.26, 0.26)}

_conn: Optional[Connection] = None
_lock = threading.Lock()


class Stopped(KeyboardInterrupt):
    """Same name as the Playground's; on a real robot it is just Ctrl+C."""


class NotOnRealRobot(NotImplementedError):
    pass


def _unsupported(name: str, why: str):
    def f(*_a, **_k):
        raise NotOnRealRobot(f"{name}: {why}")
    f.__name__ = name.rsplit(".", 1)[-1]
    return f


def _dual(fn):
    """Block in plain code; return an awaitable when called inside a running event loop."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return fn(*args, **kwargs)
        return asyncio.to_thread(fn, *args, **kwargs)
    return wrapper


def connect(path: Optional[str] = None, tcp=None, ssh: Optional[str] = None, **kwargs) -> Connection:
    """Open (or replace) the connection the module-level ``robot``/``sim``/``rpc`` use.

    ``connect(ssh="microduck@192.168.1.42")`` · ``connect(tcp="127.0.0.1:9000")`` ·
    ``connect(path="/tmp/robotd.sock")`` · ``connect()`` (environment or on-robot socket).
    """
    global _conn
    with _lock:
        if _conn is not None and not _conn.closed:
            _conn.close()
        _conn = Connection(path=path, tcp=tcp, ssh=ssh, **kwargs)
        return _conn


def connection() -> Connection:
    """The current connection, opened from the environment on first use."""
    global _conn
    with _lock:
        if _conn is None or _conn.closed:
            _conn = Connection()
        return _conn


def close() -> None:
    global _conn
    with _lock:
        if _conn is not None:
            _conn.close()
            _conn = None


@atexit.register
def _on_exit():  # Ctrl+C or an exception: stop walking before the process goes
    try:
        close()
    except Exception:
        pass


def _c() -> Connection:
    return connection()


# --------------------------------------------------------------------------- state helpers
def _get(frame: Optional[dict], path: str):
    cur: Any = frame
    for part in path.split("."):
        if cur is None:
            return None
        if isinstance(cur, list):
            try:
                cur = cur[int(part)]
            except (ValueError, IndexError):
                return None
        elif isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur


def _tilt(frame, which):
    g = _get(frame, "safety.gravity")
    if not g or len(g) != 3:
        return None
    gx, gy, gz = g
    # projected gravity is about [0, 0, -1] upright (sign convention: 확인 필요).
    # Degrees, like the Playground's md.record.
    return math.degrees(math.atan2(gx, -gz) if which == "pitch" else math.atan2(-gy, -gz))


def value(frame: Optional[dict], key: str):
    """One value from a robot.state frame by alias (vx, pitch, x, left_knee, ...) or dotted path.

    Keys follow the Playground's md.record where the robot has the data: cmd_vx/cmd_vy/cmd_wz are
    the requested twist, vx/vy/wz the twist robotd applied (a command, not a measured speed), and
    pitch/roll/yaw are degrees.
    """
    if key == "yaw":
        y = _get(frame, "odom.yaw")
        return None if y is None else math.degrees(y)
    aliases = {
        "vx": "move.applied.0", "vy": "move.applied.1", "vyaw": "move.applied.2", "wz": "move.applied.2",
        "cmd_vx": "move.requested.0", "cmd_vy": "move.requested.1", "cmd_wz": "move.requested.2",
        "vx_cmd": "move.requested.0", "vy_cmd": "move.requested.1", "vyaw_cmd": "move.requested.2",
        "x": "odom.position.0", "y": "odom.position.1",
        "fallen": "safety.fallen", "limp": "safety.limp", "hz": "loop.hz",
    }
    if key in ("pitch", "roll"):
        return _tilt(frame, key)
    if key in JOINTS:
        return _get(frame, f"joints.{JOINTS.index(key)}")
    if key == "limited_by":
        lb = _get(frame, "move.limited_by")
        return ",".join(lb) if lb else ""
    return _get(frame, aliases.get(key, key))


# --------------------------------------------------------------------------- robot
class _Robot:
    JOINTS = JOINTS

    @_dual
    def start(self, timeout: float = 10.0):
        """robot.enable {"on": true}: torque on, 2 s homing ramp, then the policy drives."""
        c = _c()
        res = c.call("robot.enable", {"on": True}, timeout=timeout)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            s = c.wait_state(0.5, newer_than=time.monotonic() - 0.05)
            if s and s.get("policy") in ("walk", "stand") and not _get(s, "safety.limp"):
                return s.get("policy")
            if s is None and time.monotonic() > deadline - timeout + 3.0:
                return res  # not subscribed: give the ramp its 2 s and go on
        return res

    def mode(self):
        return _c().call("robot.mode")

    def move(self, vx: float, vy: float = 0.0, vyaw: float = 0.0):
        """Walk at (vx m/s, vy m/s, vyaw rad/s). Kept alive against the 500 ms deadman until stop()."""
        _c().set_twist(vx, vy, vyaw)

    def stop(self):
        c = _c()
        c.clear_twist()
        return c.call("robot.stop")

    def head(self, neck_pitch=0.0, head_pitch=0.0, head_yaw=0.0, head_roll=0.0):
        _c().notify("robot.head", {"neck_pitch": float(neck_pitch), "head_pitch": float(head_pitch),
                                   "head_yaw": float(head_yaw), "head_roll": float(head_roll)})

    def look(self, x, y, z, neck_pitch=0.0):
        """Gaze at a point in the trunk frame (metres); robotd solves the head IK."""
        return _c().call("robot.look", {"x": float(x), "y": float(y), "z": float(z),
                                        "neck_pitch": float(neck_pitch)})

    def pose(self, z=0.0, roll=0.0, pitch=0.0, active=True):
        """Body height/tilt offsets. Clamped to the trained ranges (robotd itself clamps nothing)."""
        vals = {"z": float(z), "roll": float(roll), "pitch": float(pitch)}
        for k, (lo, hi) in POSE_LIMITS.items():
            if not lo <= vals[k] <= hi:
                warnings.warn(f"robot.pose {k}={vals[k]:g} 는 학습 범위 [{lo}, {hi}] 밖이라 잘라냅니다", stacklevel=2)
                vals[k] = min(hi, max(lo, vals[k]))
        _c().notify("robot.pose", {**vals, "active": bool(active)})

    def mouth(self, open):
        _c().notify("robot.mouth", {"open": float(open)})

    @_dual
    def do(self, skill: str, timeout: float = 10.0):
        """Run a skill by its robot-side name (see robot.skills(), e.g. kick_left, roulade, sit_toggle)."""
        return _c().call("robot.do", {"skill": str(skill)}, timeout=timeout)

    def skills(self):
        return _c().call("robot.skills")

    @_dual
    def sit(self):
        """Toggles sitting on the real robot (skill sit_toggle)."""
        return _c().call("robot.do", {"skill": "sit_toggle"})

    stand = sit

    def relax(self):
        """Torque off: the robot sinks down."""
        _c().clear_twist()
        return _c().call("robot.relax")

    @_dual
    def rest(self):
        _c().clear_twist()
        return _c().call("robot.rest")

    def state(self, timeout: float = 1.0) -> Optional[dict]:
        """The latest robot.state frame (raw robotd format: t, move, head, policy, safety, loop, joints, ...)."""
        return _c().wait_state(timeout)

    def joints(self) -> dict:
        s = self.state()
        return dict(zip(JOINTS, (s or {}).get("joints") or []))

    def velocities(self) -> dict:
        s = self.state()
        return dict(zip(JOINTS, (s or {}).get("velocities") or []))

    def health(self):
        return _c().call("robot.health")

    def battery(self):
        h = self.health()
        return h.get("battery") if isinstance(h, dict) else None

    emotion = _unsupported("robot.emotion", "실물 robotd에는 감정 재생 RPC가 없습니다. robot.do 스킬이나 robot.sound 를 쓰세요(확인 필요).")
    emotions = _unsupported("robot.emotions", "실물 robotd에는 감정 목록이 없습니다.")
    manual = _unsupported("robot.manual", "실물 robotd는 클라이언트의 관절 직접 제어를 받지 않습니다.")
    set_joints = _unsupported("robot.set_joints", "실물 robotd는 클라이언트의 관절 직접 제어를 받지 않습니다.")
    enable_policy = _unsupported("robot.enable_policy", "실물에서는 robot.start()(robot.enable)를 쓰세요.")
    fk = _unsupported("robot.fk", "기구학 계산은 시뮬레이터(Playground) 기능입니다.")
    leg_ik = _unsupported("robot.leg_ik", "기구학 계산은 시뮬레이터(Playground) 기능입니다.")
    tof = _unsupported("robot.tof", "ToF는 robotd가 아니라 tofd(/run/tofd/tof.sock) 소관이라 이 패키지에 없습니다.")
    observation = _unsupported("robot.observation", "정책 관측은 robotd 내부 값이라 공개 API에 없습니다.")
    last_action = _unsupported("robot.last_action", "정책 행동은 robotd 내부 값이라 공개 API에 없습니다.")
    rewards = _unsupported("robot.rewards", "보상은 학습(시뮬레이션)에만 있습니다.")

    def __repr__(self):
        return "<microduck_real.robot>"


# --------------------------------------------------------------------------- sim (time only)
class _Sim:
    """On a real robot only time exists: wait/step/time map to wall-clock time."""

    @_dual
    def wait(self, seconds):
        time.sleep(max(0.0, float(seconds)))

    @_dual
    def step(self, n=1):
        time.sleep(0.02 * int(n))

    def time(self):
        return time.monotonic() - _c().t0

    def reset(self, *_a, **_k):
        warnings.warn("sim.reset(): 실물에는 리셋이 없습니다(무시함). 로봇을 손으로 세우고 robot.start()를 쓰세요.", stacklevel=2)

    def follow(self, *_a, **_k):
        pass

    def panel(self, *_a, **_k):
        pass

    _why = "실물에는 없는 시뮬레이터 기능입니다."
    scene = _unsupported("sim.scene", _why)
    scenes = _unsupported("sim.scenes", _why)
    variant = _unsupported("sim.variant", _why)
    variants = _unsupported("sim.variants", _why)
    pause = _unsupported("sim.pause", _why)
    resume = _unsupported("sim.resume", _why)
    speed = _unsupported("sim.speed", _why)
    push = _unsupported("sim.push", _why)
    force = _unsupported("sim.force", _why)
    domain_randomize = _unsupported("sim.domain_randomize", _why)
    clear_randomization = _unsupported("sim.clear_randomization", _why)
    gravity = _unsupported("sim.gravity", _why)
    payload = _unsupported("sim.payload", _why)
    floor_friction = _unsupported("sim.floor_friction", _why)
    actuator = _unsupported("sim.actuator", _why)

    def __repr__(self):
        return "<microduck_real.sim (wall clock)>"


robot = _Robot()
sim = _Sim()


# --------------------------------------------------------------------------- md utilities
@_dual
def rpc(method: str, params: Optional[dict] = None, timeout: Optional[float] = None) -> dict:
    """Raw JSON-RPC, like the Playground's md.rpc. Returns robotd's whole answer.

    Notification methods (robot.move/head/pose/mouth) are sent without an id and get no
    answer, so ``{"jsonrpc": "2.0", "result": None}`` comes back. A raw robot.move here is
    *not* kept alive: re-send it within 500 ms or the deadman stops the robot.
    """
    c = _c()
    if method in NOTIFY_METHODS:
        c.notify(method, params or {})
        return {"jsonrpc": "2.0", "result": None}
    return c.request(method, params or {}, timeout)


@_dual
def record(seconds: float, keys=("t", "vx", "pitch")) -> dict:
    """Collect robot.state frames for ``seconds`` (at the subscribed rate) into {key: [values]}.

    ``t`` is the frame's own time stamp (robotd's clock), so several recordings line up.
    """
    c = _c()
    keys = list(keys)
    out = {k: [] for k in keys}
    lock = threading.Lock()

    def on(method, frame):
        if method != "robot.state":
            return
        with lock:
            for k in keys:  # "t" is robotd's clock, like the Playground's simulation time
                out[k].append(value(frame, k))

    c.add_listener(on)
    try:
        time.sleep(float(seconds))
    finally:
        c.remove_listener(on)
    return out


@_dual
def frame():
    time.sleep(0.02)


_figs = {"pending": False, "hooked": False}


def _plt():
    """matplotlib.pyplot with a Korean-capable font, or None when matplotlib is missing."""
    try:
        import matplotlib.pyplot as plt
    except ImportError:
        return None
    if not _figs["hooked"]:
        _figs["hooked"] = True
        from matplotlib import font_manager, rcParams
        have = {f.name for f in font_manager.fontManager.ttflist}
        for name in ("Malgun Gothic", "AppleGothic", "NanumGothic", "Noto Sans CJK KR", "Noto Sans KR"):
            if name in have:
                rcParams["font.family"] = name
                rcParams["axes.unicode_minus"] = False
                break
        atexit.register(show)  # runs before the module's own exit hook (LIFO)
    return plt


def show():
    """Show the figures drawn so far, after stopping the robot (md.plot itself never blocks).

    Called automatically when the program ends. A plain plt.show() would block the script while
    robot.move() keeps the robot walking, so plots wait for the end, when the robot is stopped.
    """
    if not _figs["pending"]:
        return
    _figs["pending"] = False
    try:
        close()
    except Exception:
        pass
    import matplotlib.pyplot as plt
    if plt.get_backend().lower() != "agg":
        plt.show()


def _summary(data):
    from .client import safe_console
    safe_console()
    print("[plot] matplotlib 이 없어 그래프 대신 요약을 출력합니다: pip install matplotlib")
    items = data.items() if isinstance(data, dict) else [("y", list(data))]
    for k, v in items:
        vs = [e for e in v if isinstance(e, (int, float))]
        if vs:
            print(f"  {k}: n={len(vs)} min={min(vs):.4g} max={max(vs):.4g} mean={sum(vs)/len(vs):.4g}")


def plot(data, x="t", y=None, title=""):
    """Line chart with matplotlib (pip install matplotlib); shown when the program ends."""
    plt = _plt()
    if plt is None:
        return _summary(data)
    plt.figure()
    if isinstance(data, dict):
        xs = data.get(x) if x in data else None
        ys = y if y is not None else [k for k in data if k != x]
        if isinstance(ys, str):
            ys = [ys]
        for k in ys:
            plt.plot(xs if xs else range(len(data[k])), data[k], label=k)
        plt.xlabel(x if xs else "sample")
        plt.legend()
    else:
        plt.plot(list(data))
    plt.title(title)
    _figs["pending"] = True


def bar(values, title=""):
    """Bar chart; shown when the program ends."""
    plt = _plt()
    v = dict(values)
    if plt is None:
        for k, x in v.items():
            print(f"  {k}: {x}")
        return
    plt.figure()
    plt.bar([str(k) for k in v], [float(x) for x in v.values()])
    plt.title(title)
    _figs["pending"] = True


_rl = "실물 정책은 ONNX 로 내보내 robotctl policy 로 교체합니다(l27). 학습과 Python 정책 배포는 Playground(시뮬레이터)에서 하세요."
Env = _unsupported("Env", _rl)
rollout = _unsupported("rollout", _rl)
deploy = _unsupported("deploy", _rl)
undeploy = _unsupported("undeploy", _rl)
train_ppo = _unsupported("train_ppo", _rl)
deploy_ppo = _unsupported("deploy_ppo", _rl)
REWARD_TERMS: list = []

__all__ = ["connect", "connection", "close", "show", "robot", "sim", "rpc", "record", "plot", "bar", "frame",
           "value", "Stopped", "NotOnRealRobot", "RpcError", "JOINTS", "POSE_LIMITS",
           "Env", "rollout", "deploy", "undeploy", "train_ppo", "deploy_ppo", "REWARD_TERMS"]

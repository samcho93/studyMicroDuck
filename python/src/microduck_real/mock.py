"""A stand-in robotd for practising and testing without a robot.

    python -m microduck_real.mock --port 9077          # then md.connect(tcp="127.0.0.1:9077")

It speaks the same wire (newline-delimited JSON-RPC 2.0) and imitates the parts a client
depends on: notifications get no answer, unknown methods and unknown parameter names are
refused, ``robot.enable`` ramps for ``homing_s`` before the policy drives, the twist slot has a
500 ms deadman, and ``robot.subscribe`` streams ``robot.state`` frames. Physics is a toy
(odometry integrates the applied velocity); numbers are not the real robot's.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import socket
import socketserver
import threading
import time

PARAMS = {  # allowed parameter names per method (None: any)
    "hello": {"api_version", "client"},
    "robot.move": {"vx", "vy", "vyaw"},
    "robot.head": {"neck_pitch", "head_pitch", "head_yaw", "head_roll", "alpha"},
    "robot.look": {"x", "y", "z", "neck_pitch"},
    "robot.pose": {"z", "roll", "pitch", "active"},
    "robot.mouth": {"open"},
    "robot.stop": set(), "robot.relax": set(), "robot.rest": set(), "robot.init": set(),
    "robot.enable": {"on", "toggle"},
    "robot.do": {"skill"},
    "robot.subscribe": {"hz"},
    "robot.health": set(), "robot.mode": set(), "robot.skills": set(),
}
SKILLS = {"kick_left": 0.5, "roulade": 1.0, "ground_pick": None, "sit_toggle": None}
LIMITS = (0.4, 0.2, 1.5)  # toy velocity limits (vx, vy, vyaw)


class MockRobot:
    def __init__(self, homing_s: float = 2.0, deadman_s: float = 0.5):
        self.homing_s = homing_s
        self.deadman_s = deadman_s
        self.lock = threading.Lock()
        self.t0 = time.monotonic()
        self.phase = "limp"            # limp → homing → ready
        self.homing_until = 0.0
        self.twist = (0.0, 0.0, 0.0)
        self.twist_t = -1e9
        self.twist_source = None
        self.head = [0.0, 0.0, 0.0, 0.0]
        self.pose = {"z": 0.0, "roll": 0.0, "pitch": 0.0, "active": False}
        self.pos = [0.0, 0.0, 0.0]
        self.yaw = 0.0
        self.last_step = time.monotonic()
        self.sitting = False
        self.log: list = []           # every message received, for tests

    # one control tick (called lazily before every read)
    def _advance(self):
        now = time.monotonic()
        dt, self.last_step = now - self.last_step, now
        if self.phase == "homing" and now >= self.homing_until:
            self.phase = "ready"
        req, app, lb = self._applied(now)
        c, s = math.cos(self.yaw), math.sin(self.yaw)
        self.pos[0] += (app[0] * c - app[1] * s) * dt
        self.pos[1] += (app[0] * s + app[1] * c) * dt
        self.yaw += app[2] * dt

    def _applied(self, now):
        req = list(self.twist)
        lb = []
        if self.phase != "ready" or self.sitting:
            return req, [0.0, 0.0, 0.0], (["not_ready"] if any(req) else [])
        if now - self.twist_t > self.deadman_s:
            return req, [0.0, 0.0, 0.0], (["deadman"] if any(req) else [])
        app = []
        for v, lim in zip(req, LIMITS):
            if abs(v) > lim:
                lb.append("max_velocity")
            app.append(max(-lim, min(lim, v)))
        return req, app, sorted(set(lb))

    def frame(self) -> dict:
        with self.lock:
            self._advance()
            now = time.monotonic()
            req, app, lb = self._applied(now)
            policy = "walk" if self.phase == "ready" else "held"
            pitch = self.pose["pitch"] if self.pose["active"] else 0.0
            roll = self.pose["roll"] if self.pose["active"] else 0.0
            return {
                "t": round(now - self.t0, 4),
                "move": {"requested": req, "applied": app, "source": self.twist_source, "limited_by": lb},
                "head": list(self.head),
                "policy": policy,
                "safety": {"fallen": False, "limp": self.phase == "limp",
                           "gravity": [math.sin(pitch), -math.sin(roll), -math.cos(pitch) * math.cos(roll)],
                           "picked_up": False},
                "loop": {"hz": 50.0, "missed": 0},
                "joints": [0.0] * 15,
                "velocities": [0.0] * 15,
                "odom": {"position": [round(v, 4) for v in self.pos], "yaw": round(self.yaw, 4)},
            }

    def handle(self, msg: dict, client: dict):
        """Return the result (or raise ValueError(code, message)) for one message."""
        method, params = msg.get("method"), msg.get("params") or {}
        if method not in PARAMS:
            raise RpcFail(-32601, f"Method not found: {method}")
        allowed = PARAMS[method]
        unknown = set(params) - allowed if allowed is not None else set()
        if unknown:
            raise RpcFail(-32602, f"{method}: unknown field(s) {sorted(unknown)}")
        with self.lock:
            self._advance()
            now = time.monotonic()
            if method == "hello":
                client["name"] = params.get("client")
                return {"api_version": 72, "daemon_version": "mock", "revision": None}
            if method == "robot.move":
                try:
                    self.twist = (float(params["vx"]), float(params["vy"]), float(params["vyaw"]))
                except KeyError as e:
                    raise RpcFail(-32602, f"robot.move: missing field {e}")
                self.twist_t = now
                self.twist_source = client.get("name")
                return None
            if method == "robot.head":
                self.head = [float(params.get(k, 0.0)) for k in ("neck_pitch", "head_pitch", "head_yaw", "head_roll")]
                return None
            if method == "robot.look":
                x, y, z = (float(params.get(k, 0.0)) for k in "xyz")
                self.head = [float(params.get("neck_pitch", 0.0)), math.atan2(-z, max(x, 1e-6)),
                             math.atan2(y, max(x, 1e-6)), 0.0]
                return {"head": dict(zip(("neck_pitch", "head_pitch", "head_yaw", "head_roll"), self.head))}
            if method == "robot.pose":
                self.pose.update({k: params[k] for k in params})
                return None
            if method == "robot.mouth":
                return None
            if method == "robot.enable":
                if params.get("on", True):
                    if self.phase == "limp":
                        self.phase = "homing"
                        self.homing_until = now + self.homing_s
                else:
                    pass  # policy off, torque kept (holds the pose)
                return {"phase": self.phase}
            if method == "robot.init":
                return {"phase": self.phase}
            if method == "robot.stop":
                self.twist = (0.0, 0.0, 0.0)
                self.twist_t = now
                return "ok"
            if method == "robot.relax":
                self.phase = "limp"
                self.twist = (0.0, 0.0, 0.0)
                return "ok"
            if method == "robot.rest":
                self.twist = (0.0, 0.0, 0.0)
                return "ok"
            if method == "robot.do":
                skill = params.get("skill")
                if skill not in SKILLS:
                    raise RpcFail(-32602, f"unknown skill {skill!r}; this robot has {sorted(SKILLS)}")
                if self.phase != "ready":
                    raise RpcFail(-32000, "not ready: send robot.enable first")
                if skill == "sit_toggle":
                    self.sitting = not self.sitting
                return "started"
            if method == "robot.subscribe":
                client["hz"] = params.get("hz") or 50
                return {"policies": {"walk": "mock.onnx"}}
            if method == "robot.health":
                return {"battery": {"volts": 7.6, "percent": 62}, "control_hz": 50.0, "servos_ok": 15,
                        "max_temp_c": 35}
            if method == "robot.mode":
                return "walk" if self.phase == "ready" else self.phase
            if method == "robot.skills":
                return [{"name": k, "runs_for": v} for k, v in SKILLS.items()]
        return None


class RpcFail(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message


class _Handler(socketserver.StreamRequestHandler):
    def handle(self):
        robot: MockRobot = self.server.robot
        client = {"hz": None, "name": None}
        wlock = threading.Lock()
        alive = threading.Event()
        alive.set()

        def write(obj):
            data = (json.dumps(obj) + "\n").encode()
            with wlock:
                self.wfile.write(data)
                self.wfile.flush()

        def stream():
            while alive.is_set():
                hz = client["hz"]
                if hz:
                    try:
                        write({"jsonrpc": "2.0", "method": "robot.state", "params": robot.frame()})
                    except OSError:
                        return
                    time.sleep(1.0 / hz)
                else:
                    time.sleep(0.01)

        threading.Thread(target=stream, daemon=True).start()
        try:
            for line in self.rfile:
                if not line.strip():
                    continue
                try:
                    msg = json.loads(line)
                except ValueError:
                    write({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
                    continue
                robot.log.append(msg)
                has_id = msg.get("id") is not None
                try:
                    result = robot.handle(msg, client)
                    if has_id:
                        write({"jsonrpc": "2.0", "id": msg["id"], "result": result})
                except RpcFail as e:
                    if has_id:
                        write({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": e.code, "message": e.message}})
        except OSError:
            pass
        finally:
            alive.clear()


class _TCP(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True


if hasattr(socketserver, "ThreadingUnixStreamServer"):
    class _Unix(socketserver.ThreadingUnixStreamServer):
        daemon_threads = True


class MockRobotd:
    """Run a mock robotd in background threads. Use as a context manager in tests."""

    def __init__(self, port: int = 0, host: str = "127.0.0.1", path: str = None, **robot_kwargs):
        self.robot = MockRobot(**robot_kwargs)
        if path:
            if os.path.exists(path):
                os.unlink(path)
            self.server = _Unix(path, _Handler)
            self.address = path
        else:
            self.server = _TCP((host, port), _Handler)
            self.address = "%s:%d" % self.server.server_address[:2]
        self.server.robot = self.robot
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    @property
    def log(self):
        return self.robot.log

    def start(self):
        self.thread.start()
        return self

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def __enter__(self):
        return self.start()

    def __exit__(self, *exc):
        self.stop()


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python -m microduck_real.mock", description="가짜 robotd (연습·테스트용)")
    ap.add_argument("--port", type=int, default=9077)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--unix", help="TCP 대신 이 경로의 Unix 소켓으로 열기")
    ap.add_argument("--homing", type=float, default=2.0, help="robot.enable 후 램프 시간(초)")
    a = ap.parse_args(argv)
    from .client import safe_console
    safe_console()
    srv = MockRobotd(port=a.port, host=a.host, path=a.unix, homing_s=a.homing)
    print(f"mock robotd listening on {srv.address}  (Ctrl+C 로 종료)")
    print(f"  python: md.connect({'path' if a.unix else 'tcp'}={srv.address!r})")
    try:
        srv.server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server.server_close()


if __name__ == "__main__":
    main()

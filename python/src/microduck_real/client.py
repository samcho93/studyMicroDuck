"""Transport: one robotd JSON-RPC 2.0 connection (newline-delimited JSON).

robotd listens on the unix socket ``/run/robotd.sock``. From a laptop the socket is reached
through SSH forwarding: either to a local unix socket (Linux/macOS) or to a local TCP port
(any OS, including Windows, whose Python has no ``AF_UNIX``). ``ssh=`` starts that tunnel.

Two message families, and the difference matters:

* **notifications** (no ``id``, never answered): continuous intents such as ``robot.move``,
  ``robot.head``, ``robot.pose``, ``robot.mouth``. Last writer wins.
* **requests** (with ``id``, answered with ``result`` or ``error``): everything else.

robotd zeroes the walking velocity when no ``robot.move`` arrived for 500 ms (the deadman).
:class:`Connection` keeps the last non-zero twist alive by re-sending it at ``keepalive_hz``.
"""
from __future__ import annotations

import itertools
import json
import math
import os
import queue
import shutil
import socket
import subprocess
import threading
import time
from typing import Any, Callable, Optional

ROBOT_SOCKET = "/run/robotd.sock"
API_VERSION = 72  # duck-ipc-proto API_VERSION at the time this client was written
NOTIFY_METHODS = frozenset({"robot.move", "robot.head", "robot.pose", "robot.mouth"})


class RpcError(Exception):
    """robotd answered a request with an error (the robot is fine; the request was refused)."""

    def __init__(self, method: str, error: dict):
        self.method = method
        self.code = (error or {}).get("code")
        self.message = (error or {}).get("message") or "refused"
        super().__init__(f"{method}: {self.message} (code {self.code})")


def safe_console() -> None:
    """Keep Korean messages from crashing a console whose code page cannot encode them."""
    import sys
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _parse_tcp(tcp) -> tuple:
    if isinstance(tcp, str):
        host, _, port = tcp.rpartition(":")
        return (host or "127.0.0.1", int(port))
    return (tcp[0], int(tcp[1]))


def ssh_command(target: str, port: int, remote_socket: str = ROBOT_SOCKET, ssh: str = "ssh",
                extra: Optional[list] = None) -> list:
    """The command that forwards 127.0.0.1:<port> to the robot's unix socket."""
    return [ssh, "-N", "-o", "ExitOnForwardFailure=yes", *(extra or []),
            "-L", f"127.0.0.1:{port}:{remote_socket}", target]


class Connection:
    """One connection to robotd.

    Exactly one of ``path`` (unix socket), ``tcp`` (``"host:port"`` or a tuple) or ``ssh``
    (``"user@robot"``; starts ``ssh -N -L`` itself) may be given. With none, the environment
    variables ``MICRODUCK_SSH``, ``MICRODUCK_TCP``, ``MICRODUCK_SOCKET`` are tried, then
    ``/run/robotd.sock`` (running on the robot itself).
    """

    def __init__(self, path: Optional[str] = None, tcp=None, ssh: Optional[str] = None, *,
                 name: str = "microduck-real", subscribe_hz: Optional[int] = 10,
                 timeout: float = 5.0, keepalive_hz: float = 10.0, ssh_extra: Optional[list] = None,
                 connect_timeout: float = 20.0):
        if path is None and tcp is None and ssh is None:
            ssh = os.environ.get("MICRODUCK_SSH") or None
            tcp = os.environ.get("MICRODUCK_TCP") or None
            path = os.environ.get("MICRODUCK_SOCKET") or None
            if ssh is None and tcp is None and path is None:
                if os.path.exists(ROBOT_SOCKET):
                    path = ROBOT_SOCKET
                else:
                    raise ConnectionError(
                        "robotd 연결 대상을 모릅니다. connect(ssh='microduck@<로봇IP>'), "
                        "connect(tcp='127.0.0.1:9000'), connect(path='/tmp/robotd.sock') 중 하나를 쓰거나 "
                        "환경 변수 MICRODUCK_SSH / MICRODUCK_TCP / MICRODUCK_SOCKET 을 설정하세요.")
        if sum(x is not None for x in (path, tcp, ssh)) != 1:
            raise ValueError("path, tcp, ssh 중 하나만 지정하세요")

        self.timeout = timeout
        self.name = name
        self._tunnel: Optional[subprocess.Popen] = None
        self._ids = itertools.count(1)
        self._wlock = threading.Lock()
        self._plock = threading.Lock()
        self._pending: dict = {}
        self._closed = threading.Event()
        self._listeners: list = []
        self._state_cv = threading.Condition()
        self.state: Optional[dict] = None
        self.state_time: Optional[float] = None
        self.notifications: dict = {}
        self.t0 = time.monotonic()

        if ssh is not None:
            self.sock = self._open_ssh(ssh, ssh_extra, connect_timeout)
            self.address = f"ssh {ssh}"
        elif tcp is not None:
            addr = _parse_tcp(tcp)
            self.sock = socket.create_connection(addr, timeout=connect_timeout)
            self.address = f"tcp {addr[0]}:{addr[1]}"
        else:
            if not hasattr(socket, "AF_UNIX"):
                raise OSError("이 Python은 Unix 소켓을 지원하지 않습니다(Windows). tcp= 또는 ssh= 를 쓰세요.")
            self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self.sock.settimeout(connect_timeout)
            self.sock.connect(path)
            self.address = f"unix {path}"
        self.sock.settimeout(None)
        self._rf = self.sock.makefile("rb")

        self._twist = (0.0, 0.0, 0.0)
        self._twist_lock = threading.Lock()
        self.keepalive_hz = keepalive_hz
        self._reader = threading.Thread(target=self._read_loop, name="robotd-reader", daemon=True)
        self._reader.start()
        self._keeper = threading.Thread(target=self._keepalive_loop, name="robotd-keepalive", daemon=True)
        self._keeper.start()

        self.hello = self.call("hello", {"api_version": API_VERSION, "client": name})
        self.subscribed = None
        if subscribe_hz:
            self.subscribed = self.call("robot.subscribe", {"hz": int(subscribe_hz)})

    # ------------------------------------------------------------------ transport
    def _open_ssh(self, target, extra, connect_timeout):
        exe = shutil.which("ssh")
        if exe is None:
            raise FileNotFoundError("ssh 명령을 찾을 수 없습니다. OpenSSH 클라이언트를 설치하세요.")
        port = _free_port()
        cmd = ssh_command(target, port, ssh=exe, extra=extra)
        # stdin stays the terminal so a password prompt still works; stderr is kept for errors.
        self._tunnel = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        deadline = time.monotonic() + connect_timeout
        last = None
        while time.monotonic() < deadline:
            if self._tunnel.poll() is not None:
                err = self._tunnel.stderr.read().decode(errors="replace").strip()
                raise ConnectionError(f"SSH 터널이 종료되었습니다: {err or '원인 불명'}")
            try:
                s = socket.create_connection(("127.0.0.1", port), timeout=1.0)
                return s
            except OSError as e:
                last = e
                time.sleep(0.2)
        self._tunnel.terminate()
        raise ConnectionError(f"SSH 터널 포트 {port}에 연결하지 못했습니다: {last}")

    def _send(self, msg: dict) -> None:
        if self._closed.is_set():
            raise ConnectionError("robotd 연결이 닫혔습니다")
        data = (json.dumps(msg, separators=(",", ":")) + "\n").encode()
        with self._wlock:
            self.sock.sendall(data)

    def _read_loop(self) -> None:
        try:
            for line in self._rf:
                line = line.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except ValueError:
                    continue
                if msg.get("id") is not None:
                    with self._plock:
                        q = self._pending.pop(msg["id"], None)
                    if q is not None:
                        q.put(msg)
                    continue
                method = msg.get("method")
                if not method:
                    continue
                params = msg.get("params")
                if method == "robot.state":
                    with self._state_cv:
                        self.state = params
                        self.state_time = time.monotonic()
                        self._state_cv.notify_all()
                else:
                    self.notifications[method] = params
                for fn in list(self._listeners):
                    try:
                        fn(method, params)
                    except Exception:  # a listener must never kill the reader
                        pass
        except OSError:
            pass
        finally:
            self._closed.set()
            with self._plock:
                waiting, self._pending = self._pending, {}
            for q in waiting.values():
                q.put({"error": {"code": None, "message": "connection closed"}, "_closed": True})
            with self._state_cv:
                self._state_cv.notify_all()

    def _keepalive_loop(self) -> None:
        while not self._closed.wait(1.0 / self.keepalive_hz):
            with self._twist_lock:
                tw = self._twist
            if tw != (0.0, 0.0, 0.0):
                try:
                    self.notify("robot.move", {"vx": tw[0], "vy": tw[1], "vyaw": tw[2]})
                except OSError:
                    return
                except ConnectionError:
                    return

    # ------------------------------------------------------------------ public
    @property
    def closed(self) -> bool:
        return self._closed.is_set()

    def notify(self, method: str, params: Optional[dict] = None) -> None:
        """Send a notification: no id, no answer."""
        self._send({"jsonrpc": "2.0", "method": method, "params": params or {}})

    def request(self, method: str, params: Optional[dict] = None, timeout: Optional[float] = None) -> dict:
        """Send a request and return robotd's whole answer (``result`` or ``error``)."""
        i = next(self._ids)
        q: queue.Queue = queue.Queue(maxsize=1)
        with self._plock:
            self._pending[i] = q
        try:
            self._send({"jsonrpc": "2.0", "id": i, "method": method, "params": params or {}})
        except Exception:
            with self._plock:
                self._pending.pop(i, None)
            raise
        budget = self.timeout if timeout is None else timeout
        try:
            msg = q.get(timeout=budget)
        except queue.Empty:
            with self._plock:
                self._pending.pop(i, None)
            raise TimeoutError(f"{method}: {budget:g}초 안에 응답이 없습니다") from None
        if msg.get("_closed"):
            raise ConnectionError(f"{method}: 응답 전에 robotd 연결이 닫혔습니다")
        return msg

    def call(self, method: str, params: Optional[dict] = None, timeout: Optional[float] = None) -> Any:
        """Send a request and return its ``result``; raise :class:`RpcError` on ``error``."""
        msg = self.request(method, params, timeout)
        if "error" in msg and msg["error"] is not None:
            raise RpcError(method, msg["error"])
        return msg.get("result")

    def set_twist(self, vx: float, vy: float = 0.0, vyaw: float = 0.0) -> None:
        """Set the walking intent and keep it alive (re-sent at keepalive_hz) until changed."""
        tw = (float(vx), float(vy), float(vyaw))
        if not all(math.isfinite(v) for v in tw):
            raise ValueError(f"속도는 유한한 수여야 합니다: {tw}")
        with self._twist_lock:
            self._twist = tw
        self.notify("robot.move", {"vx": tw[0], "vy": tw[1], "vyaw": tw[2]})

    def clear_twist(self) -> None:
        with self._twist_lock:
            self._twist = (0.0, 0.0, 0.0)

    @property
    def twist(self) -> tuple:
        with self._twist_lock:
            return self._twist

    def wait_state(self, timeout: float = 1.0, newer_than: Optional[float] = None) -> Optional[dict]:
        """The latest robot.state frame, waiting up to ``timeout`` for one (newer than a time)."""
        deadline = time.monotonic() + timeout
        with self._state_cv:
            while (self.state is None or (newer_than is not None and (self.state_time or 0) <= newer_than)) \
                    and not self.closed:
                left = deadline - time.monotonic()
                if left <= 0:
                    break
                self._state_cv.wait(left)
            return self.state

    def add_listener(self, fn: Callable[[str, Any], None]) -> None:
        self._listeners.append(fn)

    def remove_listener(self, fn) -> None:
        try:
            self._listeners.remove(fn)
        except ValueError:
            pass

    def close(self, stop: bool = True) -> None:
        """Stop walking (if a twist was active), then close the socket and any SSH tunnel."""
        if not self.closed:
            moving = self.twist != (0.0, 0.0, 0.0)
            self.clear_twist()
            if stop and moving:
                try:
                    self.call("robot.stop", timeout=1.0)
                except Exception:
                    pass
            try:
                self.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            self.sock.close()
        if self._tunnel is not None and self._tunnel.poll() is None:
            self._tunnel.terminate()
            try:
                self._tunnel.wait(3)
            except subprocess.TimeoutExpired:
                self._tunnel.kill()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def __repr__(self):
        return f"<microduck_real.Connection {self.address}{' closed' if self.closed else ''}>"

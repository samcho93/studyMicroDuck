"""Command line: quick checks against a robot (or the mock).

    python -m microduck_real --ssh microduck@192.168.1.42 health
    python -m microduck_real --tcp 127.0.0.1:9077 state
    python -m microduck_real --tcp 127.0.0.1:9077 monitor --hz 5
    python -m microduck_real --tcp 127.0.0.1:9077 rpc robot.do '{"skill": "roulade"}'
"""
from __future__ import annotations

import argparse
import json
import sys
import time

from .client import Connection, RpcError, safe_console


def main(argv=None):
    safe_console()
    ap = argparse.ArgumentParser(prog="microduck-real", description="실물 microDuck robotd 클라이언트 (비공식)")
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--ssh", help="user@로봇IP (ssh -L 터널을 직접 엽니다)")
    g.add_argument("--tcp", help="host:port (이미 열어 둔 TCP 터널 또는 mock)")
    g.add_argument("--socket", help="Unix 소켓 경로 (로봇 위 /run/robotd.sock 또는 터널)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("health", help="robot.health")
    sub.add_parser("state", help="robot.state 한 프레임")
    sub.add_parser("skills", help="robot.skills")
    m = sub.add_parser("monitor", help="robot.state 를 계속 출력 (Ctrl+C 종료)")
    m.add_argument("--hz", type=int, default=5)
    r = sub.add_parser("rpc", help="임의의 요청: rpc METHOD [JSON]")
    r.add_argument("method")
    r.add_argument("params", nargs="?", default="{}")
    a = ap.parse_args(argv)

    hz = a.hz if a.cmd == "monitor" else 10
    conn = Connection(path=a.socket, tcp=a.tcp, ssh=a.ssh, subscribe_hz=hz)
    try:
        if a.cmd == "health":
            print(json.dumps(conn.call("robot.health"), indent=2, ensure_ascii=False))
        elif a.cmd == "skills":
            print(json.dumps(conn.call("robot.skills"), indent=2, ensure_ascii=False))
        elif a.cmd == "state":
            print(json.dumps(conn.wait_state(2.0), indent=2, ensure_ascii=False))
        elif a.cmd == "monitor":
            last = None
            while True:
                s = conn.wait_state(2.0, newer_than=last)
                last = conn.state_time
                if s is None:
                    print("(상태 없음)")
                    continue
                mv = s.get("move", {})
                print(f"t={s.get('t')} policy={s.get('policy')} req={mv.get('requested')} "
                      f"app={mv.get('applied')} limited_by={mv.get('limited_by')}", flush=True)
        elif a.cmd == "rpc":
            print(json.dumps(conn.request(a.method, json.loads(a.params)), indent=2, ensure_ascii=False))
    except RpcError as e:
        print("refused:", e, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        pass
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

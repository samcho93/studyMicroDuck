"""Playground 'hello' on a real robot (or the mock).

    python examples/hello_real.py --ssh microduck@192.168.1.42
    python -m microduck_real.mock --port 9077 & python examples/hello_real.py --tcp 127.0.0.1:9077
"""
import argparse
import asyncio

import microduck_real as md
from microduck_real import robot, sim


async def main():
    # ---- the Playground code, unchanged except for the import ----
    await robot.start()
    print("mode:", robot.mode())

    robot.move(0.3)              # 전진 0.3 m/s (실물: 자동 재전송)
    await sim.wait(3)            # 실물: 실제 3초
    robot.stop()

    await sim.wait(1)
    s = robot.state()
    print("odom:", s.get("odom"))
    print("move:", s.get("move"))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--ssh")
    ap.add_argument("--tcp")
    ap.add_argument("--socket")
    a = ap.parse_args()
    md.connect(ssh=a.ssh, tcp=a.tcp, path=a.socket)
    try:
        asyncio.run(main())
    finally:
        md.close()

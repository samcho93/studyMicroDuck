"""microduck_real — talk to a real microDuck's robotd with the Playground's names.

    import microduck_real as md
    from microduck_real import robot, sim

    md.connect(ssh="microduck@192.168.1.42")   # or tcp="127.0.0.1:9000", path="/tmp/robotd.sock"
    robot.start()
    robot.move(0.3)          # kept alive against robotd's 500 ms deadman
    sim.wait(2)              # wall-clock seconds on a real robot
    robot.stop()

Unofficial; not affiliated with Pollen Robotics. See README.md.
"""
from .api import *  # noqa: F401,F403
from .api import __all__ as _api_all
from .client import API_VERSION, NOTIFY_METHODS, ROBOT_SOCKET, Connection, RpcError, ssh_command
from .runner import run_file, run_source

__version__ = "0.2.0"
__all__ = list(_api_all) + ["Connection", "API_VERSION", "NOTIFY_METHODS", "ROBOT_SOCKET", "ssh_command",
                                "run_file", "run_source"]

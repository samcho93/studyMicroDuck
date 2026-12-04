"""Tests against the mock robotd: python -m unittest discover -s tests (from python/)."""
import asyncio
import os
import socket
import sys
import tempfile
import time
import unittest
import warnings

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

import microduck_real as md  # noqa: E402
from microduck_real import robot, sim  # noqa: E402
from microduck_real.mock import MockRobotd  # noqa: E402


class Base(unittest.TestCase):
    def setUp(self):
        self.srv = MockRobotd(homing_s=0.3).start()
        self.conn = md.connect(tcp=self.srv.address, subscribe_hz=20, keepalive_hz=10)

    def tearDown(self):
        md.close()
        self.srv.stop()

    def sent(self, method, wait=0.5):
        """Messages the mock received; notifications are fire-and-forget, so give them a moment."""
        deadline = time.monotonic() + wait
        while True:
            got = [m for m in self.srv.log if m.get("method") == method]
            if got or time.monotonic() > deadline:
                return got
            time.sleep(0.01)


class TestConnection(Base):
    def test_hello_and_subscribe(self):
        self.assertEqual(self.conn.hello["api_version"], 72)
        self.assertEqual(self.sent("hello")[0]["params"]["client"], "microduck-real")
        s = robot.state()
        self.assertIsNotNone(s)
        self.assertIn("move", s)

    def test_unknown_param_is_refused(self):
        with self.assertRaises(md.RpcError) as cm:
            self.conn.call("robot.look", {"x": 1, "y": 0, "z": 0, "typo": 1})
        self.assertEqual(cm.exception.code, -32602)
        ans = md.rpc("robot.nope")
        self.assertEqual(ans["error"]["code"], -32601)

    def test_connection_drop_fails_pending(self):
        self.conn.sock.shutdown(socket.SHUT_RDWR)   # the link drops under the client
        time.sleep(0.2)
        self.assertTrue(self.conn.closed)
        with self.assertRaises((ConnectionError, OSError)):
            self.conn.call("robot.health", timeout=1)


class TestRobot(Base):
    def test_start_enables_and_waits_for_policy(self):
        t = time.monotonic()
        mode = robot.start()
        self.assertEqual(mode, "walk")
        self.assertGreaterEqual(time.monotonic() - t, 0.25)
        self.assertEqual(self.sent("robot.enable")[0]["params"], {"on": True})

    def test_move_is_notification_and_kept_alive(self):
        robot.start()
        robot.move(0.3)
        sim.wait(1.2)
        moves = self.sent("robot.move")
        self.assertTrue(all("id" not in m for m in moves), "robot.move must not carry an id")
        self.assertGreaterEqual(len(moves), 9)
        s = robot.state()
        self.assertAlmostEqual(s["move"]["applied"][0], 0.3)
        self.assertNotIn("deadman", s["move"]["limited_by"])
        self.assertEqual(s["move"]["source"], "microduck-real")
        self.assertGreater(s["odom"]["position"][0], 0.2)

    def test_stop_ends_keepalive(self):
        robot.start()
        robot.move(0.3)
        sim.wait(0.3)
        robot.stop()
        n = len(self.sent("robot.move"))
        sim.wait(0.5)
        self.assertEqual(len(self.sent("robot.move")), n)
        self.assertEqual(len(self.sent("robot.stop")), 1)
        self.assertEqual(robot.state()["move"]["applied"], [0.0, 0.0, 0.0])

    def test_raw_rpc_move_hits_deadman(self):
        robot.start()
        ans = md.rpc("robot.move", {"vx": 0.3, "vy": 0, "vyaw": 0})
        self.assertEqual(ans, {"jsonrpc": "2.0", "result": None})
        sim.wait(0.8)
        s = robot.state()
        self.assertEqual(s["move"]["applied"][0], 0.0)
        self.assertIn("deadman", s["move"]["limited_by"])

    def test_head_look_pose_mouth(self):
        robot.head(head_yaw=0.4)
        self.assertEqual(self.sent("robot.head")[-1]["params"]["head_yaw"], 0.4)
        r = robot.look(0.5, 0.1, 0.0)
        self.assertIn("head", r)
        with warnings.catch_warnings(record=True) as w:
            warnings.simplefilter("always")
            robot.pose(z=-0.1, pitch=0.1)
        self.assertTrue(any("학습 범위" in str(x.message) for x in w))
        p = self.sent("robot.pose")[-1]["params"]
        self.assertEqual(p["z"], -0.025)
        self.assertEqual(p["active"], True)
        robot.mouth(0.5)
        self.assertTrue(all("id" not in m for m in self.sent("robot.head") + self.sent("robot.pose")))

    def test_do_skills_and_refusal(self):
        robot.start()
        self.assertEqual(robot.do("roulade"), "started")
        with self.assertRaises(md.RpcError):
            robot.do("kick")   # the simulator's name, not the robot's
        names = [s["name"] for s in robot.skills()]
        self.assertIn("sit_toggle", names)

    def test_joints_health_battery(self):
        self.assertEqual(len(robot.joints()), 15)
        self.assertEqual(robot.battery()["volts"], 7.6)

    def test_unsupported(self):
        for f in (robot.fk, robot.manual, sim.push, md.train_ppo, robot.emotion):
            with self.assertRaises(NotImplementedError):
                f("x")
        with warnings.catch_warnings(record=True):
            warnings.simplefilter("always")
            sim.reset()  # warns, does not raise


class TestRecordAndAsync(Base):
    def test_record_aliases(self):
        robot.start()
        robot.move(0.2)
        data = md.record(0.6, ("t", "vx", "vx_cmd", "pitch", "x", "left_knee", "limited_by"))
        robot.stop()
        self.assertGreaterEqual(len(data["t"]), 8)
        self.assertAlmostEqual(data["t"][0], 0.0)
        self.assertAlmostEqual(data["vx_cmd"][-1], 0.2)
        self.assertAlmostEqual(data["pitch"][-1], 0.0, places=6)
        self.assertEqual(len(data["x"]), len(data["t"]))

    def test_playground_style_async_code_runs(self):
        async def main():
            mode = await robot.start()
            robot.move(0.3)
            await sim.wait(0.5)
            robot.stop()
            data = await md.record(0.3, ("t", "vx"))
            ans = await md.rpc("robot.health")
            return mode, data, ans

        mode, data, ans = asyncio.run(main())
        self.assertEqual(mode, "walk")
        self.assertTrue(data["t"])
        self.assertEqual(ans["result"]["battery"]["percent"], 62)


@unittest.skipUnless(hasattr(socket, "AF_UNIX") and hasattr(__import__("socketserver"), "ThreadingUnixStreamServer"),
                     "Unix sockets not available on this platform")
class TestUnixSocket(unittest.TestCase):
    def test_unix_path(self):
        path = os.path.join(tempfile.mkdtemp(), "robotd.sock")
        with MockRobotd(path=path, homing_s=0.1):
            with md.Connection(path=path) as c:
                self.assertEqual(c.call("robot.health")["servos_ok"], 15)


class TestSshCommand(unittest.TestCase):
    def test_ssh_command(self):
        cmd = md.ssh_command("microduck@10.0.0.2", 9123, ssh="ssh")
        self.assertEqual(cmd[-3:], ["-L", "127.0.0.1:9123:/run/robotd.sock", "microduck@10.0.0.2"])
        self.assertIn("ExitOnForwardFailure=yes", cmd)

    def test_no_target_explains(self):
        for k in ("MICRODUCK_SSH", "MICRODUCK_TCP", "MICRODUCK_SOCKET"):
            os.environ.pop(k, None)
        if os.path.exists("/run/robotd.sock"):
            self.skipTest("running on a robot")
        with self.assertRaises(ConnectionError) as cm:
            md.Connection()
        self.assertIn("MICRODUCK_SSH", str(cm.exception))


if __name__ == "__main__":
    unittest.main()

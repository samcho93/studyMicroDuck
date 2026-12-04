"""Run Playground code unchanged on the real robot.

    microduck-real --ssh microduck@192.168.1.42 run my_playground_code.py

Playground code uses top-level ``await`` and ``import microduck``. This runner compiles the file
with top-level await allowed, makes ``import microduck`` resolve to ``microduck_real`` and runs it
in an event loop, so the slow calls (``await robot.start()``, ``await sim.wait(2)``) behave as in
the browser. Inside the script ``md.__name__ == "microduck_real"`` tells it that it is on the robot.
"""
from __future__ import annotations

import ast
import asyncio
import inspect
import sys


def run_source(source: str, filename: str = "<playground>", argv=None) -> dict:
    """Execute Playground-style source; returns the script's globals."""
    import microduck_real
    from .client import safe_console

    safe_console()  # Playground code prints Korean; a cp1252 console must not crash it
    sys.modules.setdefault("microduck", microduck_real)  # `import microduck as md` → this package
    code = compile(source, filename, "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, dont_inherit=True)
    g = {"__name__": "__main__", "__file__": filename, "__builtins__": __builtins__}
    old_argv = sys.argv
    sys.argv = [filename, *(argv or [])]

    async def main():
        res = eval(code, g)  # a coroutine when the source uses top-level await
        if inspect.iscoroutine(res):
            await res

    try:
        asyncio.run(main())
    finally:
        sys.argv = old_argv
    return g


def run_file(path: str, argv=None) -> dict:
    with open(path, encoding="utf-8") as f:
        return run_source(f.read(), path, argv)

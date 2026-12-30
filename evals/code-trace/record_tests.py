"""Pytest plugin that records which functions of a checkout each test runs, for `tests.ts`.

Start it in the checkout, with Python 3.12 or newer and without parallel workers:

    RAN=/tmp/ran.json PYTHONPATH=<pantry>/evals/code-trace:src python -m pytest -p record_tests

It sees only the process of the tests. What a test starts in another process is not recorded.
"""

import json
import os
import sys

import pytest

ROOT = os.getcwd() + os.sep
TOOL = 3  # < A free number between those that Python reserves for debuggers and profilers.
ran: dict[str, set[tuple[str, str]]] = {}
current: str | None = None


def started(code, _offset):
    # > At the end of the process, Python clears the globals while functions still start.
    if ROOT is None or not code.co_filename.startswith(ROOT) or "site-packages" in code.co_filename:
        return sys.monitoring.DISABLE
    if current is not None:
        path = code.co_filename[len(ROOT) :].replace(os.sep, "/")
        ran.setdefault(current, set()).add((path, code.co_qualname.replace(".<locals>", "")))
    return None


sys.monitoring.use_tool_id(TOOL, "record_tests")
sys.monitoring.register_callback(TOOL, sys.monitoring.events.PY_START, started)
sys.monitoring.set_events(TOOL, sys.monitoring.events.PY_START)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_protocol(item):
    global current
    current = item.nodeid.split("[")[0]
    yield
    current = None


def pytest_sessionfinish():
    sys.monitoring.set_events(TOOL, 0)
    with open(os.environ["RAN"], "w", encoding="utf-8") as file:
        json.dump({test: sorted(functions) for test, functions in ran.items()}, file)

"""The shared server contract (packages/sdk-spec/contract/server) against this SDK, through contract_harness.py.

Runs node's server-run.mjs, which starts the harness once per scenario against the mock. Skipped when node or the
sdk-spec folder is not there (for example in the split loyaltte/sdk-python repository), unless
LOYALTTE_CONTRACT_REQUIRED=1, which makes that a failure.
"""

from __future__ import annotations

import os
import shutil
import subprocess  # noqa: S404
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
RUNNER = HERE.parents[1] / "sdk-spec" / "contract" / "server-run.mjs"
HARNESS = HERE / "contract_harness.py"


def _missing(reason: str) -> None:
    if os.environ.get("LOYALTTE_CONTRACT_REQUIRED") == "1":
        pytest.fail(f"LOYALTTE_CONTRACT_REQUIRED=1 but {reason}")
    pytest.skip(reason)


def test_server_contract() -> None:
    if not RUNNER.is_file():
        _missing("packages/sdk-spec is not next to this package: contract not run")
    node = shutil.which("node")
    if node is None:
        _missing("node is needed to run the contract runner")
        return
    command = f'"{sys.executable}" -I "{HARNESS}"'
    done = subprocess.run(  # noqa: S603
        [node, str(RUNNER), "--harness", command], capture_output=True, text=True, timeout=600, check=False
    )
    failures = [line for line in done.stdout.splitlines() if not line.startswith("ok ")]
    assert done.returncode == 0, "\n".join(failures + [done.stderr])
    assert "33/33" in done.stdout or "scenarios passed" in done.stdout

"""The Python SDK's end of the server contract (packages/sdk-spec/contract/README.md, "Server SDK harness").

One JSON command per line on stdin, one JSON answer per line on stdout. Driven by
  node packages/sdk-spec/contract/server-run.mjs --harness "python -I packages/sdk-python/tests/contract_harness.py"
"""

from __future__ import annotations

import io
import json
import logging
import os
import sys
import traceback
from typing import Any, Callable, Dict, List, Optional

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))  # python -I ignores the cwd

from loyaltte import Loyaltte, __version__  # noqa: E402

client: Optional[Loyaltte] = None
waits: List[int] = []
seen: List[BaseException] = []  # every error raised so far
logs = io.StringIO()  # everything the SDK logs, at any level

_handler = logging.StreamHandler(logs)
_root = logging.getLogger()
_root.addHandler(_handler)
_root.setLevel(logging.DEBUG)


# The contract names its error types by one set of names. Two of Python's are builtins (PermissionError,
# ConnectionError), so the SDK's classes are PermissionDeniedError and APIConnectionError: the harness reports
# the contract's name for the first class in the error's MRO that has one (so InvalidArgumentError -> ValidationError).
CONTRACT_TYPES = {
    "LoyaltteError": "LoyaltteError",
    "AuthenticationError": "AuthenticationError",
    "PermissionDeniedError": "PermissionError",
    "NotFoundError": "NotFoundError",
    "ConflictError": "ConflictError",
    "ValidationError": "ValidationError",
    "RateLimitError": "RateLimitError",
    "ApiError": "ApiError",
    "APIConnectionError": "ConnectionError",
}


def contract_type(error: BaseException) -> str:
    for cls in type(error).__mro__:
        if cls.__name__ in CONTRACT_TYPES:
            return CONTRACT_TYPES[cls.__name__]
    return type(error).__name__


def describe(error: BaseException) -> Dict[str, Any]:
    return {
        "type": contract_type(error),
        "status": getattr(error, "status", None),
        "code": getattr(error, "code", None),
        "message": str(getattr(error, "message", error)),
        "fields": getattr(error, "fields", None) or None,  # the SDK uses {} for "none"
        "request_id": getattr(error, "request_id", None),
        "retry_after": getattr(error, "retry_after", None),
        "idempotency_key": getattr(error, "idempotency_key", None),
    }


def _fake_sleep(seconds: float) -> None:
    waits.append(round(seconds * 1000))


def _operations(c: Loyaltte) -> Dict[str, Callable[..., Any]]:
    return {
        "checkKey": lambda i, k: c.key.retrieve(),
        "serverTrackEvents": lambda i, k: c.events.send(i["body"]["events"]),
        "serverIdentify": lambda i, k: c.visitors.identify(**i["body"]),
        "lookupCustomer": lambda i, k: c.customers.lookup(**i.get("query", {})),
        "getCustomer": lambda i, k: c.customers.retrieve(i["path"]["customer_id"]),
        "getCustomerPoints": lambda i, k: c.customers.points(i["path"]["customer_id"]),
        "previewBill": lambda i, k: c.bills.preview(i["body"]),
        "recordBill": lambda i, k: c.bills.create(i["body"], **k),
        "recordReturn": lambda i, k: c.returns.create(i["body"], **k),
    }


def handle(command: Dict[str, Any]) -> Any:
    global client
    cmd = command["cmd"]
    if cmd == "init":
        options: Dict[str, Any] = {"base_url": command["base_url"]}
        if command.get("max_retries") is not None:
            options["max_retries"] = command["max_retries"]
        if command.get("timeout_ms") is not None:
            options["timeout"] = command["timeout_ms"] / 1000
        if command.get("fake_sleep"):
            options["sleep"] = _fake_sleep
        client = Loyaltte(command["secret_key"], **options)
        return {"sdk_header": f"python/{__version__}"}
    if cmd == "call":
        assert client is not None, "init first"
        run = _operations(client).get(command["operation"])
        if run is None:
            raise RuntimeError(f"no such operation {command['operation']}")
        kwargs = {}
        if command.get("idempotency_key") is not None:
            kwargs["idempotency_key"] = command["idempotency_key"]
        return run(command.get("input") or {}, kwargs)
    if cmd == "waits":
        return waits
    if cmd == "texts":
        texts = [logs.getvalue()]
        if client is not None:
            texts += [str(client), repr(client), f"{client}", f"{client!r}", repr(vars(client)), repr(vars(client._http))]
        for error in seen:
            texts += [
                str(error),
                repr(error),
                "".join(traceback.format_exception(type(error), error, error.__traceback__)),
                repr(vars(error)),
                json.dumps(describe(error)),
            ]
        return texts
    raise RuntimeError(f"unknown command {cmd}")


for line in sys.stdin:
    if not line.strip():
        continue
    command = json.loads(line)
    try:
        reply: Dict[str, Any] = {"id": command["id"], "ok": True, "result": handle(command)}
    except Exception as exc:
        seen.append(exc)
        reply = {"id": command["id"], "ok": False, "error": describe(exc)}
    sys.stdout.write(json.dumps(reply) + "\n")
    sys.stdout.flush()

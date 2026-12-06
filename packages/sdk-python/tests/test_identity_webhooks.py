import base64
import hashlib
import hmac
import json
import subprocess
import sys
from pathlib import Path
from typing import List, Tuple

import pytest

from loyaltte import InvalidArgumentError, ValidationError, WebhookSignatureError, sign_identity, webhooks

ROOT = Path(__file__).resolve().parents[1]
IDENTITY = json.loads((ROOT.parents[0] / "sdk-spec" / "contract" / "rules" / "identity.json").read_text("utf-8"))
SECRET = IDENTITY["secret"]
WHSEC = "whsec_contract_test_secret_0001"
NOW = 1794000000
BODY = '{"id":"7a8b9c0d","type":"purchase.completed","data":{"note":"Åsa ü 日本"}}'.encode()


def mac(t: int, body: bytes = BODY, secret: str = WHSEC) -> str:
    return hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()


@pytest.mark.parametrize("v", IDENTITY["vectors"], ids=lambda v: v["customer_id"])
def test_identity_vectors(v: dict) -> None:  # type: ignore[type-arg]
    bound = sign_identity(SECRET, v["customer_id"], v["install_id"], v["timestamp"])
    assert bound["signature"] == v["install_bound"]
    assert bound["bind"] == "install"
    assert bound["customer_id"] == v["customer_id"] and bound["timestamp"] == v["timestamp"]
    plain = sign_identity(SECRET, v["customer_id"], None, v["timestamp"])
    assert plain["signature"] == v["plain"]
    assert plain["bind"] is None


def test_sign_defaults_timestamp_and_validates() -> None:
    assert isinstance(sign_identity(SECRET, "c1", "inst")["timestamp"], int)
    with pytest.raises(ValueError):
        sign_identity("", "c1")
    with pytest.raises(ValueError):
        sign_identity(SECRET, "")
    with pytest.raises(ValueError):
        sign_identity(SECRET, "c1", timestamp=1.5)  # type: ignore[arg-type]


@pytest.mark.parametrize("r", IDENTITY["refusals"], ids=lambda r: r["note"])
def test_sign_refuses_a_colon_in_the_install_id(r: dict) -> None:  # type: ignore[type-arg]
    with pytest.raises(InvalidArgumentError) as caught:
        sign_identity(SECRET, r["customer_id"], r["install_id"], r["timestamp"])
    assert isinstance(caught.value, ValidationError) and isinstance(caught.value, ValueError)
    assert caught.value.code == "INVALID_ARGUMENT" and caught.value.status is None
    assert caught.value.fields == {"install_id": "invalid"}


def test_verify_valid_and_rotation() -> None:
    assert webhooks.verify(WHSEC, f"t={NOW},v1={mac(NOW)}", BODY, now=NOW)
    other = mac(NOW, b"tampered")
    assert webhooks.verify(WHSEC, f"t={NOW},v1={other},v1={mac(NOW)}", BODY, now=NOW)
    assert webhooks.verify(WHSEC, f"t={NOW}, v1={mac(NOW)}", BODY, now=NOW)  # spaces after commas


def test_verify_secret_rotation_list() -> None:
    old = "whsec_old"
    header = f"t={NOW},v1={mac(NOW, secret=old)}"
    assert webhooks.verify([WHSEC, old], header, BODY, now=NOW)
    assert not webhooks.verify([WHSEC], header, BODY, now=NOW)
    assert not webhooks.verify([], header, BODY, now=NOW)


def test_verify_rejects() -> None:
    good = f"t={NOW},v1={mac(NOW)}"
    assert not webhooks.verify(WHSEC, good, b"tampered", now=NOW)
    assert not webhooks.verify("whsec_other", good, BODY, now=NOW)
    assert not webhooks.verify(WHSEC, f"t={NOW - 301},v1={mac(NOW - 301)}", BODY, now=NOW)
    assert webhooks.verify(WHSEC, f"t={NOW - 300},v1={mac(NOW - 300)}", BODY, now=NOW)
    assert not webhooks.verify(WHSEC, f"t={NOW + 301},v1={mac(NOW + 301)}", BODY, now=NOW)
    assert webhooks.verify(WHSEC, f"t={NOW + 300},v1={mac(NOW + 300)}", BODY, now=NOW)
    assert not webhooks.verify(WHSEC, f"t={NOW},v1={mac(NOW)}", BODY, tolerance=0, now=NOW + 1)


@pytest.mark.parametrize(
    "header",
    [
        "", "garbage", f"v1={mac(NOW)}", f"t={NOW}", f"t={NOW},v1=zz", f"t=abc,v1={mac(NOW)}", f"t=-1,v1={mac(NOW)}",
        f"t=+{NOW},v1={mac(NOW)}", f"t={NOW},t={NOW},v1={mac(NOW)}", f"t={NOW},v1", f"t={NOW},v1=é",
        f"t={'9' * 400},v1={mac(NOW)}", f"t=١٧٩٤٠٠٠٠٠٠,v1={mac(NOW)}",
    ],
)
def test_verify_malformed_header_is_false(header: str) -> None:
    assert webhooks.verify(WHSEC, header, BODY, now=NOW) is False


def test_verify_non_str_header_and_str_body() -> None:
    assert webhooks.verify(WHSEC, None, BODY, now=NOW) is False
    assert webhooks.verify(WHSEC, f"t={NOW},v1={mac(NOW)}", BODY.decode("utf-8"), now=NOW)


def test_construct_event() -> None:
    event = webhooks.construct_event(WHSEC, f"t={NOW},v1={mac(NOW)}", BODY, now=NOW)
    assert event["type"] == "purchase.completed" and event["data"]["note"] == "Åsa ü 日本"
    with pytest.raises(WebhookSignatureError):
        webhooks.construct_event(WHSEC, f"t={NOW},v1={mac(NOW)}", b"x", now=NOW)
    arr = b"[1]"
    with pytest.raises(WebhookSignatureError):
        webhooks.construct_event(WHSEC, f"t={NOW},v1={mac(NOW, arr)}", arr, now=NOW)


def test_default_now_is_the_clock() -> None:
    import time

    t = int(time.time())
    assert webhooks.verify(WHSEC, f"t={t},v1={mac(t)}", BODY)
    assert not webhooks.verify(WHSEC, f"t={t - 1000},v1={mac(t - 1000)}", BODY)


def test_harness_protocol() -> None:
    def b64(b: bytes) -> str:
        return base64.b64encode(b).decode()

    cases: List[Tuple[str, str]] = []
    for v in IDENTITY["vectors"]:
        cid = b64(v["customer_id"].encode())
        cases.append((f"sign\t{SECRET}\t{cid}\t{v['timestamp']}\t{v['install_id']}", v["install_bound"]))
        cases.append((f"sign\t{SECRET}\t{cid}\t{v['timestamp']}\t-", v["plain"]))
    for r in IDENTITY["refusals"]:
        cid = b64(r["customer_id"].encode())
        cases.append((f"sign\t{SECRET}\t{cid}\t{r['timestamp']}\t{r['install_id']}", "REFUSED"))
    other = mac(NOW, b"tampered")
    wh = [
        (f"t={NOW},v1={mac(NOW)}", BODY, "true"),
        (f"t={NOW},v1={other},v1={mac(NOW)}", BODY, "true"),
        (f"t={NOW},v1={mac(NOW)}", b"tampered", "false"),
        (f"t={NOW - 301},v1={mac(NOW - 301)}", BODY, "false"),
        (f"t={NOW + 301},v1={mac(NOW + 301)}", BODY, "false"),
        (f"t={NOW - 300},v1={mac(NOW - 300)}", BODY, "true"),
        (f"v1={mac(NOW)}", BODY, "false"),
        (f"t={NOW}", BODY, "false"),
        (f"t={NOW},v1=zz", BODY, "false"),
    ]
    for header, body, expect in wh:
        cases.append((f"verify\t{WHSEC}\t{NOW}\t{b64(header.encode())}\t{b64(body)}", expect))
    r = subprocess.run(  # noqa: S603
        [sys.executable, "-I", str(ROOT / "_harness.py")],
        input="\n".join(c[0] for c in cases) + "\n", capture_output=True, text=True, check=True,
    )
    assert r.stdout.split("\n")[:-1] == [c[1] for c in cases]

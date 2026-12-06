"""Verifying webhooks: ``Loyaltte-Signature: t=<unix time>,v1=<hex>[,v1=<hex>]``.

The signature is hex HMAC-SHA256, keyed with the signing secret (``whsec_...``), of ``"<t>."`` + the RAW body
exactly as received (bytes, before any JSON parsing).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any, Dict, Iterable, Optional, Tuple, Union

from .errors import WebhookSignatureError

Secrets = Union[str, Iterable[str]]
DEFAULT_TOLERANCE = 300


def _parse(header: str) -> Optional[Tuple[int, list[str]]]:
    t: Optional[int] = None
    sigs: list[str] = []
    for piece in header.split(","):
        key, sep, value = piece.strip().partition("=")
        if not sep:
            return None
        if key == "t":
            if t is not None or not (value.isascii() and value.isdigit()) or len(value) > 15:
                return None  # duplicate, non-numeric, signed, or absurd
            t = int(value)
        elif key == "v1":
            sigs.append(value)
    if t is None or not sigs:
        return None
    return t, sigs


def verify(
    secret_or_secrets: Secrets,
    header: Optional[str],
    raw_body: Union[bytes, bytearray, str],
    tolerance: int = DEFAULT_TOLERANCE,
    now: Optional[int] = None,
) -> bool:
    """True only when a ``v1`` matches (constant time) and ``t`` is within ``tolerance`` seconds of now, both ways.

    Pass several secrets (or, in the header, several ``v1``) during a rotation: any match is enough.
    A malformed header is False, never an exception.
    """
    if not isinstance(header, str):
        return False
    secrets = [secret_or_secrets] if isinstance(secret_or_secrets, str) else list(secret_or_secrets)
    secrets = [s for s in secrets if isinstance(s, str) and s]
    if not secrets:
        return False
    parsed = _parse(header)
    if parsed is None:
        return False
    t, sigs = parsed
    current = int(time.time()) if now is None else now
    if abs(current - t) > tolerance:
        return False
    body = raw_body.encode("utf-8") if isinstance(raw_body, str) else bytes(raw_body)
    signed = f"{t}.".encode() + body
    candidates = [s.encode("utf-8", "replace") for s in sigs]
    matched = False
    for secret in secrets:  # no early exit: the work does not depend on which one matches
        expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest().encode()
        for candidate in candidates:
            if hmac.compare_digest(expected, candidate):
                matched = True
    return matched


def construct_event(
    secret_or_secrets: Secrets,
    header: Optional[str],
    raw_body: Union[bytes, bytearray, str],
    tolerance: int = DEFAULT_TOLERANCE,
    now: Optional[int] = None,
) -> Dict[str, Any]:
    """Verify, then return the decoded event. Raises :class:`WebhookSignatureError` when verification fails."""
    if not verify(secret_or_secrets, header, raw_body, tolerance, now):
        raise WebhookSignatureError("Webhook signature verification failed.", code="INVALID_SIGNATURE")
    event = json.loads(raw_body)
    if not isinstance(event, dict):
        raise WebhookSignatureError("Webhook body is not a JSON object.", code="INVALID_PAYLOAD")
    return event

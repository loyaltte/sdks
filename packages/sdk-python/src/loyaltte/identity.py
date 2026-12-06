"""Signing a customer in: the brand's server signs, the app/page only passes the values on."""

from __future__ import annotations

import hashlib
import hmac
import time
from typing import Optional, TypedDict

from .errors import InvalidArgumentError


class SignedIdentity(TypedDict):
    customer_id: str
    timestamp: int
    signature: str
    bind: Optional[str]  # "install" when bound to an install id, else None (the older plain form)


def sign_identity(
    secret: str,
    customer_id: str,
    install_id: Optional[str] = None,
    timestamp: Optional[int] = None,
) -> SignedIdentity:
    """Sign a customer in with your identify secret (``lps_...``, Settings > App push).

    Install-bound (use this): hex HMAC-SHA256 of ``"<customer_id>:<timestamp>:<install_id>"``, ``bind="install"``.
    Plain (older SDKs, when ``install_id`` is None): ``"<customer_id>:<timestamp>"``, ``bind=None``.
    The server accepts a timestamp within 900 seconds. UTF-8 bytes.

    ``:`` joins the parts, so an ``install_id`` containing one is refused with
    ``InvalidArgumentError`` (a ``ValidationError`` and a ``ValueError``, code ``INVALID_ARGUMENT``).
    A ``customer_id`` may contain ``:`` (for example ``gid://shopify/Customer/123``).
    """
    if not isinstance(secret, str) or not secret:
        raise ValueError("secret must be your identify secret (lps_...)")
    if not isinstance(customer_id, str) or not customer_id:
        raise ValueError("customer_id must be a non-empty string")
    if timestamp is None:
        timestamp = int(time.time())
    elif isinstance(timestamp, bool) or not isinstance(timestamp, int):
        raise ValueError("timestamp must be an int (unix seconds)")
    if install_id is not None and (not isinstance(install_id, str) or not install_id):
        raise ValueError("install_id must be a non-empty string, or None for the older plain form")
    if install_id is not None and ":" in install_id:
        raise InvalidArgumentError(
            "install_id must not contain ':' (it separates the signed parts)", {"install_id": "invalid"}
        )
    if install_id is not None:
        text = f"{customer_id}:{timestamp}:{install_id}"
        bind: Optional[str] = "install"
    else:
        text = f"{customer_id}:{timestamp}"
        bind = None
    signature = hmac.new(secret.encode("utf-8"), text.encode("utf-8"), hashlib.sha256).hexdigest()
    return {"customer_id": customer_id, "timestamp": timestamp, "signature": signature, "bind": bind}

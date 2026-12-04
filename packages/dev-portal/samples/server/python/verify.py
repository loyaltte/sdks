# region verify
import hashlib
import hmac
import time


def verify_loyaltte_signature(secret: str, header: str, raw_body: bytes, now: int | None = None) -> bool:
    """`header` is Loyaltte-Signature ("t=<unix time>,v1=<hex>[,v1=<hex>]"); `raw_body` is the body exactly as received."""
    now = int(time.time()) if now is None else now
    parts = [piece.strip().partition("=") for piece in header.split(",")]
    try:
        t = int(next(v for k, _, v in parts if k == "t"))
    except (StopIteration, ValueError):
        return False
    if abs(now - t) > 300:  # older than five minutes: a replay
        return False
    expected = hmac.new(secret.encode("utf-8"), f"{t}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, v) for k, _, v in parts if k == "v1")  # either, during a rotation
# endregion

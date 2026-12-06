# region sign
import hashlib
import hmac
import time


def sign_loyaltte_identity(identify_secret: str, customer_id: str, install_id: str | None, timestamp: int | None = None) -> dict:
    """Hex HMAC-SHA256, keyed with your identify secret, of "<customer_id>:<timestamp>:<install_id>".

    Pass install_id=None for the older plain form "<customer_id>:<timestamp>".
    """
    if install_id and ":" in install_id:
        raise ValueError("install_id must not contain ':' (it separates the signed parts)")
    timestamp = int(time.time()) if timestamp is None else timestamp
    text = f"{customer_id}:{timestamp}:{install_id}" if install_id else f"{customer_id}:{timestamp}"
    message = text.encode("utf-8")
    signature = hmac.new(identify_secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return {"customerId": customer_id, "timestamp": timestamp, "signature": signature}
# endregion

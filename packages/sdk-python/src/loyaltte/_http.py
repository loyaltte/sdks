"""The HTTP core: one request, retried per the contract (packages/sdk-spec x-retry). Standard library only.

http.client is used rather than urllib so that redirects are never followed (a redirect must not carry the
Authorization header to another host) and TLS uses the default, verifying context.
"""

from __future__ import annotations

import http.client
import json
import random
import ssl
import time
import uuid
from decimal import Decimal
from typing import Any, Callable, Dict, Mapping, Optional, Tuple
from urllib.parse import urlencode, urlsplit

from ._version import __version__
from .errors import (
    APIConnectionError,
    ApiError,
    AuthenticationError,
    ConflictError,
    InvalidArgumentError,
    InvalidKeyError,
    InvalidMoneyError,
    LoyaltteError,
    NotFoundError,
    PermissionDeniedError,
    RateLimitError,
    ValidationError,
)

# x-retry in packages/sdk-spec/openapi.yaml
RETRY_STATUSES = frozenset({408, 425, 429, 500, 502, 503, 504})
BASE_MS = 1000
MAX_MS = 60000
MULTIPLIER = 2
MAX_ATTEMPTS = 8
MAX_RETRY_AFTER_S = 3600
MAX_TOTAL_SLEEP_S = 300  # across one call's retries: a bad Retry-After must not park a worker for hours
MAX_RESPONSE_BYTES = 16 * 1024 * 1024
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


class _CertificateError(Exception):
    """TLS certificate verification failed: never retried."""


class _NeverReached(Exception):
    """The connection could not be made, so the request certainly did not reach the server."""


def normalise(value: Any, *, strict_money: bool, path: str = "body") -> Any:
    """Make a body JSON-safe: Decimal -> str. With strict_money a float anywhere is refused."""
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise InvalidMoneyError(f"{path}: amounts must be finite", {path.split(".")[-1]: "must be finite"})
        return format(value, "f")
    if isinstance(value, float):
        if strict_money:
            raise InvalidMoneyError(
                f"{path}: floats are not accepted for money; pass a decimal string or Decimal (e.g. \"4200.00\")",
                {path.split(".")[-1]: "must be a decimal string"},
            )
        return value
    if isinstance(value, Mapping):
        return {str(k): normalise(v, strict_money=strict_money, path=f"{path}.{k}") for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [normalise(v, strict_money=strict_money, path=f"{path}[{i}]") for i, v in enumerate(value)]
    return value


class Secret:
    """Holds the key so that printing, repr or vars() of the client never shows it."""

    __slots__ = ("_value",)

    def __init__(self, value: str) -> None:
        self._value = value

    def reveal(self) -> str:
        return self._value

    def __repr__(self) -> str:
        return "[redacted]"

    __str__ = __repr__


def check_secret_key(secret_key: Any) -> str:
    if not isinstance(secret_key, str) or not secret_key.strip():
        raise InvalidKeyError("Loyaltte needs your secret key (lyt_live_... or lyt_test_...), from Settings > API keys.")
    if secret_key.startswith("lak_"):
        raise InvalidKeyError(
            "That is a publishable key (lak_...), which belongs in apps and web pages. "
            "Server code needs a secret key (lyt_live_... or lyt_test_...)."
        )
    if secret_key.startswith("lps_"):
        raise InvalidKeyError(
            "That is an identify secret (lps_...). Use it with loyaltte.sign_identity(); "
            "the API client needs a secret key (lyt_live_... or lyt_test_...)."
        )
    if not (secret_key.isascii() and secret_key.isprintable()) or " " in secret_key:
        raise InvalidKeyError("The secret key has stray whitespace or odd characters; check how you read it from your settings.")
    return secret_key


class HttpClient:
    def __init__(
        self,
        secret_key: str,
        base_url: str = "https://api.loyaltte.com",
        timeout: float = 30,
        max_retries: int = MAX_ATTEMPTS - 1,
        sleep: Callable[[float], None] = time.sleep,
        rand: Callable[[], float] = random.random,
    ) -> None:
        self._secret = Secret(check_secret_key(secret_key))
        parts = urlsplit(base_url)
        if parts.scheme not in ("https", "http") or not parts.hostname:
            raise InvalidArgumentError("base_url must be an http(s) URL")
        if parts.scheme == "http" and parts.hostname not in LOOPBACK:
            raise InvalidArgumentError("base_url must be https (plain http is only allowed for localhost, in tests)")
        if max_retries < 0:
            raise InvalidArgumentError("max_retries must be 0 or more")
        if timeout <= 0:
            raise InvalidArgumentError("timeout must be positive")
        self._scheme = parts.scheme
        self._host = parts.hostname
        self._port = parts.port
        self._prefix = parts.path.rstrip("/")
        self._timeout = timeout
        self._max_retries = max_retries
        self._sleep = sleep
        self._rand = rand
        self.base_url = base_url
        self._ssl = ssl.create_default_context()

    def __repr__(self) -> str:
        return f"Loyaltte(base_url={self.base_url!r}, secret_key='[redacted]')"

    # -- one attempt -------------------------------------------------------------------------------------
    def _send_once(self, method: str, target: str, payload: Optional[bytes], headers: Dict[str, str]) -> Tuple[int, Mapping[str, str], bytes]:
        conn: http.client.HTTPConnection
        if self._scheme == "https":
            conn = http.client.HTTPSConnection(self._host, self._port, timeout=self._timeout, context=self._ssl)
        else:
            conn = http.client.HTTPConnection(self._host, self._port, timeout=self._timeout)
        try:
            try:
                conn.connect()
            except ssl.SSLCertVerificationError:
                raise _CertificateError from None
            except (OSError, ssl.SSLError) as exc:  # includes timeouts, DNS and TLS failures: nothing was sent
                raise _NeverReached(type(exc).__name__) from None
            conn.request(method, target, body=payload, headers=headers)
            resp = conn.getresponse()
            data = resp.read(MAX_RESPONSE_BYTES + 1)
            if len(data) > MAX_RESPONSE_BYTES:
                raise OSError("response too large")
            return resp.status, {k.lower(): v for k, v in resp.getheaders()}, data
        finally:
            conn.close()

    # -- retry policy ------------------------------------------------------------------------------------
    def _delay(self, attempt: int, retry_after: Optional[float]) -> float:
        """Full jitter: random(0, min(max, base * multiplier^(attempt-1))), seconds; Retry-After raises the floor."""
        ceiling = min(MAX_MS, BASE_MS * MULTIPLIER ** (attempt - 1))
        delay = float(self._rand()) * ceiling / 1000
        if retry_after is not None:
            delay = max(delay, min(retry_after, MAX_RETRY_AFTER_S))
        return float(delay)

    def _pause(self, attempt: int, retry_after: Optional[float], slept: float) -> float:
        delay = min(self._delay(attempt, retry_after), max(MAX_TOTAL_SLEEP_S - slept, 0.0))
        self._sleep(delay)
        return delay

    @staticmethod
    def _retry_after(headers: Mapping[str, str]) -> Optional[float]:
        raw = headers.get("retry-after")
        if raw is None:
            return None
        raw = raw.strip()
        if raw.isascii() and raw.isdigit() and len(raw) <= 9:
            return float(raw)
        return None

    def request(
        self,
        method: str,
        path: str,
        *,
        query: Optional[Mapping[str, str]] = None,
        body: Optional[Any] = None,
        idempotent: bool = False,
        idempotency_key: Optional[str] = None,
        strict_money: bool = False,
    ) -> Any:
        """Send a request. ``idempotent`` is the operation's x-idempotent (GET is always safe to repeat)."""
        target = f"{self._prefix}{path}"
        if query:
            target += "?" + urlencode(query)
        payload: Optional[bytes] = None
        headers = {
            "Authorization": f"Bearer {self._secret.reveal()}",
            "Accept": "application/json",
            "User-Agent": f"loyaltte-python/{__version__}",
            "X-Loyaltte-SDK": f"python/{__version__}",
        }
        if body is not None:
            payload = json.dumps(normalise(body, strict_money=strict_money), separators=(",", ":"), allow_nan=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if idempotency_key is not None:
            headers["Idempotency-Key"] = idempotency_key  # the same value on every attempt
        repeatable = method == "GET" or idempotent
        try:
            return self._attempts(method, target, payload, headers, repeatable)
        except LoyaltteError as exc:
            if idempotency_key is not None:
                exc.idempotency_key = idempotency_key  # resend with this key to stay safe after a raised error
            raise

    def _attempts(self, method: str, target: str, payload: Optional[bytes], headers: Dict[str, str], repeatable: bool) -> Any:

        attempt = 0
        slept = 0.0
        while True:
            attempt += 1
            can_retry = attempt <= self._max_retries and slept < MAX_TOTAL_SLEEP_S
            try:
                status, rheaders, data = self._send_once(method, target, payload, headers)
            except _CertificateError:
                raise APIConnectionError(
                    "TLS certificate verification failed; refusing to send the request.", code="TLS_VERIFICATION_FAILED"
                ) from None
            except _NeverReached as exc:
                if can_retry:
                    slept += self._pause(attempt, None, slept)
                    continue
                raise APIConnectionError(f"Could not connect to Loyaltte ({exc}).", code="CONNECTION_ERROR") from None
            except (OSError, http.client.HTTPException) as exc:
                # The request may have been processed: only repeat it when that is safe.
                if can_retry and repeatable:
                    slept += self._pause(attempt, None, slept)
                    continue
                raise APIConnectionError(
                    f"No answer from Loyaltte ({type(exc).__name__}); the request may have been processed.",
                    code="CONNECTION_ERROR",
                ) from None
            if 200 <= status < 300:
                return self._decode_ok(status, data)
            retry_after = self._retry_after(rheaders)
            safe_to_repeat = repeatable or (status in (429, 503) and retry_after is not None)
            within_budget = retry_after is None or retry_after <= MAX_TOTAL_SLEEP_S - slept
            if can_retry and status in RETRY_STATUSES and safe_to_repeat and within_budget:
                slept += self._pause(attempt, retry_after, slept)
                continue
            raise self._error(status, rheaders, data, retry_after)

    # -- responses ---------------------------------------------------------------------------------------
    def _decode_ok(self, status: int, data: bytes) -> Any:
        if not data.strip():
            return {}
        try:
            return json.loads(data)
        except ValueError:
            raise ApiError("Loyaltte answered with something that is not JSON.", status=status, code="INVALID_RESPONSE") from None

    def _redact(self, text: str) -> str:
        key = self._secret.reveal()
        return text.replace(key, "[redacted]") if key in text else text

    def _error(self, status: int, headers: Mapping[str, str], data: bytes, retry_after: Optional[float]) -> LoyaltteError:
        code: Optional[str] = None
        message = f"Loyaltte answered HTTP {status}."
        fields: Dict[str, Any] = {}
        request_id: Optional[str] = headers.get("x-request-id")
        try:
            parsed = json.loads(data)
        except ValueError:
            code = f"HTTP_{status}"
            message = http.client.responses.get(status, message)
            parsed = None
        try:
            err = parsed.get("error") if isinstance(parsed, dict) else None
            if isinstance(err, dict):
                code = err.get("code") if isinstance(err.get("code"), str) else None
                if isinstance(err.get("message"), str) and err["message"]:
                    message = err["message"]
                if isinstance(err.get("fields"), dict):
                    fields = err["fields"]
                if isinstance(err.get("requestId"), str):
                    request_id = err["requestId"]
        except (ValueError, AttributeError):
            pass
        message = self._redact(message)
        fields = json.loads(self._redact(json.dumps(fields)))
        kwargs: Dict[str, Any] = dict(status=status, code=code, fields=fields, request_id=request_id, retry_after=retry_after)
        cls: type[LoyaltteError]
        if status == 401:
            cls = AuthenticationError
        elif status == 403:
            cls = PermissionDeniedError
        elif status == 404:
            cls = NotFoundError
        elif status == 409:
            cls = ConflictError
        elif status in (400, 422):
            cls = ValidationError
        elif status == 429:
            cls = RateLimitError
        else:
            cls = ApiError
        return cls(message, **kwargs)


def new_idempotency_key() -> str:
    return str(uuid.uuid4())


def check_idempotency_key(key: Optional[str]) -> str:
    if key is None:
        return new_idempotency_key()
    if not isinstance(key, str) or not key or len(key) > 255 or not (key.isascii() and key.isprintable()):
        raise InvalidArgumentError("idempotency_key must be 1-255 printable ASCII characters", {"idempotency_key": "invalid"})
    return key


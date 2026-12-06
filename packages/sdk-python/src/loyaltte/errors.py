"""Exceptions. None of them ever carries the secret key."""

from __future__ import annotations

from typing import Any, Dict, Optional


class LoyaltteError(Exception):
    """Base class of every error this SDK raises about a call."""

    def __init__(
        self,
        message: str,
        *,
        status: Optional[int] = None,
        code: Optional[str] = None,
        fields: Optional[Dict[str, Any]] = None,
        request_id: Optional[str] = None,
        retry_after: Optional[float] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code
        self.fields = fields or {}
        self.request_id = request_id
        self.retry_after = retry_after
        self.idempotency_key: Optional[str] = None  # set on bills/returns errors: reuse it to retry safely

    def __str__(self) -> str:
        parts = [self.message]
        if self.status is not None:
            parts.append(f"(HTTP {self.status}" + (f", {self.code}" if self.code else "") + ")")
        elif self.code:
            parts.append(f"({self.code})")
        if self.request_id:
            parts.append(f"[request {self.request_id}]")
        return " ".join(parts)

    def __repr__(self) -> str:
        return f"{type(self).__name__}(status={self.status!r}, code={self.code!r}, message={self.message!r})"


class AuthenticationError(LoyaltteError):
    """401: no key, or the key is revoked, expired or mistyped."""


class PermissionDeniedError(LoyaltteError):
    """403: the key lacks the permission (``fields["scope"]`` names it), or the plan lacks the feature."""


class NotFoundError(LoyaltteError):
    """404: not found, or not in this key's account."""


class ConflictError(LoyaltteError):
    """409: e.g. a bill number already used for a different bill, or an Idempotency-Key reused with another body."""


class ValidationError(LoyaltteError):
    """400 or 422: ``fields`` names each invalid input."""


class RateLimitError(LoyaltteError):
    """429: wait ``retry_after`` seconds."""


class ApiError(LoyaltteError):
    """5xx: Loyaltte failed to answer."""


class APIConnectionError(LoyaltteError):
    """No answer: DNS, connect, TLS, reset or timeout. The request may or may not have been processed."""


class InvalidArgumentError(ValidationError, ValueError):
    """A local refusal of an argument, before any request (status None, code INVALID_ARGUMENT)."""

    def __init__(self, message: str, fields: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(message, code="INVALID_ARGUMENT", fields=fields)


class InvalidMoneyError(InvalidArgumentError, TypeError):
    """An amount that is not a decimal string (a float, a number, ``"4,200"``): refused before any request."""


class InvalidKeyError(LoyaltteError, ValueError):
    """The secret key was refused when the client was built (a publishable key, an identify secret, odd characters)."""

    def __init__(self, message: str) -> None:
        super().__init__(message, code="INVALID_KEY")


class WebhookSignatureError(LoyaltteError):
    """The webhook's signature is missing, malformed, wrong or outside the tolerance window."""

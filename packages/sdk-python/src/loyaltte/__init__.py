"""Loyaltte server SDK."""

from . import webhooks
from ._version import __version__
from .client import Loyaltte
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
    WebhookSignatureError,
)
from .identity import SignedIdentity, sign_identity

__all__ = [
    "APIConnectionError",
    "ApiError",
    "AuthenticationError",
    "ConflictError",
    "InvalidArgumentError",
    "InvalidKeyError",
    "InvalidMoneyError",
    "Loyaltte",
    "LoyaltteError",
    "NotFoundError",
    "PermissionDeniedError",
    "RateLimitError",
    "SignedIdentity",
    "ValidationError",
    "WebhookSignatureError",
    "__version__",
    "sign_identity",
    "webhooks",
]

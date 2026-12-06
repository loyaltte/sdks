"""The API's resources. Each returns the decoded JSON (plain dicts)."""

from __future__ import annotations

import json
import re
from decimal import Decimal
from typing import Any, Dict, Iterable, List, Mapping, Optional, Union
from urllib.parse import quote

from ._http import HttpClient, check_idempotency_key, normalise
from .errors import InvalidArgumentError, InvalidMoneyError
from .types import BillReceipt, EventsResult, IdentifyResult, KeyInfo, LookupResult, PointsBalance

MAX_EVENTS_PER_BATCH = 100  # x-limits.maxEventsPerBatch
MAX_BODY_BYTES = 65536  # x-limits.maxBodyBytes

Money = Union[str, Decimal]
DECIMAL = re.compile(r"\d+(\.\d+)?")


def _money(value: Any, field: str) -> None:
    """An amount is a decimal string like "4200.00" (or a Decimal): never a number, and no sign, comma or exponent."""
    text = format(value, "f") if isinstance(value, Decimal) and value.is_finite() else value
    if not isinstance(text, str) or not DECIMAL.fullmatch(text):
        raise InvalidMoneyError(
            f"{field} must be a decimal string like \"4200.00\" (never a number: floats lose paise).",
            {field: "must be a decimal string"},
        )


def _check_bill(body: Mapping[str, Any]) -> None:
    _money(body.get("amount"), "amount")
    items = body.get("items")
    if items is not None:
        if not isinstance(items, (list, tuple)):
            raise InvalidArgumentError("items must be a list.", {"items": "invalid"})
        for i, line in enumerate(items):
            _money(line.get("amount") if isinstance(line, Mapping) else None, f"items[{i}].amount")


def _id(value: str, what: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise InvalidArgumentError(f"{what} must be a non-empty string", {what: "required"})
    if value.strip(".") == "":
        raise InvalidArgumentError(f"{what} is not valid", {what: "invalid"})
    return quote(value, safe="")


class Key:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def retrieve(self) -> KeyInfo:
        """GET /v1/key: which account and mode the key is for, its permissions and stores. A good first call."""
        return self._http.request("GET", "/v1/key")  # type: ignore[no-any-return]


class Events:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def send(self, events: Iterable[Mapping[str, Any]]) -> EventsResult:
        """POST /v1/events. Sent in batches of at most 100 events and 64 KiB, in order; the counts are summed.

        Give each event an ``id`` so a resend is counted once: this call is not retried after a lost answer.
        If a batch fails, the earlier batches were already accepted and the error is raised.
        """
        items = [normalise(e, strict_money=False, path="event") for e in events]
        if not items:
            raise InvalidArgumentError("events must not be empty", {"events": "empty"})
        batches: List[List[Any]] = []
        current: List[Any] = []
        size = len('{"events":[]}')
        for item in items:
            n = len(json.dumps(item, separators=(",", ":"), allow_nan=False).encode("utf-8")) + 1
            if n + len('{"events":[]}') > MAX_BODY_BYTES:
                raise InvalidArgumentError(f"one event is larger than {MAX_BODY_BYTES} bytes", {"events": "too_large"})
            if current and (len(current) >= MAX_EVENTS_PER_BATCH or size + n > MAX_BODY_BYTES):
                batches.append(current)
                current, size = [], len('{"events":[]}')
            current.append(item)
            size += n
        batches.append(current)
        total: Dict[str, Any] = {"accepted": 0, "duplicates": 0, "rejected": [], "dropped_properties": [], "batches": 0}
        for batch in batches:
            res = self._http.request("POST", "/v1/events", body={"events": batch})
            total["accepted"] += int(res.get("accepted", 0))
            total["duplicates"] += int(res.get("duplicates", 0))
            total["rejected"].extend(res.get("rejected", []))
            total["dropped_properties"].extend(res.get("dropped_properties", []))
            total["batches"] += 1
        return total  # type: ignore[return-value]


class Visitors:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def identify(
        self,
        anonymous_id: str,
        *,
        phone: Optional[str] = None,
        email: Optional[str] = None,
        external_id: Optional[str] = None,
    ) -> IdentifyResult:
        """POST /v1/identify: link a visitor's earlier events to the customer (phone, email or your external_id)."""
        if not anonymous_id:
            raise InvalidArgumentError("anonymous_id is required", {"anonymous_id": "required"})
        body: Dict[str, Any] = {"anonymous_id": anonymous_id}
        for k, v in (("phone", phone), ("email", email), ("external_id", external_id)):
            if v:
                body[k] = v
        if len(body) == 1:
            raise InvalidArgumentError("give phone, email or external_id", {"customer": "required"})
        return self._http.request("POST", "/v1/identify", body=body)  # type: ignore[no-any-return]


class Customers:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def lookup(
        self,
        *,
        phone: Optional[str] = None,
        email: Optional[str] = None,
        external_id: Optional[str] = None,
    ) -> LookupResult:
        """GET /v1/customers/lookup by exactly one of phone, email or external_id."""
        given = {k: v for k, v in (("phone", phone), ("email", email), ("external_id", external_id)) if v is not None}
        if len(given) != 1:
            raise InvalidArgumentError("give exactly one of phone, email or external_id", {"customer": "required"})
        return self._http.request("GET", "/v1/customers/lookup", query=given)  # type: ignore[no-any-return]

    def retrieve(self, customer_id: str) -> Dict[str, Any]:
        """GET /v1/customers/{id}."""
        return self._http.request("GET", f"/v1/customers/{_id(customer_id, 'customer_id')}")  # type: ignore[no-any-return]

    def points(self, customer_id: str) -> PointsBalance:
        """GET /v1/customers/{id}/points."""
        return self._http.request("GET", f"/v1/customers/{_id(customer_id, 'customer_id')}/points")  # type: ignore[no-any-return]


class Bills:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def preview(self, body: Mapping[str, Any]) -> Dict[str, Any]:
        """POST /v1/bills/preview: what a bill would earn and cost, without recording it. Amounts: str or Decimal."""
        _check_bill(body)
        return self._http.request("POST", "/v1/bills/preview", body=body, strict_money=True)  # type: ignore[no-any-return]

    def create(self, body: Mapping[str, Any], idempotency_key: Optional[str] = None) -> BillReceipt:
        """POST /v1/bills. A UUID Idempotency-Key is made when you give none, and reused on every retry.

        If it raises, the error's ``idempotency_key`` is the key used: pass it to a later attempt.
        Amounts are decimal strings (or Decimal), never floats. The same ``bill_number`` again returns the first
        receipt with ``replayed: true``.
        """
        key = check_idempotency_key(idempotency_key)
        _check_bill(body)
        return self._http.request(  # type: ignore[no-any-return]
            "POST", "/v1/bills", body=body, idempotent=True, idempotency_key=key, strict_money=True
        )


class Returns:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def create(self, body: Mapping[str, Any], idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """POST /v1/returns. Same idempotency rules as ``bills.create``.

        A return has no natural unique key, so after a raised error (connection, 5xx) retry with the SAME
        ``idempotency_key`` (``error.idempotency_key``, or one derived from your return number), or it may record twice.
        """
        key = check_idempotency_key(idempotency_key)
        _money(body.get("amount"), "amount")
        return self._http.request(  # type: ignore[no-any-return]
            "POST", "/v1/returns", body=body, idempotent=True, idempotency_key=key, strict_money=True
        )

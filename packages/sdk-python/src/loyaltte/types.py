"""Typed shapes of the answers (for your editor; at run time everything is a plain dict)."""

from __future__ import annotations

from typing import Any, Dict, List, TypedDict


class Account(TypedDict):
    id: str
    name: str


class KeyInfo(TypedDict, total=False):
    key_id: str
    mode: str  # "live" or "test"
    scopes: List[str]
    account: Account
    stores: List[str]


class EventsResult(TypedDict):
    accepted: int
    duplicates: int
    rejected: List[Any]
    dropped_properties: List[Any]
    batches: int  # how many requests the SDK made (events are sent 100 at a time)


class IdentifyResult(TypedDict, total=False):
    status: str
    earlier_events: int


class LookupResult(TypedDict, total=False):
    found: bool
    customer: Dict[str, Any]


class PointsBalance(TypedDict, total=False):
    customer_id: str
    balance: int
    lifetime_earned: int
    lifetime_redeemed: int
    expiring_soon: int


class BillReceipt(TypedDict, total=False):
    bill_id: str
    bill_number: str
    customer_id: str
    replayed: bool
    subtotal: str  # money is always a decimal string
    discount: str
    payable: str
    points_earned: int
    points_spent: int
    points_balance: int

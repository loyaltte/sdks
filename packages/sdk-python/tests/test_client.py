import socket
from decimal import Decimal
from typing import Any, Iterator, List

import pytest

import loyaltte
from loyaltte import (
    APIConnectionError,
    ApiError,
    AuthenticationError,
    ConflictError,
    Loyaltte,
    LoyaltteError,
    NotFoundError,
    PermissionDeniedError,
    RateLimitError,
    ValidationError,
)
from tests.stub import Stub

KEY = "lyt_test_fake_secret_key_for_tests_0000"


@pytest.fixture()
def stub() -> Iterator[Stub]:
    s = Stub()
    yield s
    s.close()


class Clock:
    def __init__(self) -> None:
        self.sleeps: List[float] = []

    def __call__(self, seconds: float) -> None:
        self.sleeps.append(seconds)


def make(stub: Stub, clock: Clock, **kw: Any) -> Loyaltte:
    return Loyaltte(KEY, base_url=stub.url, sleep=clock, rand=lambda: 1.0, **kw)


def err(status: int, code: str = "X", message: str = "nope", **extra: Any) -> Any:
    return (status, {"error": {"code": code, "message": message, **extra}}, {})


# ---- keys, headers ------------------------------------------------------------------------------------
@pytest.mark.parametrize("bad", ["lak_abc123", "lps_abc123", "", "  ", "lyt_x y", "lyt_x\r\nInjected: 1"])
def test_key_refused(bad: str) -> None:
    with pytest.raises(ValueError) as e:
        Loyaltte(bad)
    assert bad.strip() == "" or bad not in str(e.value)


def test_publishable_message_is_clear() -> None:
    with pytest.raises(ValueError, match="publishable"):
        Loyaltte("lak_abc")
    with pytest.raises(ValueError, match="identify secret"):
        Loyaltte("lps_abc")


def test_http_only_for_loopback() -> None:
    with pytest.raises(ValueError):
        Loyaltte(KEY, base_url="http://api.loyaltte.com")
    Loyaltte(KEY, base_url="https://api.loyaltte.com")


def test_headers(stub: Stub) -> None:
    stub.default = (200, {"key_id": "k"}, {})
    assert dict(make(stub, Clock()).key.retrieve()) == {"key_id": "k"}
    r = stub.requests[0]
    assert r["path"] == "/v1/key" and r["method"] == "GET"
    assert r["headers"]["Authorization"] == f"Bearer {KEY}"
    assert r["headers"]["X-Loyaltte-SDK"] == f"python/{loyaltte.__version__}"
    assert "Idempotency-Key" not in r["headers"]


def test_repr_hides_key(stub: Stub) -> None:
    c = make(stub, Clock())
    assert KEY not in repr(c) and KEY not in str(c)


# ---- resources ----------------------------------------------------------------------------------------
def test_resources_paths(stub: Stub) -> None:
    c = make(stub, Clock())
    c.customers.lookup(phone="9876543210")
    c.customers.lookup(email="a+b@example.com")
    c.customers.retrieve("3f1c/../x")
    c.customers.points("abc")
    c.visitors.identify("v_12345678", phone="9876543210")
    c.bills.preview({"store_id": "s", "amount": Decimal("4200.00")})
    paths = [(r["method"], r["path"]) for r in stub.requests]
    assert paths == [
        ("GET", "/v1/customers/lookup?phone=9876543210"),
        ("GET", "/v1/customers/lookup?email=a%2Bb%40example.com"),
        ("GET", "/v1/customers/3f1c%2F..%2Fx"),
        ("GET", "/v1/customers/abc/points"),
        ("POST", "/v1/identify"),
        ("POST", "/v1/bills/preview"),
    ]
    assert stub.requests[4]["body"] == {"anonymous_id": "v_12345678", "phone": "9876543210"}
    assert stub.requests[5]["body"]["amount"] == "4200.00"


def test_lookup_needs_exactly_one(stub: Stub) -> None:
    c = make(stub, Clock())
    with pytest.raises(ValueError):
        c.customers.lookup()
    with pytest.raises(ValueError):
        c.customers.lookup(phone="1", email="a@b.c")
    with pytest.raises(ValueError):
        c.customers.retrieve("")


def test_events_chunked_by_count(stub: Stub) -> None:
    stub.default = (200, {"accepted": 100, "duplicates": 0, "rejected": [], "dropped_properties": []}, {})
    events = [{"id": f"e{i}", "type": "page_viewed"} for i in range(250)]
    res = make(stub, Clock()).events.send(events)
    assert [len(r["body"]["events"]) for r in stub.requests] == [100, 100, 50]
    assert res["batches"] == 3 and res["accepted"] == 300
    assert [e["id"] for r in stub.requests for e in r["body"]["events"]] == [e["id"] for e in events]


def test_events_chunked_by_bytes(stub: Stub) -> None:
    stub.default = (200, {"accepted": 1}, {})
    events = [{"id": f"e{i}", "type": "x", "properties": {"blob": "a" * 20000}} for i in range(5)]
    make(stub, Clock()).events.send(events)
    assert [len(r["body"]["events"]) for r in stub.requests] == [3, 2]
    with pytest.raises(ValueError):
        make(stub, Clock()).events.send([{"type": "x", "properties": {"blob": "a" * 70000}}])
    with pytest.raises(ValueError):
        make(stub, Clock()).events.send([])


def test_events_not_retried_after_500(stub: Stub) -> None:
    stub.script = [err(500)]
    with pytest.raises(ApiError):
        make(stub, Clock()).events.send([{"type": "x"}])
    assert len(stub.requests) == 1


# ---- money --------------------------------------------------------------------------------------------
def test_money_floats_refused(stub: Stub) -> None:
    c = make(stub, Clock())
    with pytest.raises(TypeError, match="floats"):
        c.bills.create({"amount": 4200.5})
    with pytest.raises(TypeError):
        c.bills.create({"items": [{"amount": 1.5}]})
    with pytest.raises(TypeError):
        c.returns.create({"amount": 0.1})
    with pytest.raises(ValueError):
        c.bills.create({"amount": Decimal("NaN")})
    assert stub.requests == []


def test_decimal_serialised_as_string(stub: Stub) -> None:
    stub.default = (201, {"bill_id": "b"}, {})
    make(stub, Clock()).bills.create({"amount": Decimal("4200.10"), "items": [{"amount": Decimal("1E+3")}]})
    body = stub.requests[0]["body"]
    assert body["amount"] == "4200.10" and body["items"][0]["amount"] == "1000"


# ---- retries ------------------------------------------------------------------------------------------
def test_get_retried_with_backoff_and_retry_after(stub: Stub) -> None:
    clock = Clock()
    stub.script = [(503, {"error": {"code": "X", "message": "m"}}, {"Retry-After": "7"}), err(500), (200, {"ok": 1}, {})]
    assert dict(make(stub, clock).key.retrieve()) == {"ok": 1}
    assert len(stub.requests) == 3
    # rand=1.0 -> the ceiling: attempt 1 = 1s (raised to Retry-After 7), attempt 2 = 2s
    assert clock.sleeps == [7, 2]


def test_backoff_is_full_jitter_and_capped(stub: Stub) -> None:
    clock = Clock()
    stub.default = err(500)
    c = Loyaltte(KEY, base_url=stub.url, sleep=clock, rand=lambda: 0.5, max_retries=7)
    with pytest.raises(ApiError):
        c.key.retrieve()
    assert len(stub.requests) == 8
    assert clock.sleeps == [0.5, 1, 2, 4, 8, 16, 30]  # half of min(60s, 2^(n-1) s)


def test_retry_after_capped_by_total_budget(stub: Stub) -> None:
    clock = Clock()
    stub.script = [(429, {"error": {"code": "R", "message": "m"}}, {"Retry-After": "999999"}), (200, {}, {})]
    with pytest.raises(RateLimitError) as e:
        make(stub, clock).key.retrieve()
    assert clock.sleeps == [] and e.value.retry_after == 999999 and len(stub.requests) == 1  # never parked for hours


def test_total_sleep_per_call_is_capped(stub: Stub) -> None:
    clock = Clock()
    busy = (429, {"error": {"code": "R", "message": "m"}}, {"Retry-After": "200"})
    stub.script = [busy, busy, busy]
    with pytest.raises(RateLimitError):
        make(stub, clock).key.retrieve()
    assert clock.sleeps == [200] and len(stub.requests) == 2  # the second 200 s is more than the 100 s left


def test_4xx_not_retried(stub: Stub) -> None:
    for status in (400, 401, 403, 404, 409, 413):
        stub.requests.clear()
        stub.script = [err(status)]
        with pytest.raises(LoyaltteError):
            make(stub, Clock()).key.retrieve()
        assert len(stub.requests) == 1


def test_max_retries_zero(stub: Stub) -> None:
    stub.script = [err(503)]
    with pytest.raises(ApiError):
        make(stub, Clock(), max_retries=0).key.retrieve()
    assert len(stub.requests) == 1


def test_bills_same_idempotency_key_across_retries(stub: Stub) -> None:
    clock = Clock()
    stub.script = [err(502), "drop", err(503), (201, {"bill_id": "b", "replayed": False}, {})]
    res = make(stub, clock).bills.create({"store_id": "s", "bill_number": "N1", "amount": "10.00"})
    assert res["bill_id"] == "b"
    keys = [r["headers"]["Idempotency-Key"] for r in stub.requests]
    assert len(keys) == 4 and len(set(keys)) == 1 and len(keys[0]) == 36
    assert len({repr(r["body"]) for r in stub.requests}) == 1


def test_returns_use_caller_key_and_new_key_per_call(stub: Stub) -> None:
    stub.default = (201, {}, {})
    c = make(stub, Clock())
    c.returns.create({"bill_number": "N1", "return_number": "R1", "amount": "1.00"}, idempotency_key="ret-R1")
    c.returns.create({"bill_number": "N1", "return_number": "R1", "amount": "1.00"})
    c.bills.create({"amount": "1.00"})
    c.bills.create({"amount": "1.00"})
    ks = [r["headers"]["Idempotency-Key"] for r in stub.requests]
    assert ks[0] == "ret-R1" and len(set(ks)) == 4


def test_idempotency_key_validated(stub: Stub) -> None:
    c = make(stub, Clock())
    for bad in ("", "a\r\nb", "x" * 256):
        with pytest.raises(ValueError):
            c.bills.create({"amount": "1.00"}, idempotency_key=bad)
    assert stub.requests == []


def test_non_idempotent_post_not_retried_after_500(stub: Stub) -> None:
    stub.script = [err(500), (200, {}, {})]
    with pytest.raises(ApiError):
        make(stub, Clock()).bills.preview({"amount": "1.00"})
    assert len(stub.requests) == 1


def test_non_idempotent_post_not_retried_after_lost_reply(stub: Stub) -> None:
    stub.script = ["drop", (200, {}, {})]
    with pytest.raises(APIConnectionError):
        make(stub, Clock()).visitors.identify("v_12345678", phone="1")
    assert len(stub.requests) == 1


def test_non_idempotent_post_retried_on_429_and_503_with_retry_after(stub: Stub) -> None:
    clock = Clock()
    stub.script = [(429, {}, {"Retry-After": "2"}), (503, {}, {"Retry-After": "3"}), (200, {"ok": 1}, {})]
    assert make(stub, clock).bills.preview({"amount": "1.00"}) == {"ok": 1}
    assert clock.sleeps == [2, 3]
    stub.requests.clear()
    stub.script = [err(429), (200, {}, {})]  # no Retry-After: not retried
    with pytest.raises(RateLimitError):
        make(stub, Clock()).bills.preview({"amount": "1.00"})
    assert len(stub.requests) == 1


def test_connect_error_retried_even_for_non_idempotent_post() -> None:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()  # nothing listens here
    clock = Clock()
    c = Loyaltte(KEY, base_url=f"http://127.0.0.1:{port}", sleep=clock, rand=lambda: 0.0, max_retries=2)
    with pytest.raises(APIConnectionError) as e:
        c.visitors.identify("v_12345678", phone="1")
    assert len(clock.sleeps) == 2
    assert KEY not in str(e.value) and KEY not in repr(e.value)


def test_lost_reply_retried_for_get_and_idempotent_post(stub: Stub) -> None:
    stub.script = ["drop", (200, {"ok": 1}, {})]
    assert dict(make(stub, Clock()).key.retrieve()) == {"ok": 1}


def test_timeout_is_connection_error(stub: Stub) -> None:
    import time

    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(5)
    c = Loyaltte(KEY, base_url=f"http://127.0.0.1:{srv.getsockname()[1]}", timeout=0.2, max_retries=0)
    t = time.time()
    with pytest.raises(APIConnectionError):
        c.key.retrieve()
    assert time.time() - t < 3
    srv.close()


# ---- error mapping ------------------------------------------------------------------------------------
@pytest.mark.parametrize(
    "status,cls",
    [(401, AuthenticationError), (403, PermissionDeniedError), (404, NotFoundError), (409, ConflictError),
     (400, ValidationError), (422, ValidationError), (429, RateLimitError), (500, ApiError), (413, ApiError)],
)
def test_error_mapping(stub: Stub, status: int, cls: type) -> None:
    stub.default = (status, {"error": {"code": "BAD", "message": "Bad thing.", "requestId": "req_1", "fields": {"amount": "required"}}},
                    {"Retry-After": "4"})
    c = make(stub, Clock(), max_retries=0)
    with pytest.raises(cls) as e:
        c.key.retrieve()
    assert type(e.value) is cls
    x = e.value
    assert isinstance(x, LoyaltteError)
    assert (x.status, x.code, x.message, x.request_id, x.fields, x.retry_after) == (status, "BAD", "Bad thing.", "req_1", {"amount": "required"}, 4.0)
    assert "req_1" in str(x) and "BAD" in str(x)


def test_error_with_non_json_body(stub: Stub) -> None:
    stub.default = (502, b"<html>bad gateway</html>", {})
    with pytest.raises(ApiError) as e:
        make(stub, Clock(), max_retries=0).key.retrieve()
    assert e.value.status == 502 and e.value.code == "HTTP_502" and e.value.message == "Bad Gateway"


def test_success_with_non_json_is_error(stub: Stub) -> None:
    stub.default = (200, b"<html>", {})
    with pytest.raises(ApiError):
        make(stub, Clock()).key.retrieve()


def test_secret_never_in_errors(stub: Stub) -> None:
    stub.default = (401, {"error": {"code": "BAD", "message": f"Key {KEY} is bad", "fields": {"k": KEY}}}, {})
    with pytest.raises(AuthenticationError) as e:
        make(stub, Clock()).key.retrieve()
    for text in (str(e.value), repr(e.value), repr(e.value.fields), e.value.message):
        assert KEY not in text
    assert "[redacted]" in e.value.message


def test_redirect_not_followed(stub: Stub) -> None:
    stub.default = (302, b"", {"Location": "http://evil.example/"})
    with pytest.raises(LoyaltteError) as e:
        make(stub, Clock()).key.retrieve()
    assert e.value.status == 302 and len(stub.requests) == 1


def test_review_fixes(stub: Stub) -> None:
    for bad in ("lyt_x​", "lyt_’x", "lyt_x\x01"):
        with pytest.raises(ValueError):
            Loyaltte(bad)
    c = make(stub, Clock())
    with pytest.raises(ValueError):
        c.customers.retrieve("..")
    with pytest.raises(ValueError):
        c.bills.create({"amount": "1.00"}, idempotency_key="é")
    with pytest.raises(ValueError):
        loyaltte.sign_identity("s", "c", "")
    stub.default = err(503)
    with pytest.raises(ApiError) as e:
        c.returns.create({"amount": "1.00"}, idempotency_key="ret-1")
    assert e.value.idempotency_key == "ret-1"


def test_total_sleep_budget(stub: Stub) -> None:
    clock = Clock()
    stub.default = (429, {}, {"Retry-After": "3600"})
    with pytest.raises(RateLimitError):
        make(stub, clock).key.retrieve()
    assert sum(clock.sleeps) <= 300 and len(stub.requests) <= 3


# ---- shared contract: local refusals are typed ValidationErrors (INVALID_ARGUMENT), the key refusal INVALID_KEY ----
def test_local_refusals_are_typed(stub: Stub) -> None:
    c = make(stub, Clock())
    for bad in (lambda: c.customers.lookup(), lambda: c.customers.retrieve(".."), lambda: c.events.send([]),
                lambda: c.visitors.identify("anon_12345678"), lambda: c.bills.create({"amount": 4200.1}),
                lambda: c.bills.create({"amount": "4,200.10"}), lambda: c.returns.create({"amount": 1000})):
        with pytest.raises(ValidationError) as e:
            bad()
        assert e.value.status is None and e.value.code == "INVALID_ARGUMENT" and e.value.fields
    assert stub.requests == []
    with pytest.raises(LoyaltteError) as k:
        Loyaltte("lak_abc")
    assert k.value.code == "INVALID_KEY" and k.value.status is None


def test_secret_is_masked_in_vars() -> None:
    c = Loyaltte(KEY)
    assert KEY not in repr(vars(c)) + repr(vars(c._http)) + str(c) + repr(c)

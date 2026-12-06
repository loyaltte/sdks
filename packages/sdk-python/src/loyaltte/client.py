from __future__ import annotations

import random
import time
from typing import Callable

from ._http import MAX_ATTEMPTS, HttpClient
from .resources import Bills, Customers, Events, Key, Returns, Visitors


class Loyaltte:
    """The Loyaltte server client. Keep the secret key on your server, in an environment variable.

    ``max_retries`` is how many times a failed call is repeated (default 7: the contract's 8 attempts).
    ``sleep`` and ``rand`` exist so tests can run without waiting.
    """

    def __init__(
        self,
        secret_key: str,
        base_url: str = "https://api.loyaltte.com",
        timeout: float = 30,
        max_retries: int = MAX_ATTEMPTS - 1,
        *,
        sleep: Callable[[float], None] = time.sleep,
        rand: Callable[[], float] = random.random,
    ) -> None:
        http = HttpClient(secret_key, base_url, timeout, max_retries, sleep, rand)
        self._http = http
        self.key = Key(http)
        self.events = Events(http)
        self.visitors = Visitors(http)
        self.customers = Customers(http)
        self.bills = Bills(http)
        self.returns = Returns(http)

    def __repr__(self) -> str:
        return repr(self._http)

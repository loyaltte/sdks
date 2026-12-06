def save_for_later(body, idempotency_key):
    """Your own retry queue: keep the body and the key together."""


# region bill
from loyaltte import ConflictError, Loyaltte, LoyaltteError


def record_bill(client: Loyaltte, order: dict):
    body = {
        "store_id": "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
        "bill_number": order["number"],  # unique per bill
        "amount": order["total"],  # a decimal string such as "4200.00", never a float
        "customer": {"phone": order["phone"]},
    }
    try:
        # Your own key: a retry after a crash is safe too.
        return client.bills.create(body, idempotency_key=f"order-{order['id']}")
    except ConflictError:
        raise  # that key or bill number was used for a different bill
    except LoyaltteError as error:
        if error.idempotency_key:
            # The SDK gave up, and the bill may or may not exist. Try again later with the SAME key.
            save_for_later(body, error.idempotency_key)
        raise
# endregion

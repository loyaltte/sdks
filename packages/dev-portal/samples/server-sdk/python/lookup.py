# region lookup
from loyaltte import Loyaltte


def points_for(client: Loyaltte, phone: str):
    found = client.customers.lookup(phone=phone)
    if not found["found"]:
        return None

    customer = found["customer"]
    points = client.customers.points(customer["id"])
    return {"name": customer["name"], "tier": customer["tier"], "balance": points["balance"], "expiring_soon": points["expiring_soon"]}
# endregion

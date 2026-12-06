def already_handled(event_id):
    """Your own store of event ids."""
    return False


# region webhook
import os

from flask import Flask, request
from loyaltte import WebhookSignatureError, webhooks

app = Flask(__name__)


@app.post("/loyaltte/webhook")
def loyaltte_webhook():
    try:
        event = webhooks.construct_event(
            os.environ["LOYALTTE_WEBHOOK_SECRET"],  # whsec_…
            request.headers.get("Loyaltte-Signature", ""),
            request.get_data(),  # the raw bytes, NOT request.json
        )
    except WebhookSignatureError:
        return "", 400
    if already_handled(event["id"]):  # ids are unique; a retry has the same id
        return "", 200
    # handle event["type"] and event["data"] here
    return "", 200
# endregion

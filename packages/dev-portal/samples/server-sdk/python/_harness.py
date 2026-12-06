# Driven by scripts/check-samples.mjs: one command per stdin line, one answer per line. Not shown on the site.
#   signin<TAB>secret<TAB>customer|-<TAB>installId
#   webhook<TAB>secret<TAB>b64(header)<TAB>b64(body)
#   bill<TAB>mockBase<TAB>secretKey<TAB>orderId
#   lookup<TAB>mockBase<TAB>secretKey<TAB>phone
# Flask is not installed here: a tiny stand-in gives the samples the few names they use.
import base64
import json
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..", "..", "..", "sdk-python", "src")
sys.path.insert(0, ROOT)  # python -I ignores the cwd
sys.path.insert(0, HERE)


class _Request:
    json_body = None
    raw = b""
    headers = {}

    def get_json(self, silent=False):
        return self.json_body

    def get_data(self):
        return self.raw


class _Response:
    def __init__(self, data):
        self.data, self.headers = data, {}


request = _Request()
session = {}
flask = types.ModuleType("flask")


class Flask:
    def __init__(self, name):
        pass

    def post(self, path):
        def register(fn):
            return fn

        return register


flask.Flask, flask.request, flask.session, flask.jsonify = Flask, request, session, _Response
sys.modules["flask"] = flask

from loyaltte import Loyaltte  # noqa: E402
import sign_in, webhook, bill, lookup  # noqa: E402,F401


def status(result):
    if isinstance(result, tuple):
        return result[1]
    return 200


for line in sys.stdin:
    p = line.rstrip("\n").split("\t")
    if p[0] == "signin":
        os.environ["LOYALTTE_IDENTIFY_SECRET"] = p[1]
        session.clear()
        if p[2] != "-":
            session["customer_id"] = p[2]
        request.json_body = {"installId": p[3]}
        result = sign_in.loyaltte_sign_in()
        if status(result) == 200:
            d = result.data
            print(f"200 {d['timestamp']} {d['signature']} {result.headers.get('Cache-Control')}")
        else:
            print(status(result))
    elif p[0] == "webhook":
        os.environ["LOYALTTE_WEBHOOK_SECRET"] = p[1]
        request.headers = {"Loyaltte-Signature": base64.b64decode(p[2]).decode()} if p[2] else {}
        request.raw = base64.b64decode(p[3])
        print(status(webhook.loyaltte_webhook()))
    elif p[0] in ("bill", "lookup"):
        client = Loyaltte(p[2], base_url=p[1])
        if p[0] == "bill":
            order = {"id": p[3], "number": f"BLR-{p[3]}", "total": "4200.00", "phone": "9876500001"}
            first, second = bill.record_bill(client, order), bill.record_bill(client, order)
            print(f"{str(first['replayed']).lower()},{str(second['replayed']).lower()}")
        else:
            r = lookup.points_for(client, p[3])
            print("none" if r is None else r["balance"])

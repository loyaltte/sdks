# Driven like packages/dev-portal/samples/server/*/_harness.*: one command per stdin line, one answer per line.
#   sign<TAB>secret<TAB>b64(customer)<TAB>timestamp<TAB>install_id|-   ->  hex signature, or REFUSED
#   verify<TAB>secret<TAB>now<TAB>b64(header)<TAB>b64(body)
import base64
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "src"))  # python -I ignores the cwd

from loyaltte import InvalidArgumentError, sign_identity, webhooks  # noqa: E402


def b64(s: str) -> str:
    return base64.b64decode(s).decode("utf-8")


for line in sys.stdin:
    parts = line.rstrip("\n").split("\t")
    if parts[0] == "sign":
        _, secret, customer, ts, install = parts
        try:
            print(sign_identity(secret, b64(customer), None if install == "-" else install, int(ts))["signature"])
        except InvalidArgumentError:
            print("REFUSED")
    elif parts[0] == "verify":
        _, secret, now, header, body = parts
        print("true" if webhooks.verify(secret, b64(header), base64.b64decode(body), now=int(now)) else "false")

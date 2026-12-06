# Driven by scripts/check-samples.mjs: one command per stdin line, one answer per line. Not shown on the site.
import base64
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I ignores the cwd

from sign import sign_loyaltte_identity
from verify import verify_loyaltte_signature

b64 = lambda s: base64.b64decode(s).decode("utf-8")
for line in sys.stdin:
    parts = line.rstrip("\n").split("\t")
    if parts[0] == "sign":
        _, secret, customer, ts, install = parts
        try:
            print(sign_loyaltte_identity(secret, b64(customer), None if install == "-" else install, int(ts))["signature"])
        except ValueError:
            print("REFUSED")
    elif parts[0] == "verify":
        _, secret, now, header, body = parts
        print("true" if verify_loyaltte_signature(secret, b64(header), base64.b64decode(body), int(now)) else "false")
